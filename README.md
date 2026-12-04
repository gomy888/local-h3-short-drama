# 本地 H3 短剧生产管线

在**本机 ComfyUI（Intel Arc XPU）**上用 **MiniMax-H3 Ref2VA** 批量生产中文短剧：
源剧本 → 分镜数据 → 角色/场景/道具资产图 → H3 提示词 → 渲染 → 去字/修音/合并/烧字幕 → 验收 → 交付。

不是「调一次 API 出个视频」的教程，是**一整条批量生产线**：9 集 81 镜 × 10 秒 ≈ 810 秒成片，
单镜渲染 10—11 分钟，整轮 14 小时，中途要无人值守跑完并且**交得出验收通过的成片**。

> 方法论来自三个已跑通并全部交付的真实项目：
> 《大雍开局死囚靠算账翻盘》101 集 909 镜 ·《人生小满》17 集 ·《我们家超吵》9 集 81 镜。
> 本文里的每条约束都对应一次真实踩坑，不是从文档抄来的最佳实践。

---

## 为什么需要这个 Skill

短剧生产里最容易出事的不是渲染慢，而是**交出去的东西是坏的，而验收报告说一切正常**。

真实发生过的事：

| 事故 | 数值判据的反应 | 实际后果 |
|---|---|---|
| 合集 40.04—40.33s 出现「白底角色设定表」拼版 | `panel-scan-ep.py` 逐镜扫描**全绿** | 观众看到的是设定表，不是镜头 |
| 画面里出现「只有头、没有身体」的爸爸后脑勺，持续 7 秒 | 白底/画字/多宫格**三道全绿** | 明显穿帮 |
| 提示词要三个人，实际渲染出**四个人**（李芸被复制一份） | 同上，**三道全绿** | 角色错乱 |
| `probe_text.py` 移植时漏了 | 「画面内模型文字：无」 | **判据根本没跑，验收假通过** |
| 在场角色没绑参考图 | 全部通过 | 爸爸被渲成高瘦黑发的陌生男人 |

结论：**检不出已知缺陷 = 判据作废，不能拿无效判据充当验证。**
这个 Skill 把「数值判据 + 目视复核 + 判据自证」三件事固化成流程里不可省的步骤。

---

## 核心方法论

### 1. 后期链顺序不可调

```
回收 → 去字 → 修音（无台词镜去呓语）→ 片头参考图残留检测 → 合并+烧字幕
     → 单集验收 → 多宫格伪影扫描 → 字幕-语音同步
```

- **去字必须在修音之前**：去字用原片覆盖成片，会把修音结果冲掉。
- **修音必须在合并之前**：合并后是一条音轨，拆不回去。

### 2. 判据要打在观众真正看到的那一份文件上

成片分镜是合并**前**的，合集字幕版是合并**后**的，同一帧灰度不同。
浅灰底（≥235 占比 0.27—0.52）在分镜阶段过不了 245 阈值，合集 gamma 提亮后才被推过 245 暴露出来——
判据只扫分镜就会全绿放行。

### 3. 每条判据都要做阳性对照

「跑完没报错」不等于「验过了」。判据依赖缺失时会静默返回空结果，验收照样打 ✓。

做法：用 ffmpeg `drawtext` 在字幕带合成一行白字再探测，期望 `hits=240/240、gate=true`；
真实镜必须 `hits=0`。两条同时成立才算这条判据可用。

### 4. 三条提示词加固行

```
Layout: one continuous cinematic frame; ... never a character sheet, a multi-view portrait collage ...
        each person appears exactly once in a single natural pose, with exactly one head and one body each,
        no duplicated face, no extra or floating head, no headless body ...

Cast:   exactly three people in this frame: the schoolboy with the red scarf,
        the grandmother in the bright red track jacket, the mother in the beige home-wear and white apron.
        Each of them has one head and one body, each of them appears once, and nobody else is in the frame.
```

`Cast:` 是**肯定式**人数约束——模型对「恰好 N 人是谁」的执行力强于 Layout 里的否定式禁令。
只在有 Layout 禁令时，E01-07 渲染出了四个人。

还有一条更根本的：**在场角色必须绑参考图**。
提示词里写了谁在场、refs 里没绑，H3 只能凭空生成一个「泛用人」。

### 5. 队列插队

ComfyUI `/prompt` 支持显式负数 `number`，队列是小顶堆，负数排最前。
**重渲一律带 `--front`**，否则会排在几十条待渲任务末尾，等十几个小时。
注意只给 `front:true` 而不给显式 `number` 时同批会**倒序**跑。

### 6. gamma 是按场景实测标定的，不是通用参数

| 场景 | 实测均值 | 处置 |
|---|---|---|
| 暗调剧场 | ~30 | 合并加 `-vf eq=gamma=1.8` |
| 明亮卡通场景 | 111—171 | **不加**，加了必过曝 |

亮度判断必须看数值——图像显示端会提亮暗图，肉眼不可靠。
还要**母版与字幕版各测一次**：实测字幕版过曝 0.1665%、母版 0.0518%，差值全是烧录字幕的白色像素。

---

## 脚本

| 脚本 | 作用 |
|---|---|
| `scripts/shot-grid.py` | 把一集所有分镜各抽 N 帧拼成一张总表。**唯一能抓人物拓扑缺陷的手段** |
| `scripts/q-peek.mjs` | 按 `number` 排序查看队列，确认插队是否生效（`/queue` 返回的是 heap 数组，不排序） |
| `scripts/verify-line-fingerprint.mjs` | 台词逐字指纹锁：比对分镜 `<d>` 与原始台词表。builder 的「不重不漏」不校验逐字 |
| `scripts/h3-node-check.mjs` | 读 `/object_info/<class>` 列出 H3 节点真实必填/可选字段与动态输入名 |

```bash
python scripts/shot-grid.py "<成片/第01集>" "<out.png>" 2 2 0.42
node   scripts/q-peek.mjs 8
node   scripts/verify-line-fingerprint.mjs "<shots.json>" "<lines.json>"
node   scripts/h3-node-check.mjs
```

---

## 安装

本 Skill 面向 Mavis / MiniMax Code：

```bash
# 复制到技能目录
cp -r . ~/.minimax/skills/local-h3-short-drama/

# 或作为项目级技能
cp -r . <your-repo>/.minimax/skills/local-h3-short-drama/
```

### 换机器要改的地方

脚本里的 ComfyUI 路径按本机 **F 盘**写的，换机器改这几处即可：

| 位置 | 改成 |
|---|---|
| `scripts/shot-grid.py` 的 `FF` | 你的 ffmpeg 路径（或设环境变量 `FFMPEG`） |
| `scripts/h3-node-check.mjs`、`scripts/q-peek.mjs` | 传参 `[API=http://127.0.0.1:8188]` |
| `SKILL.md` 的「环境坐标」表 | 你的 ComfyUI / Python / ffmpeg 路径 |

模型要求：H3 Ref2VA（`minimax_h3_ref2va_pruned_int8_convrot` + 8 步 turbo LoRA）、
资产模型 Z-Image Turbo、Intel Arc B70 XPU（单镜 10—11 分钟）。

---

## 目录

```
local-h3-short-drama/
├── SKILL.md                    触发面 + 10 步流程 + 三条红线 + 故障表 + Windows 适配
├── references/
│   ├── pipeline.md             阶段脚本清单、移植改写表、无人值守值守任务写法
│   ├── prompt-spec.md          提示词解剖、refs 绑定规则、Cast/Layout、台词容量
│   ├── verification.md         判据目录 + 盲区矩阵 + 自证方式 + 静默失效
│   └── incidents.md            三个项目的事故台账（现象→原因→处置）
└── scripts/                    4 个确定性工具，全部可独立运行
```

---

## License

[MIT](LICENSE) © 2026 PenglongHuang
