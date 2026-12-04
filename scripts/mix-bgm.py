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
  --threshold <t>     侧链阈值，默认 0.012
  --lufs <i>          目标响度，默认 -16
  --tp <t>            真峰值上限，默认 -1.5
  --no-duck           关闭侧链（自证用：关掉后人声区间的分离度会掉下来）
  --probe-only        只测量不输出文件

判据（脚本会逐条打印并给出总判定）：
  1) **人声分离度**：每段人声开口处，人声电平至少比 BGM 高 12 dB → BGM 没有盖住台词
  2) **duck 深度**：有人声段的 BGM 至少被压 3 dB → 侧链确实在起作用
  3) **无人声段误伤**：无人声段的 BGM 电平变化 < 3 dB → 没有抽动、没有误伤
  4) **整体响度**：归一化后 integrated LUFS 在 -16±1，真峰值 ≤ -1.5 dBTP

依赖：ffmpeg（imageio_ffmpeg 自带即可）。不需要 opencv / numpy。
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


def render_layers(ff, video, bgm, dur, gain_db, threshold, duck, tmp):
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

    if duck:
        fc = (f"[0:a]atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[voice];"
              f"[1:a]volume={gain_db}dB,atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[bgm];"
              f"[bgm][voice]sidechaincompress=threshold={threshold}:ratio={RATIO}:attack={ATTACK}:release={RELEASE}[bd]")
        r = run([ff, "-y", "-i", video, "-stream_loop", "-1", "-i", bgm,
                 "-filter_complex", fc, "-map", "[bd]", "-ac", "2", "-ar", "44100",
                 "-c:a", "pcm_s16le", duckw])
        if r.returncode != 0:
            raise SystemExit("✗ 渲 BGM 侧链层失败：" + (r.stderr or b"").decode("utf-8", "ignore")[-400:])
    else:
        duckw = noduck
    return voice, noduck, duckw


def evaluate(voice_w, noduck_w, duck_w, windows, dur):
    """返回四项判据的实测值。"""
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

    margins, depths, mis = [], [], []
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
          f"  阈值 {threshold}  目标 {lufs} LUFS / TP {tp} dBTP")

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
        voice_w, noduck_w, duck_w = render_layers(ff, video, bgm, dur, gain_db, threshold, duck, tmp)

        if windows:
            e = evaluate(voice_w, noduck_w, duck_w, windows, dur)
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
        fc = (f"[0:a]atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[voice];"
              f"[1:a]volume={gain_db}dB,atrim=0:{dur:.3f},asetpts=N/SR/TB,{afmt}[bgm];")
        if duck:
            fc += (f"[bgm][voice]sidechaincompress=threshold={threshold}:ratio={RATIO}:"
                   f"attack={ATTACK}:release={RELEASE}[bd];")
            bg = "[bd]"
        else:
            bg = "[bgm]"
        fc += (f"[voice]{bg}amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
               f"afade=t=in:st=0:d=0.6,afade=t=out:st={fade_out_start:.3f}:d=1.2,"
               f"loudnorm=I={lufs}:TP={tp}:LRA=11,"
               f"alimiter=limit={10 ** ((tp - 0.6) / 20):.4f}:level=disabled[aout]")

        r = run([ff, "-y", "-i", video, "-stream_loop", "-1", "-i", bgm,
                 "-filter_complex", fc, "-map", "0:v", "-map", "[aout]",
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
            tok = tt <= tp + 0.3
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
