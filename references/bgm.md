# 背景音与配乐层

短剧的听觉分三层，本文件管的是第三层。

| 层 | 谁能听见 | 来源 | 本管线做法 |
|---|---|---|---|
| **画内音**（diegetic） | 角色能听见 | H3 原生生成 | 台词 + 动作音。提示词里的 `Ambience:` 行 |
| **环境音**（soundscape） | 角色能听见 | H3 原生 / 后期合成 | 无台词镜的呓语由 `fix-nodialogue-episode.mjs` 压掉 |
| **非画内配乐**（non-diegetic） | **只有观众能听见** | **本层：后期混入** | 本文件 |

## 为什么配乐放后期，不放提示词里

官方 H3 提示词确实有 `non_diegetic_music` 段，可以逐镜让模型生成配乐。本管线选后期，理由：

1. **集内一致性**：9 集必须共用一条音乐语汇。逐镜让模型生成，每镜配器都会漂，集内就散了。
2. **可控**：后期能精确控制音量、duck、淡入淡出、循环接缝；提示词里的配乐控制不了这些。
3. **可测**：后期配乐能和画面一起被验收脚本量到；提示词里的配乐无法单独测量。
4. **不烧渲染时间**：换配乐不用重渲（重渲一镜 10—13 分钟）。

代价：H3 原生音频里只保留人声与环境音，配乐层单独做。

## 官方 `non_diegetic_music` 写法（若走提示词路线，或写生成工具的 prompt）

官方规范（`base-en.txt` §4.7）：

- **1—3 句英文**
- 只写 **配器 / 速度 / 节奏 / 动态变化**
- **不要用抽象情绪词**，不要解释配乐的情绪功能
- 没有配乐时写 `N/A`

官方示例：

```
non_diegetic_music: Sparse piano notes at a slow tempo, joined by sustained low strings that gradually increase in volume before fading out.
```

> 这条规矩同样适用于**音乐生成工具的 prompt**：写「拨弦贝斯 + 中速 + 八分音符行走 + 弱动态」，
> 不要写「悬疑的、俏皮的、感人的」。工具也是靠描述性词汇生成，写情绪形容词只会得到泛化的罐头音乐。

## 配乐来源

| 来源 | 适合 | 注意 |
|---|---|---|
| `mcode-tools connector__matrix__batch_text_to_music` | **原创配乐**，一次最多 5 首，MP3/WAV | 不传 `lyrics` = 纯器乐；prompt 用配器/速度/节奏描述 |
| 授权音源库 | 真实录音质感 | 商用授权要留档（来源 + 许可 + 下载日期） |

`batch_text_to_music` 的调用形态：

```bash
mcode-tools connector call connector__matrix__batch_text_to_music --args-file req.json
# req.json:
# {"requests":[{"prompt":"...","format":"mp3","sample_rate":44100,"bitrate":128000,"output_file":"bgm_ep01.mp3"}]}
# 返回 success_items[].node_id → mcode-tools get_asset_url <node_id> → 下载到本地
```

## 配乐清单

`配乐/bgm-manifest.json`：

```json
{
  "theme": {
    "file": "bgm_theme.mp3",
    "prompt": "Warm pizzicato strings and marimba playing a short recurring four-note motif over a light upright bass, steady moderate tempo, friendly and open dynamics, no vocals.",
    "node_id": "..."
  },
  "episodes": {
    "01": { "file": "bgm_ep01.mp3", "prompt": "...", "note": "深夜潜行，拨弦 + 走动贝斯" },
    "02": { "file": "bgm_ep02.mp3", "prompt": "...", "note": "学校日常，木吉他 + 刷鼓" }
  }
}
```

`node_id` 要留档：生成结果不落本地时还能按 id 找回。

## 混音规范（硬数值）

| 参数 | 值 | 理由 |
|---|---|---|
| BGM 基础增益 | **-20 dB** | 短剧人声是主角，BGM 只做底 |
| 侧链阈值 | 0.02（约 -34 dBFS） | 只在人声真正出声时压 |
| 压缩比 | 8:1 | 压得够但不抽 |
| attack / release | 20 ms / 300 ms | attack 快，避免盖住台词头；release 慢，避免音乐断断续续 |
| 归一化 | `loudnorm I=-16 LUFS, TP=-1.5 dBTP, LRA=11` | 短剧网络播放通用响度；TP 留 1.5 dB 防削波 |
| 淡入 / 淡出 | 0.6 s / 1.2 s | 避免音乐突兀起落 |

侧链方向别搞反：**人声是主轨，BGM 是被压的**。
`sidechaincompress` 的第一个输入是主轨、第二个是侧链，所以要 `[bgm][voice]sidechaincompress`。

## 混音位置（关键，写错就判据失效）

后期链里必须放在 **烧字幕之后、验收之前**：

```
回收 → 去字 → 修音 → 片头检测 → 合并+烧字幕 → 混BGM → 单集验收 → 伪影扫描 → 字幕同步
```

理由是红线「判据要打在观众真正看到的那一份文件上」：

- 混在**验收之前** → 验收量到的就是最终交付件 ✅
- 混在**验收之后** → 验收量的是没配乐的版本，交付的是配乐的版本 → **判据失效** ❌

## 字幕同步不受影响

`verify-subsync.mjs` 的 VAD 跑在 `成片\第NN集\*.mp4` **分镜**上，不是合集，
所以混 BGM 不改变它的输入，字幕时间线不会漂。

但**要新增一条判据**（下面这条）。

## 新判据：人声清晰度 + duck 生效自证

BGM 混完必须量两件事：

1. **整体响度**：归一化后 integrated LUFS 落在 -16 ± 1，真峰值 ≤ -1.5 dBTP。
2. **duck 真的生效**：把 BGM 层单独渲两个版本——
   - `bgm_noduck`：只加增益，不做侧链
   - `bgm_duck`：加了侧链压缩

   然后在**有人声的区间**比较两者的电平：必须差 **≥ 6 dB**（说明人声一出声，BGM 被压下去了）；
   在**无人声的区间**比较：必须差 **≈ 0 dB**（说明没有误伤）。

   **自证方式**：把侧链阈值调到 0（等于关掉 duck）跑一次，有人声区间的差值应降到 ≈ 0 dB——
   这证明量法本身能分辨开；再打开 duck，差值回到 ≥ 6 dB。两条同时成立，这条判据才算可用。
   **跑完没报错不等于验过了**（见 incidents 5.1）。

`scripts/mix-bgm.py` 会把这两个数直接打出来。

## 脚本

```bash
python scripts/mix-bgm.py "<合集字幕版.mp4>" "<bgm.mp3>" "<输出.mp4>" \
    [--srt "<字幕.srt>"] [--gain-db -20] [--no-duck]
```

输出：混音前后响度、duck 生效证据、真峰值。

## 接入 run-post.mjs

```js
// 配乐文件不存在 → 跳过并警告（不是失败：这个项目可能故意不要配乐）
// 混音出错 → 标 ✗，保留未混音版本，在汇报里点名
ok = step('混配乐', () => mixBgm(epNo)) && ok;
```

## 交付

- 交付件仍是 `成片\合集\第NN集_<标题>_字幕版.mp4`（**含配乐的才是这一份**）
- 换了配乐的重混版本：旧件加 `旧_` 前缀移入 `成片\合集\旧版_归档\`（文件保留，不删）
- 配乐源文件放 `配乐\`，清单 `配乐\bgm-manifest.json` 一起交付
