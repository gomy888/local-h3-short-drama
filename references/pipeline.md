# 管线脚本清单与移植改写表

本机三个项目的 `_work` 目录都是完整管线副本。下面按阶段列出实际用到的脚本与职责，
新项目复制后按「移植改写表」改写即可，不必从零重写。

## 阶段一：资产

| 脚本 | 职责 | 新项目要改什么 |
|---|---|---|
| `assets-plan.json` | 资产清单（角色/场景/道具 id + 生成提示词 + 每张独立负面词） | 重写内容 |
| `gen-assets.mjs` | 读 plan 提交 Z-Image 出图；支持 `--only=` / `--skip=` / `--seed=` / `--plan=` | 输出目录常量 |
| `collect-assets.mjs` | 从 ComfyUI 出图目录回收资产到 `资产图/` | 输入目录常量；**按 mtime 取最新** |

角色卡/场景图/道具图分三个子目录。场景图的 `<场景id>_xxx.png` 命名会被 `submit-video.mjs`
按前缀匹配（`f.startsWith(sid + '_')`），改名前缀会匹配不到。

三类资产的出图模板、字段顺序、负面词策略、场景拆变体判据、道具绑不绑的判据见
**references/assets.md**；角色换了衣服要同步的四处也在该文件末尾。

## 阶段二：分镜数据

| 脚本 | 职责 |
|---|---|
| `episodes/epNN-data.mjs` | 每集单一真源：`LINES`（台词原文）/ `DELIVER`（交付短语）/ `SHOTS`（镜位、refs、动作、镜头参数） |
| `build-wjm.mjs` | 校验 + 生成 `shots/shots-*.json`、剧本 JSON、`outline.json`、分镜 MD |

builder 硬校验项（不通过以非零退出）：台词不重不漏、单镜 ≤50 字、单句 ≤35 字、
`<d>` 之外无中文、`<d>` 条数与台词条数一致、refs 合法（角色 ≤4 / 场景恰好 1 且在最后 / 道具 ≤2 / 总数 ≤9）。

refs 归一化顺序恒为 **角色 → 道具 → 场景**（场景恒在最后），这样 `<Picture N>` 编号在同镜内稳定，
`Cast:` 行的顺序与 `Picture N` 才能对齐。

## 阶段三：渲染

| 脚本 | 职责 | 关键参数 |
|---|---|---|
| `submit-video.mjs` | 构图并提交 H3 Ref2VA | `<起-止集>` / `--only=E0N-MM` / `--only-file=missing.txt` / `--from=` `--to=` / `--tag=` / `--seed=` / `--front` / `dry`（裸词，不是 `--dry`） |
| `missing-shots.mjs` | 以 ComfyUI 出片目录为唯一事实来源重算缺镜 | `<起-止集>`；产出 `missing-shots.txt` |

`--front` 走 ComfyUI `/prompt` 的 `front:true` → server.py 里 number 取负 → 队列小顶堆 → 排最前。
同一批内用 `-(1e6 + (总数 - i))` 保持提交顺序。

构图参数：`W_=1184 H_=672 LENGTH=243 TRIM=10.0`，`task_type: Ref2VA`、`audio_mode: native`、
`strict_prompt_tags: true`、`reference_video_policy: official_2_to_15s`、8 步 turbo LoRA。

## 阶段四：后期链

| 脚本 | 职责 |
|---|---|
| `collect-all.mjs` | 回收整集分镜到 `成片\第NN集\`；**按 mtime 取最新版本并清掉旧副本** |
| `deburn-episode.mjs` + `deburn_cv.py` + `model_text.py` | 去字：抹掉画面内模型文字；误伤服装细节时改 `model_text.py` 判据 |
| `fix-nodialogue-episode.mjs` + `fix-nodialogue.py` | 无台词镜去呓语（合成房间声 / 整镜环境音 / 切静音） |
| `trim-episode.py` / `trim-head.py` | 片头参考图残留检测与裁剪（`--report` 只报，`--apply` 剪） |
| `merge-episode.mjs` | concat 合并 + 生成字幕 + 烧录；**gamma 按实测亮度决定加不加** |
| `build-subs.mjs` | 依据分镜实际时长生成 `.srt` / `.ass` 并烧录 |
| `verify-episode.mjs` | 单集验收 10 项 |
| `panel-scan-ep.py` | 多宫格伪影扫描；含 `merged_scan()` 扫合集字幕版 |
| `scan-white-merged.py` / `white-ratio-ep.py` / `measure-bright.py` | 白底残留、亮度实测 |
| `verify-subsync.mjs` | 字幕起点是否落在人声区间内 |
| `audit-delivered.py` | 终审已交付集，出目视审计图 |
| `run-post.mjs` | 把上面按固定顺序串起来：`node run-post.mjs <集号>` |

配乐层插在**「合并+烧字幕」之后、「单集验收」之前**：

| 步骤 | 脚本 | 说明 |
|---|---|---|
| 混非画内 BGM | `mix-bgm.py` | 人声优先 + 侧链 duck + 响度归一；判据全过才替换交付件，不通过保留原文件并标失败 |

配乐规范、配乐清单 schema、人声清晰度判据见 **references/bgm.md**。
**混在验收之后 = 判据失效**（验收量的是没配乐的版本，交付的是配乐的版本）。

## 阶段五：目视复核与自检工具（本 skill 自带）

| 脚本 | 职责 |
|---|---|
| `scripts/shot-grid.py` | 把一集所有分镜拼成一张目视总表（唯一能抓人物拓扑缺陷的手段） |
| `scripts/identity-grid.py` | 按角色聚合成跨镜身份对照表（角色卡 + 该角色出现的各镜帧），查「同一角色跨镜是不是同一人」 |
| `scripts/mix-bgm.py` | 混非画内配乐（BGM）：侧链 duck + 响度归一，并自证没压住人声 |
| `scripts/q-peek.mjs` | 按 number 排序查看队列，确认插队是否生效 |
| `scripts/verify-line-fingerprint.mjs` | 台词逐字指纹锁：比对分镜 `<d>` 与原始台词表，退出码非 0 即不可提交 |
| `scripts/h3-node-check.mjs` | 读 `/object_info/<class>` 列出 H3 节点真实必填/可选字段与动态输入名 |

后两个是评测基线组贡献的改进——前者把「台词不能改」从「数量不变」升级成「逐字一致」，
后者避免照抄过时节点图导致 ComfyUI 静默 validation error。

## 移植改写表

从母项目复制 `_work` 后，逐项改写并 grep 验证无残留：

| 改写项 | 说明 |
|---|---|
| 项目根路径 | 所有脚本顶部的 `ROOT` / `W` 常量，出现在 `collect-*` `merge-*` `verify-*` `build-subs` `lib/subsync.mjs` |
| ComfyUI `input/<项目>_资产` | `submit-video.mjs` 的 `IN`；`stage()` 每次提交时重新拷贝，别手工改这里 |
| ComfyUI `output/<项目名>` | `submit-video.mjs` 的 `filename_prefix`、`collect-all.mjs` 的 `OUT` |
| shots 文件名 | `shots-<范围>.json`（如 `shots-1-9.json`） |
| 剧本/分镜 MD 文件名 | `短剧剧本_第001-009集.json`、`第001—009集_分镜提示词.md` |
| 集数与镜数口径 | `verify-episode.mjs` 的 EXPECT 来源、`outline.json` 的 shots 字段 |
| 时长规范区间 | `verify-episode.mjs` 与 `merge-episode.mjs` 的 `durLo/durHi`（80—100s / 285—320s） |
| gamma 滤镜 | `merge-episode.mjs` 的 concat 步骤；按实测亮度决定 |
| 字幕英文白名单 | `verify-episode.mjs` 的 `ALLOWED`（如 `OKR` / `WiFi`） |
| `lib/subsync.mjs` | 只改 ROOT；**复制时最容易漏**，漏了会静默失效 |

改完跑一遍残留扫描：`grep -rn '母项目名|拼音' _work/`，必须 0 命中。

### 移植时必须递归改写

母项目的 `rewrite-paths.mjs` 只遍历 `_work` 顶层，**不递归进 `lib/`**，
所以它恰恰改不到自己点名的 `lib/subsync.mjs`——移植后字幕同步会静默失效。

改写脚本要递归 `lib/`、`episodes/`、`scripts/` 等子目录，并在改完后逐个 grep 确认。

### 移植时容易漏的硬编码

| 位置 | 问题 | 处理 |
|---|---|---|
| `build-wjm.mjs` 的 `'一二三四五六七八九'[no-1]` | 集数 ≥10 时输出「第undefined集」 | 改成数组带兜底或用数字集号 |
| `shots-<范围>.json` 文件名 | 在 5 个脚本里硬编码（`build-subs` `merge-episode` `verify-episode` `submit-video` `collect-all`） | 全局替换成新范围 |
| `lib/` 里的 `ROOT` | 顶层脚本改不到 | 递归改写 |
| 时长规范 `durLo/durHi` | 沿用母项目的集时长 | 按新项目重设 |
| `merge-episode.mjs` 的 gamma vf | 沿用母项目标定 | 按实测亮度决定加不加 |
| `verify-episode.mjs` 的字幕英文白名单 | 沿用母项目 | 按新剧实际专有词调整 |

## 无人值守值守任务

渲染周期超过一两个小时时，用定时任务推进而不是手动轮询。任务提示词必须写清五件事：

1. **健康检查**：GET `/queue` 取 running/pending 数（取条目用 `.map(p=>p[0])`）；
   扫 `comfy_err.log` 尾部找 `DEVICE_LOST` / `OutOfMemory` / `Traceback`；
   端口不通时用 `start-comfy.ps1` 幂等重启。
2. **重算缺镜**：`node missing-shots.mjs <起-止集>`。
3. **队列恢复**：DEVICE_LOST/OOM 导致队列被清空时，`submit-video.mjs <起-止集> --only-file=missing-shots.txt --seed=<新种子>`；
   种子必须换新，否则可能反复出同一条坏片。
   ★ 补交的**触发条件**是「队列被 DEVICE_LOST/OOM 清空（running=0 且 pending=0）但仍有缺镜」。
   **队列非空时值守不会补交** → 主对话可以在队列非空期间自己补交而不撞号；
   但主对话自己补交后**必须等这些任务落地再把定时任务放回去** ——
   否则队列再次变空时值守会补交同一批 → 撞号 → 被 ComfyUI 静默删除。
4. **逐集推进**：渲齐的集跑 `run-post.mjs <集号>` → 数值复核 → **目视复核（shot-grid）** → 异常镜 `--front` 重渲。
5. **结束条件**：全部集交付且验收通过 → 输出交付清单 → 删除定时任务自身。

另外在项目里维护 `渲染排错记录.md`，每次新事故追加「现象 → 原因 → 处置」，
并在任务提示词里要求值守任务把新踩坑写进去——否则下一轮会重复踩同一个坑。

### 值守任务与主对话并发会打架

定时任务跑在自己的对话里，和主对话可能同时处理同一集，各自发一次重渲 →
重复提交、编号撞车、后期链被两个进程同时写。

对策：

- 主对话里**不要**和值守任务处理同一集。手动做某集之前先看定时任务的运行记录，
  或者干脆把手上的活交给值守任务，别两边都做。
- 值守任务的提示词里加一条并发保护：某集最新出片文件距今 <30 分钟，
  视为有人在处理，本轮跳过该集并汇报。
- 提交重渲后把镜号记下来，重跑后期链前确认它已落地（出片目录出现该镜 mp4）。

### 暂停 / 恢复一批渲染（用户中途叫停）

**停机三步，顺序不能反**：

1. **先关定时任务**（把 `enabled` 置 false）—— 否则它会在你撤队之后又补交一批。
2. **先存队列快照再撤**：把 `/queue` 的 `queue_running` + `queue_pending` 全量落盘
   （`number` / `prompt_id` / `filename_prefix`），恢复时照快照重提，避免撞号。
3. **再按 `prompt_id` 撤**（`scripts/q-cancel.mjs`；传队列号会静默失效），
   撤完必须回查 `/queue` 确认 pending / running 归零。

**恢复三步**：

1. **ComfyUI 是否活着**（关机过就幂等重启，见 references/windows-notes.md）。
2. **重算缺镜 + 重提**：`node missing-shots.mjs <起-止集>` → 产出 `missing-shots.txt`
   → `node submit-video.mjs <起-止集> --only-file=missing-shots.txt --seed=<新种子>`。
   ★ 清单文件名是 **`missing-shots.txt`**（`missing-shots.mjs` 的实际产出），
   不是 `missing-only.txt` —— 写错名字会读不到文件而**静默少交镜头**。
3. **重收出片再跑后期链**：`collect-all.mjs` 按 mtime 取最新，回收目录里可能还留着上一版 ——
   **不重收就跑 `run-post.mjs`，交付的是旧版本**（见 references/incidents.md 5.5）。
