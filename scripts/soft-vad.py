#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""软 VAD：比 vad.py 灵敏的门限，用来定位「轻声句」的完整人声区间。

为什么要有它：
  - vad.py 的门限（峰值×0.05 + 噪声底）在安静镜里能抓到正常说话，
    但**轻声/气声/低声线的台词会整句漏掉**
    （实测《我们家超吵》ep01 E01-06 旧片那句「已录屏。」就没被 vad.py 抓到，
      而它是正常台词，只是说得轻）。
  - 字幕显示窗口又不是真实说话区间（显示时长有封顶，会截短也会把停顿算进去）。
  → 语速只能在「真实人声区间」上量；字幕落点也必须落在真实人声区间上。

做法：RMS 包络 + 滑动最小值估本地噪声底 → 取高于噪声底 K dB 的帧为语音
      → 合并间隔 < gap 的相邻区间 → 输出每段的时长/RMS/F0/F0 稳定性。
      **F0 稳定性**是这里的关键指标：门声、脚步、撞击虽然「有声音」，
      但基频抖得厉害（稳定性 0.2—0.4），人说话则稳定在 0.5 以上。

用法：python soft-vad.py <文件.mp4> [更多文件...]
"""
import math
import os
import re
import subprocess
import sys

import numpy as np

SR = 16000
HOP = int(SR * 0.01)      # 10ms
WIN = int(SR * 0.03)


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
    for p in ("ffmpeg", "C:/ffmpeg/bin/ffmpeg.exe"):
        if os.path.exists(p):
            return p
    raise SystemExit("✗ 找不到 ffmpeg（设 FFMPEG 环境变量或装 ffmpeg）")


FF = find_ffmpeg()


def read_wav(src):
    cmd = [FF, '-v', 'error', '-i', src, '-vn', '-ac', '1', '-ar', str(SR), '-f', 's16le', '-']
    raw = subprocess.run(cmd, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0


def running_min(x, w):
    dq = []
    out = np.empty(len(x))
    for i, v in enumerate(x):
        while dq and x[dq[-1]] >= v:
            dq.pop()
        dq.append(i)
        while dq[0] <= i - w:
            dq.pop(0)
        out[i] = x[dq[0]]
    return out


def median_f0(a, fmin=60.0, fmax=400.0):
    """自相关估基频 + 稳定性（落在中位 F0 ±25% 的帧占比）。"""
    win = int(SR * 0.04)
    hop = int(SR * 0.01)
    lo = max(2, int(SR / fmax))
    hi = min(win - 2, int(SR / fmin))
    vals = []
    for s in range(0, max(1, len(a) - win), hop):
        fr = a[s:s + win]
        if len(fr) < win or np.sqrt((fr ** 2).mean()) < 0.002:
            continue
        fr = fr - fr.mean()
        ac = np.correlate(fr, fr, mode="full")[win - 1:]
        if ac[0] <= 0:
            continue
        seg = ac[lo:hi]
        if len(seg) == 0:
            continue
        k = int(np.argmax(seg))
        if seg[k] / ac[0] < 0.30:
            continue
        vals.append(SR / (lo + k))
    if not vals:
        return None, 0.0
    med = float(np.median(vals))
    keep = sum(1 for v in vals if abs(v - med) <= 0.25 * med) / len(vals)
    return med, keep


def soft_segments(a, above_db=7.0, gap=0.22, min_dur=0.12):
    """返回 [{s,e,dur,rms_dbfs,f0,stab}]。"""
    n = 1 + max(0, (len(a) - WIN)) // HOP
    idx = np.arange(WIN)[None, :] + HOP * np.arange(n)[:, None]
    idx = idx[idx[:, -1] < len(a)]
    fr = a[idx]
    rms = np.sqrt((fr ** 2).mean(axis=1) + 1e-12)
    floor = running_min(rms, max(1, int(1.0 / (HOP / SR))))
    thr = np.maximum(floor * (10 ** (above_db / 20.0)), rms.max() * 0.02)
    voiced = rms > thr
    segs = []
    s = None
    for i, v in enumerate(voiced):
        if v and s is None:
            s = i
        elif (not v) and s is not None:
            segs.append([s * HOP / SR, i * HOP / SR])
            s = None
    if s is not None:
        segs.append([s * HOP / SR, len(voiced) * HOP / SR])
    merged = []
    for g in segs:
        if merged and g[0] - merged[-1][1] <= gap:
            merged[-1][1] = g[1]
        else:
            merged.append(list(g))
    out = []
    for a0, b0 in merged:
        if b0 - a0 < min_dur:
            continue
        seg = a[int(a0 * SR):int(b0 * SR)]
        f0, stab = median_f0(seg)
        r = float(np.sqrt((seg ** 2).mean()))
        out.append({
            "s": round(a0, 3), "e": round(b0, 3), "dur": round(b0 - a0, 3),
            "rms_dbfs": round(20 * math.log10(r), 1) if r > 0 else None,
            "f0": round(f0, 1) if f0 else None,
            "stab": round(stab, 3),
        })
    return out


def main():
    for p in sys.argv[1:]:
        if p.startswith('--'):
            continue
        a = read_wav(p)
        segs = soft_segments(a)
        print(f"\n=== {os.path.basename(p)} ===")
        for s in segs:
            print(f"  {s['s']:>6.2f}—{s['e']:<6.2f} 时长{s['dur']:>5.2f}s  "
                  f"{(s['rms_dbfs'] if s['rms_dbfs'] is not None else 0):>6}dBFS  "
                  f"F0{(s['f0'] if s['f0'] else 0):>6}Hz  稳定{(s['stab'] or 0) * 100:>5.1f}%")


if __name__ == "__main__":
    main()
