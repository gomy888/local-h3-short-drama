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


def vad(path, flat_thr=0.25, rel_thr=0.05, rms_floor=0.0025,
        excess_min=10.0, min_frames=6, merge_gap=0.28, min_dur=0.18):
    sig = read_pcm(path)
    if len(sig) < N:
        return []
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
    out = [s for s in merged if s[1] - s[0] >= min_dur]
    return [[round(a, 3), round(b, 3)] for a, b in out]


if __name__ == '__main__':
    out = [vad(p) for p in sys.argv[1:]]
    print(json.dumps(out if len(out) > 1 else out[0]))
