#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""字符 → 拼音（无声调）映射，供字幕锚点判据做同音容忍。

为什么需要它：
    ASR 会把同音字听成别的字。实测《我们家超吵》ep01 E01-06 的「已录屏。」
    被听成「一路平」「一路平安」——读音一模一样，字符完全不同。
    字符级 LCS 相似度 = 0 → 正确的字幕被误判成错位。
    换成拼音音节级比较后 yi-lu-ping vs yi-lu-ping → 相似度 1.0。

用法（stdin → stdout，都是 JSON）：
    echo '{"chars":["已","录","屏"]}' | python pinyin.py
    → {"ok":true,"map":{"已":"yi","录":"lu","屏":"ping"}}

依赖 pypinyin（可选）：pip install pypinyin
没装时返回 {"ok":false,"error":...}，调用方应退回字符级相似度。
"""
import json
import sys


def main():
    try:
        data = json.load(sys.stdin)
    except Exception as e:  # noqa: BLE001
        json.dump({"ok": False, "error": "bad stdin: %s" % e}, sys.stdout, ensure_ascii=False)
        return
    chars = data.get("chars") or []
    try:
        from pypinyin import pinyin, Style
    except Exception as e:  # noqa: BLE001
        json.dump({"ok": False, "error": "pypinyin missing: %s" % e}, sys.stdout, ensure_ascii=False)
        return

    out = {}
    for ch in chars:
        if ch in out:
            continue
        try:
            syl = pinyin(ch, style=Style.NORMAL, errors=lambda x: x)
            out[ch] = syl[0][0] if syl and syl[0] else ch
        except Exception:  # noqa: BLE001
            out[ch] = ch
    json.dump({"ok": True, "map": out}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
