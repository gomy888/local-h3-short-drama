#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""给合集字幕版混入非画内配乐（BGM）：人声优先 + 侧链 duck + 响度归一，并自证没压住人声。

用途：短剧的听觉分三层——画内音（台词）、环境音、非画内配乐。BGM 放后期而不是放提示词里，
理由见 references/bgm.md。

**混音位置的红线**：这一步必须发生在「烧字幕之后、单集验收之前」。
混在验收之后 → 验收量的是没配乐的版本、交付的是配乐的版本 → 判据失效。

用法：
  python mix-bgm.py <合集字幕版.mp4> <bgm.mp3> <输出.mp4> [选项]

选项：
  --srt <字幕.srt>     字幕文件，用来划出人声区间（强烈建议给，否则无法判人声是否被盖）
  --gain-db <n>       BGM 基础增益，默认 -22
  --threshold <t>     侧链阈值（仅 sidechain 模式），默认 0.012
  --lufs <i>          目标响度，默认 -16
  --tp <t>            真峰值上限，默认 -1.5
  --duck-mode <m>     vad（默认，按人声驱动）| sidechain（整轨侧链，有已知缺陷，见下）
  --depth-db <d>      vad 模式的人声处压深量，默认 9
  --no-duck           关闭 duck（自证用：关掉后人声区间的分离度会掉下来）
  --probe-only        只测量不输出文件

判据（脚本会逐条打印并给出总判定）：
  1) **人声分离度**：每段人声开口处，人声电平至少比 BGM 高 12 dB → BGM 没有盖住台词
  2) **duck 深度**：有人声段的 BGM 至少被压 3 dB → duck 确实在起作用
  3) **无人声段误伤**：无人声段的 BGM 电平变化 < 3 dB → 没有抽动、没有误伤
  4) **整体响度**：归一化后 integrated LUFS 在 -16±1，真峰值 ≤ -1.5 dBTP

★ 为什么默认是 vad 而不是整轨侧链（2026-12-05 实测，第03集《直播间》暴露）：
  sidechaincompress 的触发源是**整条音轨**（人声 + 环境音 + 拟音）。
  画内音常驻的场景（直播间、教室、街道）里，环境音会把 BGM 一直压着 →
  判据②「人声处要压得够」与③「无人声处别误伤」**永远互斥**：
  实测第03集 threshold 0.012→②3.5/③13.9；0.05→②2.7/③6.5；0.2→②0.5/③1.6。
  改成按 **VAD 检出的真实人声区间**打 duck 包络后两者解耦：人声处压深、画内音处 BGM 连续。
  第03集修完：①+19.2 dB ②+9.0 dB ③0.9 dB ④ -16.53 LUFS / -3.25 dBTP，全过。
  sidechain 模式保留，但只用于「整轨几乎没有环境音」的素材。

依赖：ffmpeg（imageio_ffmpeg 自带即可）+ **numpy**（人声区间分析与 VAD 需要）。
  用 ComfyUI 自带的 `python_embeded\\python.exe` 跑（系统 Python 3.13 没有 numpy 会直接报错）。
"""
import array
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import vad as VAD          # 人声活动检测：按**人声**驱动 duck，而不是按整轨侧链
except Exception:               # VAD 不可用时仍可用旧的 sidechain 模式
    VAD = None

GAIN_DB = -22.0
THRESHOLD = 0.012
RATIO = 12.0
ATTACK = 5
RELEASE = 350
MARGIN_MIN_DB = 12.0     # 人声与 BGM 的最小分离度
DUCK_MIN_DB = 3.0        # 有人声段至少要压这么多
GAP_MAX_DB = 3.0         # 无人声段最大允许误伤
LUFS = -16.0
TP = -1.5
DUCK_DEPTH_DB = 9.0     # VAD duck 模式：人声处把 BGM 压多少 dB
DUCK_ATTACK = 0.03
DUCK_RELEASE = 0.35


def _read_wav(path):
    with wave.open(path, "rb") as w:
        sr, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
        data = w.readframes(w.getnframes())
    if sw == 2:
        a = np.frombuffer(data, dtype=np.int16)
    elif sw == 4:
        a = np.frombuffer(data, dtype=np.int32).astype(np.float64) / 2147483648.0
    else:
        raise SystemExit("✗ 不支持的采样位宽：" + str(sw))
    n = (len(a) // ch) * ch          # a 是**样本**序列（交错），要凑成 ch 的整数倍再分组
    a = a[:n].reshape(-1, ch)
    return a, sr


def _write_wav(path, arr, sr):
    data = np.clip(arr, -32768, 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(arr.shape[1]); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(data.tobytes())


def duck_by_vad(voice_w, noduck_w, duck_w, depth_db=DUCK_DEPTH_DB,
                attack=DUCK_ATTACK, release=DUCK_RELEASE):
    """按 VAD 检出的**人声区间**给 BGM 打 duck 包络：人声处压 depth_db，无人声处不压。

    为什么不用整轨侧链（sidechaincompress）：侧链触发源是**整个音轨**（含环境音）。
    遇到画内音常驻的场景（直播间、教室、街道），环境音会把 BGM 一直压着，
    于是判据②「人声处要压得够」与③「无人声处别误伤」变成二选一——
    实测第03集 threshold 0.012→②3.5/③13.9；0.05→②2.7/③6.5；0.2→②0.5/③1.6，永远互斥。
    改成按**人声**驱动后两者解耦：人声处压深、画内音处 BGM 连续。
    """
    if VAD is None:
        raise SystemExit("✗ VAD 不可用，不能用 --duck-mode vad")
    intervals = VAD.vad(voice_w)
    a, sr = _read_wav(noduck_w)
    n = len(a)
    g = np.ones(n, dtype=np.float64)
    g_min = 10 ** (-abs(depth_db) / 20.0)
    for (s, e) in intervals:
        i0 = max(0, int((s - attack) * sr))     # 起音前一点点就开始让位
        i_s = min(n, int(s * sr))               # 人声真正开口
        i1 = min(n, int(e * sr))                # 人声结束
        i2 = min(n, int((e + release) * sr))    # 恢复
        if i_s > i0:                             # attack：从 1 降到 g_min
            t = np.linspace(1.0, g_min, i_s - i0)
            g[i0:i_s] = np.minimum(g[i0:i_s], t)
        if i1 > i_s:                             # 说话期间：保持压深
            g[i_s:i1] = np.minimum(g[i_s:i1], g_min)
        if i2 > i1:                              # release：平滑恢复
            t = np.linspace(g_min, 1.0, i2 - i1)
            g[i1:i2] = np.minimum(g[i1:i2], t)
    _write_wav(duck_w, a.astype(np.float64) * g[:, None], sr)
    return intervals


def find_ffmpeg():
    env = os.environ.get("FFMPEG")
    if env and os.path.isfile(env):
        return env
    site = r"F:\ComfyUI-Intel\ComfyUI-intel-aki-v1.1\python_embeded\Lib\site-packages\imageio_ffmpeg\binaries"
    if os.path.isdir(site):
        for f in sorted(os.listdir(site)):
            if re.match(r"^ffmpeg.*\.exe$", f, re.I):
                return os.path.join(site, f)
    p = shutil.which("ffmpeg")
    if p:
        return p
    raise SystemExit("✗ 找不到 ffmpeg（设 FFMPEG 环境变量或装 ffmpeg）")


def run(args):
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def probe_duration(ff, path):
    r = run([ff, "-i", path])
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", (r.stderr or b"").decode("utf-8", "ignore"))
    if not m:
        raise SystemExit(f"✗ 读不出时长：{path}")
    return int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3])


def has_audio(ff, path):
    r = run([ff, "-i", path])
    return bool(re.search(r"Stream #\d+:\d+.*Audio:", (r.stderr or b"").decode("utf-8", "ignore")))


def loudness(ff, path):
    """用 loudnorm 的 print_format=json 量输入的真实 LUFS / 真峰值。"""
    r = run([ff, "-i", path, "-af",
             "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"])
    txt = (r.stderr or b"").decode("utf-8", "ignore")
    i, j = txt.rfind("{"), txt.rfind("}")
    if i < 0 or j < 0:
        return None
    try:
        return json.loads(txt[i:j + 1])
    except Exception:
        return None


def parse_srt(path):
    out = []
    txt = open(path, encoding="utf-8-sig").read().replace("\r", "")
    for b in txt.split("\n\n"):
        m = re.search(r"(\d+):(\d+):(\d+\.\d+)\s*-->\s*(\d+):(\d+):(\d+\.\d+)", b)
        if not m:
            continue
        t = lambda h, mi, s: int(h) * 3600 + int(mi) * 60 + float(s)
        out.append((t(m[1], m[2], m[3]), t(m[4], m[5], m[6])))
    return out


def rms_window(wav_path, start, end):
    try:
        with wave.open(wav_path, "rb") as w:
            sr, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
            start = max(0.0, start)
            w.setpos(int(start * sr))
            data = w.readframes(max(1, int((end - start) * sr)))
    except Exception:
        return None
    if sw == 2:
        a = array.array("h")
    elif sw == 4:
        a = array.array("i")
    else:
        return None
    a.frombytes(data[:len(data) - (len(data) % (sw * ch))])
    if not len(a):
        return None
    scale = 1.0 / 32768.0 if sw == 2 else 1.0 / 2147483648.0
    s = 0.0
    for v in a:
        x = v * scale
        s += x * x
    return math.sqrt(s / len(a))


def db(x):
    return -999.0 if (x is None or x <= 1e-9) else 20.0 * math.log10(x)


def render_layers(ff, video, bgm, dur, gain_db, threshold, duck, tmp, ratio=RATIO, release=RELEASE,
                  duck_mode="sidechain", depth_db=DUCK_DEPTH_DB):
    """渲三份 wav：人声轨、BGM 基准层（不压）、BGM 侧链层（压）。"""
    afmt = "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo"
    voice = os.path.join(tmp, "voice.wav")
    noduck = os.path.join(tmp, "bgm_noduck.wav")
    duckw = os.path.join(tmp, "bgm_duck.wav")

    r = run([ff, "-y", "-i", video, "-af", f"atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}",
             "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", voice])
    if r.returncode != 0:
        raise SystemExit("✗ 渲人声轨失败：" + (r.stderr or b"").decode("utf-8", "ignore")[-400:])

    r = run([ff, "-y", "-stream_loop", "-1", "-i", bgm, "-af",
             f"volume={gain_db}dB,atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}",
             "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", noduck])
    if r.returncode != 0:
        raise SystemExit("✗ 渲 BGM 基准层失败：" + (r.stderr or b"").decode("utf-8", "ignore")[-400:])

    vad_iv = None
    if duck:
        if duck_mode == "vad":
            vad_iv = duck_by_vad(voice, noduck, duckw, depth_db=depth_db)
        else:
            fc = (f"[0:a]atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[voice];"
                  f"[1:a]volume={gain_db}dB,atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[bgm];"
                  f"[bgm][voice]sidechaincompress=threshold={threshold}:ratio={ratio}:attack={ATTACK}:release={release}[bd]")
            r = run([ff, "-y", "-i", video, "-stream_loop", "-1", "-i", bgm,
                     "-filter_complex", fc, "-map", "[bd]", "-ac", "2", "-ar", "44100",
                     "-c:a", "pcm_s16le", duckw])
            if r.returncode != 0:
                raise SystemExit("✗ 渲 BGM 侧链层失败：" + (r.stderr or b"").decode("utf-8", "ignore")[-400:])
    else:
        duckw = noduck
    return voice, noduck, duckw, vad_iv


def evaluate(voice_w, noduck_w, duck_w, windows, dur, vad_intervals=None):
    """返回四项判据的实测值。

    vad_intervals 不为空（VAD duck 模式）时，①分离度与②duck 深度都在**人声区间内**测：
      - ② 必须测在真正有人声的地方，否则「字幕开头 1 秒」里人声只占三成，
        RMS 平均会把 9 dB 的压深稀释到 0.5 dB，判据就废了。
      - ① 同理：人声处 voice 应当明显高于 BGM。
    """
    full = [(a, b) for a, b in windows if b > a]
    # 测人声的窗口取每条字幕开头 1.0s（≈人声开口，见 subsync 判据），台词尾巴不参与
    sp = [(a, min(b, a + 1.0)) for a, b in full]
    gap = []
    cur = 0.0
    for a, b in full:
        if a - cur >= 0.8:
            gap.append((cur, a))
        cur = max(cur, b)
    if dur - cur >= 0.8:
        gap.append((cur, dur))

    # ③ 的「无人声段」必须**真的没人声**：台词声尾常常超出字幕窗口，
    # 那段压 BGM 是正确行为，不能算误伤 → 用 VAD 区间把 gap 再切一刀。
    if vad_intervals:
        cut_gap = []
        for (a, b) in gap:
            segs = [(a, b)]
            for (vs, ve) in vad_intervals:
                nxt = []
                for (s, e) in segs:
                    if ve <= s or vs >= e:
                        nxt.append((s, e))
                        continue
                    if vs > s:
                        nxt.append((s, min(vs, e)))
                    if ve < e:
                        nxt.append((max(ve, s), e))
                segs = nxt
            cut_gap.extend((s, e) for (s, e) in segs if e - s >= 0.8)
        gap = cut_gap

    margins, depths, mis = [], [], []
    if vad_intervals:
        # 人声区间内的窗口：取每段人声开头 0.6s（避开起音，落在持续人声上）
        sp = [(a + 0.05, min(b, a + 0.65)) for a, b in vad_intervals if b - a >= 0.25]
    for a, b in sp:
        v = db(rms_window(voice_w, a, b))
        m = db(rms_window(duck_w, a, b))
        n = db(rms_window(noduck_w, a, b))
        margins.append(v - m)
        depths.append(n - m)          # 正数 = 被压了多少
    for a, b in gap:
        m = db(rms_window(duck_w, a, b))
        n = db(rms_window(noduck_w, a, b))
        mis.append(abs(m - n))
    return {
        "n_sp": len(sp), "n_gap": len(gap),
        "margin_min": min(margins) if margins else None,
        "margin_list": [round(x, 1) for x in margins],
        "duck_min": min(depths) if depths else None,
        "duck_list": [round(x, 1) for x in depths],
        "gap_max": max(mis) if mis else 0.0,
    }


def main():
    if len(sys.argv) < 4:
        print(__doc__)
        sys.exit(2)
    video, bgm, out = sys.argv[1], sys.argv[2], sys.argv[3]
    opts = sys.argv[4:]
    srt = None
    gain_db, threshold, lufs, tp = GAIN_DB, THRESHOLD, LUFS, TP
    ratio, release = RATIO, RELEASE
    duck_mode, depth_db = "vad", DUCK_DEPTH_DB
    duck, probe_only = True, False
    i = 0
    while i < len(opts):
        o = opts[i]
        if o == "--srt":
            srt = opts[i + 1]; i += 2
        elif o == "--gain-db":
            gain_db = float(opts[i + 1]); i += 2
        elif o == "--threshold":
            threshold = float(opts[i + 1]); i += 2
        elif o == "--lufs":
            lufs = float(opts[i + 1]); i += 2
        elif o == "--tp":
            tp = float(opts[i + 1]); i += 2
        elif o == "--ratio":
            ratio = float(opts[i + 1]); i += 2
        elif o == "--release":
            release = int(opts[i + 1]); i += 2
        elif o == "--duck-mode":
            duck_mode = opts[i + 1]; i += 2
        elif o == "--depth-db":
            depth_db = float(opts[i + 1]); i += 2
        elif o == "--no-duck":
            duck = False; i += 1
        elif o == "--probe-only":
            probe_only = True; i += 1
        else:
            raise SystemExit(f"未知参数：{o}")

    for p in (video, bgm):
        if not os.path.isfile(p):
            raise SystemExit(f"✗ 文件不存在：{p}")

    ff = find_ffmpeg()
    dur = probe_duration(ff, video)
    print(f"ffmpeg: {ff}")
    print(f"视频: {os.path.basename(video)}  时长 {dur:.2f}s")
    print(f"BGM : {os.path.basename(bgm)}  增益 {gain_db} dB  duck={'on' if duck else 'off'}"
          f"  模式 {duck_mode}  阈值 {threshold}  ratio {ratio}  release {release}ms"
          f"  目标 {lufs} LUFS / TP {tp} dBTP")

    if not has_audio(ff, video):
        raise SystemExit("✗ 视频没有音轨，无法混配乐")

    before = loudness(ff, video)
    if before:
        print(f"混音前: I={before.get('input_i')} LUFS  TP={before.get('input_tp')} dBTP")

    windows = parse_srt(srt) if (srt and os.path.isfile(srt)) else []
    if windows:
        print(f"字幕: {os.path.basename(srt)}  {len(windows)} 条 → 人声区间已划出")

    ok = True
    with tempfile.TemporaryDirectory() as tmp:
        voice_w, noduck_w, duck_w, vad_iv = render_layers(ff, video, bgm, dur, gain_db, threshold, duck, tmp,
                                                          ratio=ratio, release=release,
                                                          duck_mode=duck_mode, depth_db=depth_db)

        if windows:
            e = evaluate(voice_w, noduck_w, duck_w, windows, dur, vad_intervals=vad_iv)
            print(f"\n判据实测:")
            print(f"  ① 人声分离度（人声 − BGM，越大越安全）：最差 {e['margin_min']:+.1f} dB"
                  f"（要求 ≥ {MARGIN_MIN_DB}）｜明细 {e['margin_list']}")
            print(f"  ② duck 深度（有人声段被压）：最弱 {e['duck_min']:+.1f} dB"
                  f"（要求 ≥ {DUCK_MIN_DB}）｜明细 {e['duck_list']}")
            print(f"  ③ 无人声段误伤：最大 {e['gap_max']:.1f} dB（要求 < {GAP_MAX_DB}）"
                  f"｜无人声段 {e['n_gap']} 个")
            if e["margin_min"] < MARGIN_MIN_DB:
                print("  ✗ 人声被 BGM 盖住 → 调低 --gain-db 或加强 duck"); ok = False
            if e["duck_min"] < DUCK_MIN_DB:
                print("  ✗ duck 力度不足 → 调低 --threshold 或提高压缩比"); ok = False
            if e["gap_max"] >= GAP_MAX_DB:
                print("  ✗ 无人声段被误伤 → 调高 --threshold"); ok = False
        else:
            print("\n⚠ 没有 --srt，划不出人声区间 → 人声分离度与 duck 自证无法判定"
                  "（不能拿『跑完没报错』当通过）")
            ok = False

        if probe_only:
            print("\n--probe-only：未输出文件")
            sys.exit(0 if ok else 1)

        fade_out_start = max(0.0, dur - 1.2)
        afmt = "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo"
        if duck and duck_mode == "vad":
            # VAD 模式：人声轨与已打好 duck 包络的 BGM 层都是现成的 wav，直接 amix
            fc = (f"[1:a]atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[voice];"
                  f"[2:a]atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[bgm];")
            bg = "[bgm]"
            inputs = [ff, "-y", "-i", video, "-i", voice_w, "-i", duck_w]
        else:
            fc = (f"[0:a]atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[voice];"
                  f"[1:a]volume={gain_db}dB,atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[bgm];")
            inputs = [ff, "-y", "-i", video, "-stream_loop", "-1", "-i", bgm]
            if duck:
                fc += (f"[bgm][voice]sidechaincompress=threshold={threshold}:ratio={ratio}:"
                       f"attack={ATTACK}:release={release}[bd];")
                bg = "[bd]"
            else:
                bg = "[bgm]"
        # ---- 混音 + 响度归一化（两趟：先量后压）----
        # 2026-12-06 实测 ep05：单趟 loudnorm 输出 -19.89 LUFS（目标 -16±1）→ 判据④不过 →
        # 交付件被退回「未配乐」版本，整集后期白跑一趟。
        # 原因：单趟 loudnorm 只能走动态模式，增益随内容起伏，动态范围大的整集会被压低好几个 LU。
        # 修法：先把混好的音轨渲成 wav，用 loudnorm 量出真实 I / TP，
        #      再按**静态增益**归一化（增益 = 目标 − 实测），增益受真峰值上限约束，
        #      末尾 alimiter 兜底削峰。静态增益比动态模式干净，也不会随人声起伏抽动。
        fc += (f"[voice]{bg}amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
               f"afade=t=in:st=0:d=0.6,afade=t=out:st={fade_out_start:.3f}:d=1.2,")

        # 第 1 趟：渲出未归一化的混音 wav，量真实响度与真峰值
        raw_wav = os.path.join(tmp, "mix_raw.wav")
        r = run(inputs + ["-filter_complex", fc.rstrip(",") + "[mixraw]",
                 "-map", "[mixraw]", "-ac", "2", "-ar", "44100",
                 "-c:a", "pcm_s16le", raw_wav])
        if r.returncode != 0:
            raise SystemExit("✗ 混音（未归一化）失败："
                             + (r.stderr or b"").decode("utf-8", "ignore")[-600:])
        pre = loudness(ff, raw_wav) or {}
        try:
            pre_i = float(pre.get("input_i"))
            pre_tp = float(pre.get("input_tp"))
        except (TypeError, ValueError):
            pre_i, pre_tp = None, None
        norm_db = 0.0
        if pre_i is not None and math.isfinite(pre_i):
            norm_db = lufs - pre_i
            if pre_tp is not None and math.isfinite(pre_tp) and pre_tp + norm_db > tp:
                # 增益受真峰值上限约束：宁可响度差一点也不削真峰
                capped = tp - pre_tp
                print(f"  ⚠ 真峰值受限：增益从 {norm_db:+.2f} dB 压到 {capped:+.2f} dB"
                      f"（混音实测 TP {pre_tp:+.2f} dBTP，上限 {tp:+.2f}）")
                norm_db = capped
            print(f"  归一化增益 {norm_db:+.2f} dB（混音实测 I={pre_i:+.2f} LUFS → 目标 {lufs:+.2f}）")
        else:
            print("  ⚠ 量不出混音响度 → 不做归一化（保持原电平）")

        # 第 2 趟：加增益 + 兜底限幅，输出交付件
        fc += (f"volume={norm_db:.3f}dB,"
               f"alimiter=limit={10 ** ((tp - 1.2) / 20):.4f}:level=disabled[aout]")

        r = run(inputs +
                ["-filter_complex", fc, "-map", "0:v", "-map", "[aout]",
                 "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                 "-movflags", "+faststart", out])
        if r.returncode != 0:
            raise SystemExit("✗ 混音失败：" + (r.stderr or b"").decode("utf-8", "ignore")[-600:])

    after = loudness(ff, out)
    if after:
        print(f"\n混音后: I={after.get('input_i')} LUFS  TP={after.get('input_tp')} dBTP")
        try:
            ti, tt = float(after.get("input_i")), float(after.get("input_tp"))
            lok = abs(ti - lufs) <= 1.0
            tok = tt <= tp
            print(f"  ④ 响度判据: I={ti} LUFS（目标 {lufs}±1）{'✓' if lok else '✗'}"
                  f"｜真峰值 {tt} dBTP（上限 {tp}）{'✓' if tok else '✗'}")
            if not (lok and tok):
                ok = False
        except (TypeError, ValueError):
            pass
    print(f"\n{'✓' if ok else '✗'} 输出 {out}  ({os.path.getsize(out)/1024/1024:.1f} MB)")
    print("交付件应该是这一份（混了配乐的），验收/扫描也必须打在这一份上。")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
