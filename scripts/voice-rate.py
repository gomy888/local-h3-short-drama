#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""对白实际语速实测判据。

从**字幕时间轴**算每镜真实说出来多快（字/秒），再和「场景选型表」给出的目标档位比对。

为什么从字幕算：
  字幕是按真实人声对齐生成的（build-subs.mjs 对齐过起点），
  所以「字幕起点→终点」就是那段话真实占用的时间，字数除以它 = 实际语速。
  这比看提示词里写的 "slow, careful" 准——那只是意图，这里是结果。

两个数不是一回事（见 references/voice-tone.md §4.4）：
  - 容量上限 7—8 字/秒：一镜 10 秒能塞下多少字（决定台词该不该拆句）
  - 实际语速   2—8 字/秒：成片里真说出来多快（含停顿、气口、轻声）

用法：
  python voice-rate.py <第01集.srt> <shots.json> [--profile <voice-profile.json>] [--ep 1] [--json]

退出码：0 = 无 FAIL；1 = 有 FAIL（语速严重跑偏 / 台词塞太满）。

纯标准库实现（不依赖 numpy / cv2）。
"""

import json
import os
import re
import sys

# 实际速率分档（字/秒）——第 01 集实测校准
BANDS = {
    "slow": (1.5, 3.0),
    "medium": (3.0, 5.5),
    "fast": (5.5, 8.0),
}
ORDER = ["slow", "medium", "fast"]


def parse_ts(t):
    t = t.strip().replace(",", ".")
    parts = t.split(":")
    if len(parts) != 3:
        raise ValueError("bad timestamp: %r" % t)
    h, m, s = parts
    return int(h) * 3600 + int(m) * 60 + float(s)


def parse_srt(path):
    with open(path, "r", encoding="utf-8-sig") as f:
        raw = f.read()
    out = []
    for block in re.split(r"\n\s*\n", raw.strip()):
        lines = [x for x in block.splitlines() if x.strip()]
        if len(lines) < 2:
            continue
        # 时间行是**含 "-->" 的那一行**，不一定是第 2 行（有的 srt 没有序号行）
        ti = next((i for i, x in enumerate(lines) if "-->" in x), None)
        if ti is None:
            continue
        a, b = lines[ti].split("-->")
        text = "\n".join(lines[ti + 1:])
        out.append({"start": parse_ts(a), "end": parse_ts(b), "text": text.strip()})
    return out


def load_shots(path):
    with open(path, "r", encoding="utf-8") as f:
        j = json.load(f)
    if isinstance(j, list):
        return j
    return [j[k] for k in sorted(j.keys(), key=lambda x: int(x) if x.isdigit() else 0)]


def count_chars(text):
    """字数：中日韩汉字 + 字母数字（不含空白与标点）。"""
    n = 0
    for ch in text:
        if ch.isspace():
            continue
        if "\u4e00" <= ch <= "\u9fff" or "\u3040" <= ch <= "\u30ff":
            n += 1
        elif ch.isalnum():
            n += 1
    return n


def band_of(rate):
    for b in ORDER:
        lo, hi = BANDS[b]
        if lo <= rate <= hi:
            return b
    return "slow" if rate < BANDS["slow"][0] else "fast"


def band_distance(a, b):
    return abs(ORDER.index(a) - ORDER.index(b))


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__)
        return 2
    srt_path = args[0]
    shots_path = args[1]
    profile_path = None
    ep = 1
    as_json = "--json" in args
    if "--profile" in args:
        profile_path = args[args.index("--profile") + 1]
    if "--ep" in args:
        ep = int(args[args.index("--ep") + 1])

    srt = parse_srt(srt_path)
    shots = load_shots(shots_path)
    prefix = "E%02d-" % ep
    ep_shots = [s for s in shots if str(s.get("segment", "")).startswith(prefix)]
    if not ep_shots:
        print("shots.json 里找不到 %s 的镜头" % prefix)
        return 2

    profile = {}
    if profile_path and os.path.exists(profile_path):
        with open(profile_path, "r", encoding="utf-8") as f:
            profile = json.load(f)
    prof_shots = profile.get("shots", {})

    rows = []
    t = 0.0
    for s in ep_shots:
        dur = float(s.get("duration", 10))
        t0, t1 = t, t + dur
        t = t1
        seg = s.get("segment", "?")
        lines = [l for l in srt if t0 <= l["start"] < t1]
        chars = sum(count_chars(l["text"]) for l in lines)
        speech = sum(max(0.0, l["end"] - l["start"]) for l in lines)
        rate = (chars / speech) if speech > 0 else None
        occupancy = (speech / dur) if dur else 0.0
        want = None
        ps = prof_shots.get(seg)
        if ps:
            for ch, v in ps.items():
                if isinstance(v, dict) and v.get("pace"):
                    want = v["pace"]
                    break
        rows.append({
            "segment": seg, "t0": t0, "t1": t1, "lines": len(lines),
            "chars": chars, "speech": round(speech, 2), "occupancy": round(occupancy, 3),
            "rate": round(rate, 2) if rate is not None else None,
            "band": band_of(rate) if rate is not None else None,
            "want": want,
        })

    findings = []
    for r in rows:
        if r["lines"] == 0:
            r["verdict"] = "SKIP"
            r["note"] = "无台词镜"
            continue
        if r["occupancy"] > 0.92:
            findings.append({"level": "FAIL", "segment": r["segment"],
                             "msg": "台词塞太满：人声占镜 %.0f%%（>92%%），H3 只能赶着念" % (r["occupancy"] * 100)})
            r["verdict"] = "FAIL"
            r["note"] = "塞太满"
            continue
        if r["speech"] < 0.4:
            findings.append({"level": "WARN", "segment": r["segment"],
                             "msg": "人声只占 %.2fs，疑似没把话说满" % r["speech"]})
            r["verdict"] = "WARN"
            r["note"] = "话没说完？"
            continue
        if r["want"]:
            d = band_distance(r["band"], r["want"])
            if d == 0:
                r["verdict"] = "PASS"
                r["note"] = "%s 档，达标" % r["band"]
            elif d == 1:
                findings.append({"level": "WARN", "segment": r["segment"],
                                 "msg": "语速 %.2f 字/秒（实测 %s，目标 %s）→ 差一档" % (r["rate"], r["band"], r["want"])})
                r["verdict"] = "WARN"
                r["note"] = "差一档"
            else:
                findings.append({"level": "FAIL", "segment": r["segment"],
                                 "msg": "语速 %.2f 字/秒（实测 %s，目标 %s）→ 差两档以上" % (r["rate"], r["band"], r["want"])})
                r["verdict"] = "FAIL"
                r["note"] = "跑偏两档"
        else:
            r["verdict"] = "INFO"
            r["note"] = "无目标档位（档案未标 pace）"

    fails = sum(1 for f in findings if f["level"] == "FAIL")
    warns = sum(1 for f in findings if f["level"] == "WARN")
    rated = [r for r in rows if r["rate"] is not None]
    summary = {
        "episode": ep, "shots": len(rows),
        "rated_shots": len(rated),
        "rate_min": min((r["rate"] for r in rated), default=None),
        "rate_max": max((r["rate"] for r in rated), default=None),
        "band_dist": {b: sum(1 for r in rated if r["band"] == b) for b in ORDER},
        "fails": fails, "warns": warns,
        "rows": rows, "findings": findings,
        "ok": fails == 0,
    }

    if as_json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        print("=== 对白实际语速实测（第%02d集）===" % ep)
        print("镜号        台词条  字数  人声(s)  占用   字/秒   实际档  目标档  判定")
        for r in rows:
            print("%-11s %4d  %5d  %6.2f  %5.0f%%  %6s  %-7s %-7s %s" % (
                r["segment"], r["lines"], r["chars"], r["speech"], r["occupancy"] * 100,
                ("%.2f" % r["rate"]) if r["rate"] is not None else "-",
                r["band"] or "-", r["want"] or "-", r["verdict"] + (" " + r["note"] if r["note"] else "")))
        print("")
        for f in findings:
            print("  [%s] @%s %s" % (f["level"], f["segment"], f["msg"]))
        if rated:
            print("语速区间 %.2f—%.2f 字/秒；分档 %s" % (
                summary["rate_min"], summary["rate_max"],
                " ".join("%s=%d" % (b, summary["band_dist"][b]) for b in ORDER)))
        print("FAIL %d / WARN %d → %s" % (fails, warns, "PASS" if summary["ok"] else "FAIL"))
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
