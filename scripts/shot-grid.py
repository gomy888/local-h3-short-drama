#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把一集的所有分镜各抽 N 帧拼成一张目视总表。

用途：这是本管线里**唯一能抓出人物拓扑缺陷**的手段。
白底扫描 / 模型文字扫描 / 多宫格扫描三道数值判据都只查画面底色与文字，
对「只有头没有身体的漂浮头部」「同一个人被复制成两个」全部失灵；
这两类缺陷只有把一集的帧摆在一起用眼睛看才能发现。

用法：
  python shot-grid.py <分镜目录> <输出png> [每镜抽帧数=2] [每行镜数=2] [缩放=0.42]

示例：
  python shot-grid.py "D:\项目\成片\第01集" "D:\项目\_work\shot-grid-ep01.png" 2 2 0.42

依赖：opencv-python（用 ComfyUI 自带的 python_embeded\\python.exe）、ffmpeg。
分镜目录下的文件名形如 E01-03_E01-03_00001_.mp4，镜号取第一个下划线前的部分。
"""
import os
import subprocess
import sys

import cv2
import numpy as np

FF = os.environ.get("FFMPEG") or r"F:\ComfyUI-Intel\ComfyUI-intel-aki-v1.1\python_embeded\Lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"
W, H = 1184, 672
SHOT_FRAMES = 240          # 单镜 10 秒 @24fps


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    src_dir = sys.argv[1]
    out = sys.argv[2]
    per_shot = int(sys.argv[3]) if len(sys.argv) > 3 else 2
    per_row = int(sys.argv[4]) if len(sys.argv) > 4 else 2
    scale = float(sys.argv[5]) if len(sys.argv) > 5 else 0.42

    files = sorted(f for f in os.listdir(src_dir) if f.endswith(".mp4"))
    if not files:
        print(f"目录里没有 mp4：{src_dir}")
        sys.exit(1)
    tw, th = int(W * scale), int(H * scale)

    tiles = []
    for f in files:
        seg = f.split("_")[0]
        frames = [int((k + 0.5) / per_shot * (SHOT_FRAMES - 1)) for k in range(per_shot)]
        sel = "+".join(f"eq(n\\,{i})" for i in frames)
        p = subprocess.run(
            [FF, "-v", "error", "-i", os.path.join(src_dir, f), "-vf",
             f"select='{sel}',scale={tw}:{th}", "-vsync", "0",
             "-frames:v", str(len(frames)), "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        a = np.frombuffer(p.stdout, np.uint8).reshape(-1, th, tw, 3)
        if len(a) < len(frames):
            print(f"  {seg} 只取到 {len(a)}/{len(frames)} 帧")
            continue
        for i, fr in enumerate(a):
            c = fr.copy()
            cv2.rectangle(c, (0, 0), (200, 24), (0, 0, 0), -1)
            cv2.putText(c, f"{seg} {i}", (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 1, cv2.LINE_AA)
            tiles.append(c)

    cols = max(1, per_row * per_shot)
    rows = [tiles[i:i + cols] for i in range(0, len(tiles), cols)]
    hmax = max(t.shape[0] for r in rows for t in r)
    wmax = max(t.shape[1] for r in rows for t in r)
    canvas = np.zeros((hmax * len(rows), wmax * cols, 3), np.uint8)
    for ri, r in enumerate(rows):
        for ci, t in enumerate(r):
            canvas[ri * hmax:ri * hmax + t.shape[0], ci * wmax:ci * wmax + t.shape[1]] = t

    ok, buf = cv2.imencode(".png", canvas)
    with open(out, "wb") as fh:
        fh.write(buf.tobytes())
    print(f"{len(files)} 镜 -> {len(tiles)} 格 -> {out} {canvas.shape}")
    print("打开这张 PNG 后逐镜核对：人数是否等于该镜 Cast 行的人数 / 有无只有头没有身体的漂浮头部 / "
          "有无同一人被复制成两个 / 有无多宫格拼版 / 有无画面内文字。")


if __name__ == "__main__":
    main()
