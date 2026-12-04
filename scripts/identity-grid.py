#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按角色聚合跨镜身份对照表：每个角色一行 = 角色卡 + 该角色出现的各镜关键帧。

用途：补上 SKILL.md 目视复核五件事漏掉的第六条——**同一角色跨镜是不是同一个人**。
单镜五件事（人数 / 漂浮头 / 人物复制 / 多宫格 / 画面内文字）全是单镜视角，
查不出「这一镜里的人像个人，但和角色卡完全不是同一个人」这类漂移
（我们家超吵 E01-04 的父亲被渲成高瘦黑发的陌生男人，单镜五件事全绿）。
只能把同一角色的各镜帧摆成一行，用眼睛从左往右扫。

用法：
  python identity-grid.py <分镜目录> <shots.json> <角色卡目录> <输出png> [每镜抽帧数=1] [缩放=0.42]

示例：
  python identity-grid.py "D:\\项目\\成片\\第01集" "D:\\项目\\_work\\shots\\shots-1-9.json" \
      "D:\\项目\\资产图\\角色卡" "D:\\项目\\_work\\identity-grid-ep01.png"

依赖：opencv-python（用 ComfyUI 自带的 python_embeded\\python.exe）、ffmpeg。
- 分镜目录下的文件名形如 E01-03_E01-03_00001_.mp4，镜号取第一个下划线前的部分。
- shots.json 的每个条目要有 `segment` 和 `refs`（refs 里 `char_` 开头的是角色）。
- 角色卡目录下的文件名是「角色名.png」，对应 refs 里的 `char_<角色名>`。
  也会尝试 `char_<角色名>.png` 与前缀模糊匹配。

注意：cv2.putText 画不了中文，所以图上只标 ASCII（REF / 镜号），
每行对应哪个角色打印在 stdout。
"""
import json
import os
import subprocess
import sys

import cv2
import numpy as np

FF = os.environ.get("FFMPEG") or r"F:\ComfyUI-Intel\ComfyUI-intel-aki-v1.1\python_embeded\Lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"
W, H = 1184, 672
SHOT_FRAMES = 240          # 单镜 10 秒 @24fps


def imread(path):
    """cv2.imread 不认中文路径（ incidents.md 已记），必须 np.fromfile + imdecode。"""
    try:
        buf = np.fromfile(path, dtype=np.uint8)
    except OSError:
        return None
    if buf.size == 0:
        return None
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)


def shot_frames(video, per_shot, tw, th):
    idxs = [int((k + 0.5) / per_shot * (SHOT_FRAMES - 1)) for k in range(per_shot)]
    sel = "+".join(f"eq(n\\,{i})" for i in idxs)
    p = subprocess.run(
        [FF, "-v", "error", "-i", video, "-vf",
         f"select='{sel}',scale={tw}:{th}", "-vsync", "0",
         "-frames:v", str(len(idxs)), "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        return np.frombuffer(p.stdout, np.uint8).reshape(-1, th, tw, 3)
    except ValueError:
        return np.zeros((0, th, tw, 3), np.uint8)


def label(img, text):
    c = img.copy()
    cv2.rectangle(c, (0, 0), (190, 22), (0, 0, 0), -1)
    cv2.putText(c, text, (5, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 1, cv2.LINE_AA)
    return c


def find_card(char_dir, char_id):
    stem = char_id[5:] if char_id.startswith("char_") else char_id
    for cand in (f"{char_id}.png", f"{stem}.png", f"{stem}.jpg", f"{stem}.jpeg"):
        p = os.path.join(char_dir, cand)
        if os.path.isfile(p):
            return p
    for f in sorted(os.listdir(char_dir)):
        if f.lower().endswith((".png", ".jpg", ".jpeg")) and os.path.splitext(f)[0].startswith(stem):
            return os.path.join(char_dir, f)
    return None


def main():
    if len(sys.argv) < 5:
        print(__doc__)
        sys.exit(2)
    src_dir, shots_json, char_dir, out = sys.argv[1:5]
    per_shot = int(sys.argv[5]) if len(sys.argv) > 5 else 1
    scale = float(sys.argv[6]) if len(sys.argv) > 6 else 0.42

    with open(shots_json, encoding="utf-8") as fh:
        shots = json.load(fh)

    # 角色 -> 出现的镜号
    char_shots = {}
    for s in shots:
        seg = s.get("segment")
        if not seg:
            continue
        for r in s.get("refs") or []:
            if isinstance(r, str) and r.startswith("char_"):
                char_shots.setdefault(r, []).append(seg)

    if not char_shots:
        print(f"shots.json 里没找到 char_ refs：{shots_json}")
        sys.exit(1)

    # 镜号 -> 最新出片文件
    latest = {}
    for f in os.listdir(src_dir):
        if not f.endswith(".mp4"):
            continue
        seg = f.split("_")[0]
        p = os.path.join(src_dir, f)
        if seg not in latest or os.path.getmtime(p) > os.path.getmtime(latest[seg]):
            latest[seg] = p

    tw, th = int(W * scale), int(H * scale)
    rows = []
    for char_id in sorted(char_shots):
        segs = [x for x in dict.fromkeys(char_shots[char_id]) if x in latest]
        missing = [x for x in dict.fromkeys(char_shots[char_id]) if x not in latest]
        if missing:
            print(f"  {char_id}: 缺出片，跳过 {', '.join(missing)}")
        if not segs:
            continue
        tiles = []
        card = find_card(char_dir, char_id)
        if card:
            img = imread(card)
            if img is not None:
                tiles.append(label(cv2.resize(img, (tw, th), interpolation=cv2.INTER_AREA), "REF"))
            else:
                print(f"  {char_id}: 角色卡读不出来 {card}")
        else:
            print(f"  {char_id}: 找不到角色卡（{char_dir}）")
        for seg in segs:
            for i, fr in enumerate(shot_frames(latest[seg], per_shot, tw, th)):
                tiles.append(label(fr, seg if per_shot == 1 else f"{seg} {i}"))
        if tiles:
            rows.append((char_id, tiles))
            print(f"行 {len(rows)}: {char_id}  出现在 {len(segs)} 镜 -> {', '.join(segs)}")

    if not rows:
        print("没有可拼的行")
        sys.exit(1)

    cols = max(len(t) for _, t in rows)
    canvas = np.zeros((th * len(rows), tw * cols, 3), np.uint8)
    for ri, (_, tiles) in enumerate(rows):
        for ci, t in enumerate(tiles):
            canvas[ri * th:ri * th + t.shape[0], ci * tw:ci * tw + t.shape[1]] = t

    ok, buf = cv2.imencode(".png", canvas)
    with open(out, "wb") as fh:
        fh.write(buf.tobytes())
    print(f"{len(rows)} 个角色 -> {out} {canvas.shape}")
    print("每行 = 一个角色：REF 是角色卡，右边是该角色出现的各镜关键帧。"
          "从左往右扫，看脸型/发型是否同一人、服装是否还是同一套、身高比例是否稳定。")


if __name__ == "__main__":
    main()
