# 语音活动检测（VAD）：输出真实人声区间
# 判据：16k 单声道 → 32ms 窗 / 16ms 跳 → 每帧算 RMS、频谱平坦度、高频能量占比
#   voiced = 能量高于本镜峰值门限 且 频谱平坦度低（有谐波结构）且 高频占比够（排除低频轰鸣）
import json
import os
import re
import shutil
import sys
import subprocess
import collections
import numpy as np

def find_ffmpeg():
    """ffmpeg 路径解析：环境变量 FFMPEG → imageio_ffmpeg 自带 → PATH。"""
    env = os.environ.get("FFMPEG")
    if env and os.path.exists(env):
        return env
    site = os.path.join("F:", "ComfyUI-Intel", "ComfyUI-intel-aki-v1.1", "python_embeded",
                        "Lib", "site-packages", "imageio_ffmpeg", "binaries")
    if os.path.isdir(site):
        for f in sorted(os.listdir(site)):
            if re.match(r"^ffmpeg.*[.]exe$", f, re.I):
                return os.path.join(site, f)
    p = shutil.which("ffmpeg")
    if p:
        return p
    raise SystemExit("✗ 找不到 ffmpeg（设 FFMPEG 环境变量或装 ffmpeg）")


FF = find_ffmpeg()
SR = 16000
N = 512
HOP = 256


def read_pcm(path):
    cmd = [FF, '-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', str(SR), '-f', 's16le', '-']
    raw = subprocess.run(cmd, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def running_min(x, w):
    """滑动窗最小值（单调队列），用来估本地噪声底"""
    dq = collections.deque()
    out = np.empty(len(x), dtype=x.dtype)
    for i, v in enumerate(x):
        while dq and x[dq[-1]] >= v:
            dq.pop()
        dq.append(i)
        while dq[0] <= i - w:
            dq.popleft()
        out[i] = x[dq[0]]
    return out


def _frames(sig, flat_thr=0.25, rel_thr=0.05, rms_floor=0.0025, excess_min=10.0):
    """一帧一算：RMS / 频谱平坦度 / 高频占比 / 浊音标记。vad() 与 scored_segments() 共用。"""
    if len(sig) < N:
        return None, None, None
    cnt = 1 + (len(sig) - N) // HOP
    idx = np.arange(N)[None, :] + HOP * np.arange(cnt)[:, None]
    fr = sig[idx]

    win = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N) / (N - 1))
    fr = fr * win
    rms = np.sqrt((fr ** 2).mean(axis=1) + 1e-12)

    spec = np.abs(np.fft.rfft(fr, axis=1)) ** 2 + 1e-12
    lo = int(round(80 / SR * N))
    hi = int(round(4000 / SR * N))
    band = spec[:, lo:hi]
    flat = np.exp(np.log(band).mean(axis=1)) / band.mean(axis=1)

    hf_lo = int(round(1000 / SR * N))
    hf = band[:, hf_lo - lo:]
    hf_ratio = hf.sum(axis=1) / np.maximum(band.sum(axis=1), 1e-12)

    peak = float(np.percentile(rms, 99.5))
    thr = max(peak * rel_thr, rms_floor)
    # 超出本地噪声底的分贝数：嘈杂场景里人声是底噪之上的调制
    floor = running_min(rms, 100)
    excess = 20 * np.log10(np.maximum(rms, 1e-9) / np.maximum(floor, 1e-9))
    voiced = (rms > thr) & (flat < flat_thr) & (excess > excess_min)
    return rms, flat, voiced


def _segments(voiced, min_frames=6, merge_gap=0.28, min_dur=0.18):
    segs = []
    start = -1
    for i, v in enumerate(voiced):
        if v and start < 0:
            start = i
        elif (not v) and start >= 0:
            if i - start >= min_frames:
                segs.append([start * HOP / SR, i * HOP / SR])
            start = -1
    if start >= 0 and len(voiced) - start >= min_frames:
        segs.append([start * HOP / SR, len(voiced) * HOP / SR])

    merged = []
    for s in segs:
        if merged and s[0] - merged[-1][1] <= merge_gap:
            merged[-1][1] = s[1]
        else:
            merged.append(list(s))
    return [s for s in merged if s[1] - s[0] >= min_dur]


def vad(path, flat_thr=0.25, rel_thr=0.05, rms_floor=0.0025,
        excess_min=10.0, min_frames=6, merge_gap=0.28, min_dur=0.18):
    sig = read_pcm(path)
    rms, flat, voiced = _frames(sig, flat_thr, rel_thr, rms_floor, excess_min)
    if voiced is None:
        return []
    segs = _segments(voiced, min_frames, merge_gap, min_dur)
    return [[round(a, 3), round(b, 3)] for a, b in segs]


def _f0_track(sig, voiced, fmin=60.0, fmax=400.0):
    """逐帧基频与谐波度（自相关峰高比例）。非浊音帧给 (0, 0)。"""
    win = int(SR * 0.04)
    hop = HOP
    lo = max(2, int(SR / fmax))
    hi = min(win - 2, int(SR / fmin))
    f0 = np.zeros(len(voiced), dtype=np.float64)
    harm = np.zeros(len(voiced), dtype=np.float64)
    for s in range(0, max(1, len(sig) - win), hop):
        i = s // hop
        if i >= len(voiced) or not voiced[i]:
            continue
        fr = sig[s:s + win]
        if len(fr) < win:
            break
        fr = fr - fr.mean()
        ac = np.correlate(fr, fr, mode="full")[win - 1:]
        if ac[0] <= 0:
            continue
        seg = ac[lo:hi]
        if len(seg) == 0:
            continue
        k = int(np.argmax(seg))
        harm[i] = float(seg[k] / ac[0])
        if harm[i] < 0.30:
            continue
        f0[i] = SR / (lo + k)
    return f0, harm


def scored_segments(path, min_dur=0.30, fmin=60.0, fmax=400.0):
    """给每个语音突发打「像不像连续说话」的分数，并给出基频统计。

    为什么需要：VAD 只看能量/谐波/高频占比，**撞击、关门、道具落地这类音效
    同样有谐波结构**，会被判成「有人声」。字幕锚点如果取「第一个突发」，
    就会锚到音效上 —— 实测《我们家超吵》ep03 E03-04：搪瓷盆砸下去的声音占了
    0.19—4.5s，奶奶那句「像我孙子一样结实！」其实在 4.0—8.0s，
    字幕因此早出现 4 秒，念的时候画面上已经没有字。

    每段返回 dict：
      s, e      起止秒
      medF0     该段浊音帧的基频中位数（Hz）
      stab      基频稳定性：落在中位数 ±25% 内的浊音帧占比
      voiced    该段浊音帧占比
      score     voiced × stab（越大越像连续说话）
    """
    sig = read_pcm(path)
    rms, flat, voiced = _frames(sig)
    if voiced is None:
        return []
    segs = _segments(voiced)
    if not segs:
        return []
    f0, harm = _f0_track(sig, voiced, fmin, fmax)
    out = []
    for a, b in segs:
        if b - a < min_dur:
            continue
        i0, i1 = int(a * SR / HOP), min(len(f0), int(b * SR / HOP))
        if i1 <= i0:
            continue
        vmask = voiced[i0:i1]
        vf0 = f0[i0:i1][vmask]
        vr = float(vmask.mean())
        if len(vf0) >= 3:
            med = float(np.median(vf0))
            keep = np.abs(vf0 - med) <= 0.25 * med
            stab = float(keep.mean())
        else:
            med = 0.0
            stab = 0.0
        out.append({
            "s": round(a, 3), "e": round(b, 3),
            "medF0": round(med, 1),
            "stab": round(stab, 3),
            "voiced": round(vr, 3),
            "score": round(vr * stab, 3),
        })
    return out


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    scored = '--scores' in sys.argv
    if scored:
        out = [scored_segments(p) for p in args]
        print(json.dumps(out if len(out) > 1 else out[0]))
    else:
        out = [vad(p) for p in args]
        print(json.dumps(out if len(out) > 1 else out[0]))
