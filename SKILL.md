---
name: local-h3-short-drama
description: |
  在本机 ComfyUI（Intel Arc XPU）上用 MiniMax-H3 Ref2VA 批量生产中文短剧：
  源剧本 → 分镜数据 → 角色/场景/道具资产图 → H3 提示词 → 渲染 → 去字修音合并烧字幕 → 验收 → 交付。
  当用户说 "做一部短剧"、"把这个剧本改成短剧"、"继续渲染下一集"、"批量出集"、
  "成片里有画面文字 / 多宫格 / 穿模 / 人物重复 / 过曝"，
  或要新建/续做一个本机 H3 短剧项目时使用。
  不要用于：调用云端 MiniMax H3 API 出单个视频（用 write-h3-prompts）、
  代码逐帧绘制的讲解片/片头（用 minimax-video:lucid）、纯图片生成、与本机 ComfyUI 无关的通用剪辑。
---

# 本地 H3 短剧生产管线

把剧本做成可交付的分集短剧视频，全流程在本机跑：ComfyUI 出资产图 → MiniMax-H3 Ref2VA 渲染镜头 →
后期链 → 数值+目视双判据验收 → 交付。

三个已跑通的实例：《大雍开局死囚靠算账翻盘》101 集 909 镜、《人生小满》17 集、《我们家超吵》9 集 81 镜。
本 skill 沉淀的是这三个项目共同的**方法与硬约束**，不是某一个项目的脚本。

## 环境坐标（本机）

| 项 | 值 |
|---|---|
| ComfyUI 根 | `F:\ComfyUI-Intel\ComfyUI-intel-aki-v1.1\ComfyUI` |
| API | `http://127.0.0.1:8188` |
| 启动 | `powershell -ExecutionPolicy Bypass -File <某项目>\_work\start-comfy.ps1`（幂等：端口活着就跳过） |
| Python | `F:\ComfyUI-Intel\ComfyUI-intel-aki-v1.1\python_embeded\python.exe`（含 cv2、numpy） |
| ffmpeg | `F:\ComfyUI-Intel\ComfyUI-intel-aki-v1.1\python_embeded\Lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe` |
| 视频模型 | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` + LoRA `minimax_h3_ref2v_turbo_8step_v1.0_768p_bf16.safetensors` |
| 资产模型 | `z_image_turbo_bf16.safetensors` + `qwen_3_4b.safetensors`（type lumina2）+ `ae.safetensors` |
| 分辨率 | 1184×672（≈0.8M，32 的倍数），24fps，10 秒/镜 |

换机器或换 ComfyUI 安装位置时，先核对上面每一项再动手——这些路径散落在几十个脚本的常量里。

## Inputs to collect

开始前从用户或上下文里确认这几项，缺一项就会返工：

- **剧本原文与分集结构**：集数、每集标题、场次。台词是否**原文照搬**（默认是）。
- **每集时长与镜数**：本管线的标准是「每镜 10 秒」，集时长 = 镜数 × 10。
  大雍 30 镜/集（300s）、小满 30 镜/集、我们家超吵 9 镜/集（90s）。
- **画风**：写实真人 还是 3D 卡通。两者负面词相反，混用会污染整集资产。
- **角色表、场景表、道具表**：每集镜头里会出现谁、在哪、用什么道具。
- **是否已有可复用的管线副本**：本机三个项目的 `_work` 都是完整管线副本，新项目从其中一个复制改写，
  比从零重写快得多（见 references/pipeline.md 的移植表）。

## Procedure

### 0. 先跑一镜样片，再批量提交

提交整集之前，先渲 1 镜并**逐帧看**：画风对不对、身份与角色卡是否一致、口型是否在说话、
有没有拼版伪影、亮度是否合理。样片不过关就批量提交，等于十几个小时的渲染全白跑。
（我们家超吵 81 镜是先渲 E01-01 验证通过，才一次性提交剩下 80 镜。）

### 1. 建项目骨架 + 移植后期链

从已有项目复制 `_work`（含 `lib/`）到新项目 `_work`，然后**按表改写**，不要手改每个脚本。
完整改写清单见 references/pipeline.md「移植改写表」。

必须改写：项目根路径、ComfyUI `input/<项目>_资产` 与 `output/<项目名>` 目录名、
集数与镜数口径、时长规范区间（80—100s / 285—320s / …）、字幕源文件名。

**不要动母项目的 `_work`**：大雍有 4 个常驻进程（supervisor / watchdog / auto-pipeline×2）会重新
spawn 并重读文件，改它等于破坏另一个在跑的项目。小满、超吵都是复制独立副本。

### 2. 出资产图（Z-Image Turbo）

角色卡 / 场景图 / 道具图，每张 1344×768。**三类底子不同**：角色卡纯白底、场景图是完整环境照、
道具图浅色底——不要都做成白底，场景图做白底会让 H3 渲出空背景。
完整出图规范见 **references/assets.md**（三套模板、字段顺序、负面词策略、场景拆变体判据、
道具绑不绑的判据、改一处必须同步的四处）。

- 白底 + 多视图版式是**拼版伪影的诱因**：H3 会把角色卡的版式当成构图复刻（见 references/incidents.md）。
  提示词里用 `Layout:` 行从源头禁止。实测：多视图资产 + 每镜 `Layout:` 行，超吵 81 镜 0 拼版；
  没有 `Layout:` 的大雍 909 镜出 7 镜拼版。角色卡改单幅（`single figure only, no character sheet,
  no multi-view`）方向更彻底但**本机未验证**，新项目要试可以试，`Layout:` 行不能省。
  场景图同样禁拼版：不要做「主图 + 顶部亮条 + 左下卧室格」这种格子版式，模型会跟着格子走
  （提示词写剧场观众席、模型渲出卧室）。场景图的**主要陈设与光线来源要写进提示词**，
  H3 会忠实继承，甚至把它们当成主体。
- 资产图必须**逐张目视复核**：模型经常漏画设定里的关键服装（林小满的下装一度渲染成露腿短裤）。
  发现漏画 → 提示词补具体描述 + 给该资产单独加负面词 → 换 seed 重渲。
  **负面词只在事故之后定向加**，不做预防性长清单（超吵 16 张道具图统一带
  `hands, fingers, palm, people, characters, busy background`，那是道具图的硬规则；
  角色卡的负面词则要一事一议）。
- 收集脚本要**按修改时间取最新**，不要按文件名 sort 取第一个（重渲会留下 `_00001_` / `_00002_` 两份）。

### 3. 写分镜数据（单一真源） + builder 校验

把台词与镜头写进 `_work/episodes/epNN-data.mjs`（`LINES` / `DELIVER` / `SHOTS`），
由 builder 生成 `shots/shots-<范围>.json`、剧本 JSON、outline、分镜 MD。

builder 必须做硬校验并在不通过时以非零退出：台词不重不漏、单镜 ≤50 字、单句 ≤35 字、
`<d>` 之外无中文、refs 合法（角色 ≤4、场景恰好 1 且在最后、道具 ≤2、总数 ≤9）。
**校验不过不要提交渲染**——台词漏一句就是观众听不到的一句。

但 builder 的「不重不漏」**不校验逐字**：手滑把「一根，一碗的意思」写成「一根，一碗意思」照样放行，
「`<d>` 总数不变」也抓不到替换（数量一样、内容变了）。
所以要再加一道**台词逐字指纹锁**：从原始剧本抽出台词表，和分镜里所有 `<d>[Chinese]` 逐字比对——
用 `scripts/verify-line-fingerprint.mjs <shots.json> <lines.json>`，退出码非 0 即不可提交。

台词容量：H3 实际语速 7—8 字/秒，10 秒镜留呼吸后单镜 ≤50 字、单句 ≤35 字。
超 35 字的句子在自然停顿处（。？！—）拆成 `LxxA` / `LxxB`，拆后逐字与原文一致。

### 4. 写 H3 提示词

固定骨架（顺序有讲究）：`Reference binding` → `Style` → `Ambience` → 画面动作 → 台词
→ `Layout` → `Cast` → `Camera` / `Framing` / `Focus` / `Eyeline` / `Camera stability`。

两条关键加固（完整规则见 references/prompt-spec.md）：

- **`Layout:`** 禁拼版 + 禁人物拓扑缺陷（无重复脸、无漂浮头、无无头身体）。
- **`Cast:`** 肯定式人数约束，按 refs 里角色数自动生成：`exactly three people in this frame: ...`。
  **肯定式约束比 Layout 里的否定式禁令有效得多**——模型对「恰好 N 人是谁」的执行力强于「不要怎样」。

**在场角色必须绑参考图。** 提示词里写了谁在场，refs 里就必须有那个人的角色卡；
漏绑了 H3 只能凭空生成一个「泛用人」（我们家超吵 E01-04 的父亲一度渲成高瘦黑发、
绿衫白围裙的陌生男人，E01-05 背景的妈妈成了棕色卷发黄开衫）。
refs 里没绑的人，模型不会用你设想的样子。角色卡上限 4 张／镜，够用就都绑上。

台词格式固定：`<英文交付短语>, (S1) <说话人> <动词>: <d>[Chinese] 台词</d>`。
交付短语在 `<d>` 前面，既是表演指令，也把音频挂到正确的人（多角色同框镜尤其重要）。

**角色指代要逐个点名**。裸指代 `the woman` + 泛指 `three faces are stacked` 会诱发 H3 把同一人复制两份
（我们家超吵 E01-07 实际渲染出四个人）。写成
`the mother in the beige home-wear and white apron on the left, the grandmother in the bright red track jacket in the middle`，
并与 `Cast:` 行、`Picture N` 编号三者一致。`eye` / `focus` 行里也别留残留的指代
（E01-07 的 eye 曾写「then at the man」，而那一镜根本没有男人）。

排查工具：`_work/check-stale-char.mjs`——扫出「提示词里出现、但 refs 里没有该角色」的称呼。
注意误报（"the childrens desk" 含 "the child"），而且**画外提及一般不会凭空生成人**
（eye 行提到某人但画面里没出现，不是缺陷），只修「人在画面里」的那些。

### 4.1 运镜与光线：按叙事功能选，不是按审美挑

每镜两个可选字段：`move`（运镜）和 `light`（这一镜的具体光）。
写进 `episodes/epNN-data.mjs` 的 SHOTS，builder 自动生成两行。

**运镜**用 MiniMax 官方三维度写法：**运动类型 × 幅度 × 速度**，写成自然英文动作句：

```
Camera movement: The camera pushes in with small amplitude at slow speed toward the bowl
```

官方 13 类运动类型（`Zoom In/Out`、`Push In/Out`、`Pan`、`Truck`、`Tilt`、`Pedestal`、
`Arc Shot`、`Tracking Shot`、`Static Shot`、`Shake`、`POV`、`Roll`）、叙事功能 → 选型决策表、
光线词库、以及《我们家超吵》第 01 集 9 镜的实战选型样例，全部见
**references/camera-light.md**。

三条硬规则：

1. **一镜一运动**——多个运动用 `then` 串起来会被 H3 自己切成多镜。
2. **多角色同框镜默认 `Static Shot`**——漂浮头和人物复制两个事故都出在多角色同框镜上。
3. **光线不能和场景参考图打架**——`Reference binding` 已经写死光跟随场景图，
   `Lighting:` 只能强化场景图已有的光，不能改色温或换光源。

`Camera:` 行管静态参数（景别/机位/焦段/景深），`Camera movement:` 管运动，
两者分工。**有运镜的镜不再写 `Camera stability: stable.`**（互斥）。

字段缺失 → 这两行不生成 → 老镜提示词**逐字不变**（已对 81 镜验证过）。

### 4.2 语音 · 语调 · 语速：按场景选，按角色锁

官方 H3 §4.4 把 **pitch（音高）/ timbre（音色）/ speaking rate（语速）/ accent（口音）/ delivery（表达姿态）**
列为「建立稳定说话人身份」的标准要素，且这些描述**全部写在 `<d>` 外**。

**三层分离**是选型的关键：

| 层 | 内容 | 谁定 | 可否逐镜改 |
|---|---|---|---|
| 音色 / 音高 | `a low, slightly husky adult male voice` | 角色声线档案 | **不可**，改了就是串声线 |
| 语调 tone / 语速 pace | `in a guilty, hushed tone` / `at a slow, careful pace` | 按场景逐镜选 | 可 |
| 动词 | `whispers` / `shouts` / `calls out` | 按场景 | 可，必须与 tone 一致 |

写法（声线短语紧跟说话人名）：

```
... (S1) the father in the green checkered shirt with a low, slightly husky adult male voice,
in a guilty, hushed tone, at a slow, careful pace whispers: <d>[Chinese] 减肥第七天，就吃一根面……</d>
```

**场景 → 语调/语速选型决策表（16 类场景）**、角色声线档案 schema、
语速档位与字/秒的对应、以及注入代码，全部见 **references/voice-tone.md**。

三条要点：

1. **音色 ≠ 情绪**：音色写生理特征（breathy/raspy/hoarse/clear/bright），
   情绪写 tone/cadence。混写，声线就没法跨镜复用。
2. **语速写死在提示词层，后期改不了**——后期变速会连带毁掉字幕同步。
   写错只能重渲（10—11 分钟/镜）。
3. **同镜内同一个人只能有一个 `(S#)`**：一次生成里出现两个说话人，
   模型可能给同一个人两条嗓子。我们家超吵实测 6 镜中招
   （E01-09 / E02-05 / E02-08 / E03-08 / E06-08 / E09-09）。

声线档案写成项目级 `voice-profile.json`（角色 → 音色/音高 + 逐镜 tone/pace），
跨集共用一份。判据：`scripts/voice-check.mjs`（声线漂移、同镜双 ID、语调矛盾）
与 `scripts/voice-rate.py`（从字幕时间轴实测每镜字/秒，对目标档位）。
注入用 `scripts/voice-prompt.mjs`，**字段缺失时提示词逐字不变**（已对 81 镜实测）。

三种注入档位（见 references/voice-tone.md §9.1.1）：
- **全声线**（音色 + 语气 + 语速）—— 新项目从头建档案时用；
- **只写语气/语速**（`toneOnly: true`）—— 给**已经渲好**的角色补表演时用。
  音色由角色参考图锁住，重写音色描述会让模型换嗓子 → 跨镜角色漂移，比语气不对更糟；
- **同镜逐句不同语气**（`shotVoice[角色]` 写成数组）—— 一镜里同一个人说两句话、语气要分开时。

档案的 `shots` 段是**设计意图**，真正写进提示词的镜头另列一张 **apply 清单**：
逐镜独立渲染的项目里，「提示词 = 已渲染版本」是不变量，
给渲好的镜头补描述却不重渲，就会出现提示词 ≠ 成片，事后无法追溯（见 §9.1.3）。

### 5. 提交渲染

单镜 10—11 分钟（XPU）。81 镜 ≈ 14 小时，所以插队能力很重要：

- **先核对 H3 节点的真实字段**：`scripts/h3-node-check.mjs` 读 `/object_info/<class>`，
  列出各节点的必填/可选输入和动态输入名（如 `ref_images.ref_image_0..9`）。
  照抄别处的节点图容易带着过时字段提交，而 ComfyUI 对缺必填只在日志里报一行 validation error。
- `/prompt` 支持 `front:true`，server.py 里 number 取负 → 队列是小顶堆（`execution.py` 的 `heapq.heappush`）
  → 负数排最前。**重渲一律带 `--front`**，否则会排在几十条待渲任务末尾等十几个小时。
  注意只给 `front:true` 而不给显式 `number` 时同批会**倒序**跑，要自己显式给负数。
- 改提示词后要重渲的一大批：先 `POST /queue {"clear":true}` 清掉旧 prompt 的待渲任务，再重新提交。
- **撤任务用 `scripts/q-cancel.mjs`**（镜号 / 队列号 / prompt_id 都认，撤完自动回查是否真离队）。
  ★ 本机 ComfyUI 0.34.0 的 `POST /queue {"delete":[N]}` 匹配的是 **prompt_id**（`server.py`：
  `lambda a: a[1] == id_to_delete`），**传队列号会 HTTP 200 但一条都没删**——静默失效。
  ★ **正在跑的那一条也能撤**：`POST /api/jobs/{prompt_id}/cancel` 对 running 走 interrupt。
  撤掉它省一整镜 GPU，更重要的是**陈旧提示词的出片会按 mtime 盖掉好版本**（收集脚本按 mtime 取最新）。
  凡是「撤销/删除类」接口，**HTTP 200 不等于生效**，必须回查状态。
- 缺镜重算用 `missing-shots.mjs`：**以 ComfyUI 实际出片目录为唯一事实来源**，不依赖任务表或内存状态。
  遇到 DEVICE_LOST 清空队列时靠它 + `--only-file=missing-shots.txt` 恢复。

### 6. 跑后期链（顺序固定，不能调）

```
回收 → 去字 → 修音（无台词镜去呓语）→ 片头参考图残留检测 → 合并+烧字幕
     → 混配乐（非画内 BGM）→ 单集验收 → 多宫格伪影扫描 → 字幕-语音同步
```

- **去字必须在修音之前**：去字用原片覆盖成片，会把修音结果冲掉。
- **修音必须在合并之前**：合并后就是一条音轨，拆不回去。
- **配乐必须在验收之前**：混在验收之后，验收量的是没配乐的版本、交付的是配乐的版本，
  判据就失效了（红线）。配乐规范、混音参数、人声清晰度判据见 **references/bgm.md**。
- **duck 的触发源必须是「人声」不是「整轨」**：`sidechaincompress` 会被画内环境音反复触发，
  于是判据②「人声处压得够」与③「无人声处别误伤」永远互斥（实测第03集四档阈值全不行）。
  `mix-bgm.py` 默认走 **VAD 人声区间驱动**（`scripts/vad.py`），两条判据才解耦。
- 无台词镜（定场/反应/环境音）H3 会生成无语义呓语，用 `fix-nodialogue-episode.mjs` 压掉
  （合成房间声 / 整镜环境音 / 切静音，目标是 RMS 落到该集环境音底附近并确认「无语音」）。
- **无台词镜不给模型任何「要出声」的线索（红线）**：`Ambience` 里不写人声类声音
  （breathing / panting / sigh / hum / muttering / laughter / coughing / 电视人声），
  动作段不写 `mouth open` / `talks` / `keeps talking`。
  H3 在无 `<d>` 的镜上会把这些渲染成**无语义呓语**（实测 4 镜里 3 镜），
  后期压掉呓语后该镜只剩 −40～−60dBFS 的房间声，而画面上嘴还在动 →
  观众听到「嘴动没声音」。**原片里没有喘息，后期救不回来，只能两侧同时改**：
  提示词去掉发声线索 + 动作段把嘴闭上（`lips pressed shut` / `jaw clenched shut`）。
  判据：`scripts/nodlg-voice-scan.mjs <shots.json>`（扫描无台词镜的 `Ambience` 与动作段里的人声/张嘴线索；
  `--selftest` 内置 10 条已知坏样例 + 5 条好样例；机器声与风的拟声不算人声，不误报）。
  详见 **references/prompt-spec.md「无台词镜」** 与 **references/incidents.md 2.16**。
- **★★ 多角色同框时，refs 顺序必须等于动作段的叙述顺序（红线）**：H3 的多张角色参考是
  **按位置**绑定的 —— `<Picture N>` 绑到动作段里**第 N 个被描述的人**。参考绑定行不带人名
  （`<Picture 1> is the character reference; this person's face … follow <Picture 1>`），
  模型只能按出现顺序配对。顺序一旦错位，**两个人会被配成同一个身份** → 画面里两个一模一样的人。
  实测：ep04 **E04-09** `refs=[李芸,王一鸣]` 而动作段先写男孩 → **连渲两版都渲出两个一模一样的
  蓝白校服男孩**（妈妈没出现）；同集同场景的对照组 **E04-05** `refs=[王大力,李芸]`、动作段先写爸爸
  （顺序一致）→ 渲出两个完全正确的人 → 与镜头/道具/景别/唯一性约束**全都无关**。
  历史同类：ep01 **E01-07**（refs 男孩→奶奶→妈妈，动作段 奶奶→妈妈→男孩）→ 李芸被复制。
  处置：**改 `refs` 顺序**去对齐动作段叙述顺序（改动面最小，台词零改动），
  或反过来把动作段重排成按 `Cast` 顺序介绍人物；并把两人姿态拉开、写出身高差。
  **否定式唯一性约束（`no second boy` / `no duplicated face`）对这种缺陷无效** ——
  它约束的是「不要多一个人」，而模型是「把两个人配成了同一个身份」。
  渲前机械扫描：`scripts/prescan-bind-order.mjs <shots.json>`（Cast 顺序 vs 动作段角色词首次出现顺序；
  `--selftest` 内置 6 条样例）。`Cast` 行由 builder 按 refs 顺序生成，所以 Cast 顺序 == 参考顺序。
  详见 **references/prompt-spec.md「参考绑定顺序」** 与 **references/incidents.md 2.21**。
- **★★ 同一个人在 act 里只能被「定位」一次（红线）**：多人同框时，
  **每个角色的位置 + 姿态只写一遍，之后一律用代词**（`he` / `she` / `the man` / `the woman`）。
  同一角色被定位两次（`the boy ... on the left of the pair` + 后面又来一句
  `the boy leans forward ... to look at ...`）→ **H3 把它渲成两个人**：
  E04-09 v6 渲出一个站着的男孩 + 一个蹲在茶几前的男孩（妈妈只被描述一次，所以妈妈没被复制）。
  **否定式唯一性约束（`no second boy` / `no duplicated face`）对这类缺陷无效** ——
  约束的是「不要多一个人」，而模型的动作是「照着第二处描述又画了一个人」，
  **数量约束与生成动作不同源**。
  写法：第二动作用 `and he ...` 挂在同一句里；共享同一物体用 `the same banknotes` 指代。
  对照：E03-07 v4 每人只定位一次 → 全程三人不复制。
  详见 **references/prompt-spec.md「每个人只『定位』一次」** 与 **references/incidents.md 2.22**。
- **★★★ 集合指代（the pair / the two of them / both of them / them）不能用来给人物做定位（红线）**：
  `the pair` / `the couple` 是**空间参照物** —— 模型必须先凭空造出「这一对」才能满足方位关系，
  于是双人镜渲出**三个人**（E04-09 v8：多出来那位黑发无围裙的女人，
  正好对应动作段里那句**没提到围裙**的文本描述 → 模型按文本造一个实体、再照参考图造一个）。
  同类高危：`between the two of them` / `the two of them standing side by side` / `in front of them`。
  **安全用法**：集合词只出现在**元陈述约束句**里
  （`both of them are visible together in one frame and never leave it`）—— 那是在约束，不是在定位。
  **数量必须与 Cast 一致**：E05-06 两人镜的动作段里写着 `all four of them lunging after the machine`
  → 文本自相矛盾，模型会按错的数量渲人。
  写法：定位一律**具名互指**（`the boy` ↔ `the woman`），集合词只留给约束句。
  渲前机械扫描：`scripts/prescan-dangling-ref.mjs <shots.json>`
  （`[D]` 方位参照 / `[D2]` 集合词作动作主语 / `[D3]` 复数代词作参照 / `[N]` 数量矛盾；`--selftest` 自检 8 例）。
  详见 **references/prompt-spec.md「集合指代」** 与 **references/incidents.md 2.23**。
- **★★ 无台词镜的「集合级」闭口约束会在长轴推近中段失效（红线）**：
  E02-07 v7 动作段已经写了 `every mouth in this frame is closed, nobody is speaking and nobody is shouting`，
  仍在 **f112—f148（4.6—6.2s）张嘴**，f136/f144 露齿；而同一句约束在 v6（65mm 中景）全程闭口 ✅。
  差别是 **v7—v8 的推近过程里模型自行「表演」** —— 静态人物 + 直视前方 = 空白表演空间，
  集合级闭口句在长时间轴上会被稀释。
  处置三管齐下：① **景别拉远 + 深焦**（35mm 中广角深焦，同 E02-03 / E03-07 / E04-09）
  ② 加**静态锚点** `holding a completely still frozen pose like a statue for the whole shot`
  ③ 嘴部改成**个体级 + 明确时间域**：`his lips sealed together in a tight line that does not move at all
  from the first frame to the last frame` + `his lips never part`。
  ④ **★ 镜头必须钉死**（见下一条红线）—— 镜头的自发变化才是漂移的真正推手。
  **验收必须用脸部放大带**：整帧带缩到 0.16 判不了嘴型（`scripts/` 外置 `face-strip.py`，
  每 4—8 帧一格原分辨率）。详见 **references/prompt-spec.md「无台词镜的闭口约束」** 与
  **references/incidents.md 2.24**。
- **★★★ 镜头必须钉死，否则模型会自己改构图并把人演坏（红线）**：
  `Camera:` 行只写景别/焦段/景深**不够** —— H3 会自发**推近、变焦、改亮度**，
  构图一变，人物的表演就跟着变（嘴张开、头抬起、表情夸张）。
  实测（E02-07 v7→v8）：同样是「35mm + 静态雕像 + 个体级时间域唇线」，
  v7 张嘴在**中段** f112—f148、v8 张嘴挪到**末尾** f205—f239，且 f200 后画面明显变亮 ——
  两次漂移时段不同，共同点是**镜头没钉死**。
  处置：cam 行必须显式写死
  `the camera is completely locked off and never moves or zooms at any time, the framing stays identical in every single frame`。
  另一条同源红线：**禁卡通符号**（`no cartoon effect, no ray of light, no emphasis mark,
  no stress line and no graphic symbol`）—— 站起来的角色被渲染成「头顶黄色震惊放射线」
  （E02-04 v3 实测）。详见 **references/prompt-spec.md「镜头锁死」** 与 **references/incidents.md 2.26**。
- **★★★ H3 会给画面里的道具自造 UI 与伪文字；书本/书脊/封面这类表面，提示词里的 "no writing" 对它无效（红线）**：
  手机直播屏自造大数字+彩色圆按钮（E03-06：手机**不在 refs 里** → 凭空造了一台机）、
  教室公告栏乱码笔画（E02-07 v7）、
  **书脊/书封自造成排伪中文**（E04-01 书架满屏 `科秋学肝`/`数圆数`、E04-02 书封大字 `教中L数学`、
  E04-03 左侧书脊 —— **3/3 失败**，全都写了 `a plain clean surface with no writing ...`）。
  已确认**不是抄参考图**（教辅书卡纯红封面无字、S01 书架也干净）→ **模型自造的先验**。
  处置：道具不在 refs 里就别让它带界面（或背面朝镜头）；act 写全画面禁字句与
  `a plain clean surface with no writing, no numbers, no letters, no symbols and no drawings on it`
  —— 但对书只能当**加分项**。真解法按优先级：① **让承载文字的表面不进画**（构图才管得住）
  ② **后期定点抹除**（`_work/erase-region.py` 矩形 inpaint；书脊区域多数镜里**静止**
  （f0/f120/f239 三帧完全对齐）→ 固定矩形即可）③ 禁字句照写。判据「画面内大字/数字牌」
  会**误报**（深色手机背面被判成数字牌），告警必须**裁图放大目视定性**。
  详见 **references/prompt-spec.md「画面内文字」「承载文字的表面」** 与 **references/incidents.md 2.25 / 2.29**。
- **★★★ 承载文字的表面：要么不进画，要么小到读不出来（红线）**：绑对道具卡**只解决「模型凭空造」**，
  **不解决「模型补齐卡上没有的」** —— 现金卡清洗时填平的那块中文，钞票一占满画面近距离正面呈现就会被补成乱码拉丁字母（E02-09 v2）。
  禁字句对书无效（E04-03 v2 写了禁字句，封面仍渲出金色伪中文），**构图才是开关**：
  书正面朝镜头 → 封面折在下面只露内页与页边；**背景里**的书架也要出画。
  定性口径：放大后**读得出字形** = 缺陷；只有**灰糊笔画**（像失焦的书写）= 可接受。
  详见 **references/prompt-spec.md「承载文字的表面」** 与 **references/incidents.md 2.32**。
- **★★★ 无台词镜的主体不要朝向镜头：嘴型不可读才是确定性过关（红线）**：
  H3 的 Ref2VA 在**看得见的人脸**上总会生成说话类口型，负面约束压不住：E02-07 v7→v9 连上三套配方
  （定格雕像+颌锁+时间域闭口+镜头锁死+无第二人），v9 脸部放大带 60 格里**约 40 格仍在张嘴**；E02-04 v4 同型失败
  → 提示词层面已**无牌可出**，别再换措辞烧 GPU。处置：**让脸不朝向镜头，或小到不可读** ——
  背影（`seen entirely from behind ... his face turned completely away from the camera and never visible
  at any moment of this shot`）/ 24mm 远景（人小到嘴型不可辨）/ 换成手部道具特写；
  有旁听者的镜把旁听者也写成沉默不笑（旁边的人在笑会带出主人口型）。
  详见 **references/prompt-spec.md「无台词镜的主体朝向」** 与 **references/incidents.md 2.28**。
- **★★ 判据盲区：两档文字检测对「彩色竖排伪文字」结构性漏检（红线）**：
  ep04 验收报「全部通过」而 E04-01 满屏书脊伪中文 —— 两档 **0 命中**；
  **通用文字检测器实测不可行**（暖气片栅格/窗棂/树叶/远处楼房窗全是规则小亮块，误报源同样强）
  → **不要把通用文字检测当判据**，改为「承载文字表面的镜头清单 + 目视兜底」。
  详见 **references/verification.md「盲区矩阵」「判据静默失效」** 与 **references/incidents.md 2.30**。
- **多人同框的复制类缺陷，通用约束挡不住，必须在 act 段写具体约束（红线）**：  `Layout`（禁拼版/禁拓扑）和 `Cast`（肯定式人数）都写全了，H3 仍会
  ① 三人以上同框 + 相同表情 + 大特写把脸填满 → **复制出第 N+1 个人**；
  ② 画面里有白围裙 / 红围巾 / 绿格子衬衫这类高辨识度单品 → **边缘多出一个「无头围裙躯干」**。
  处置三条同时上：拆站位（左/中/右分开站，中间留空）+ 景别收紧（别用 close-up 怼脸）
  + `Focus` 锁道具不锁人脸 + act 内写「这件服装只有一件、穿在谁身上」和「画面两侧边缘是空墙」。
  渲前机械扫描：`scripts/prescan-duplicate.mjs <shots.json>`（多人同框镜里没钉唯一性 / Focus 锁人脸 /
  高辨识度单品没钉「只有一件」/ 三人相同表情，逐条给出可直接粘进 act 段的加固句；`--selftest` 自检）。
  详见 **references/prompt-spec.md「多人同框」** 与 **references/incidents.md 2.17 / 2.18**。
- **★★ 渲前参考图必须用单视图，不能用多视图角色卡（红线）**：角色卡是「正面 + 侧面 + 三张表情」
  的多视图设定表，同一个角色在参考图里出现 4—5 次 → **H3 照着参考图的数量把人放进画面**
  （E04-09 渲出两个一模一样的男孩、E01-07 李芸被复制、E01-05 漂浮头部、E03-07 渲出第四个人）。
  `Layout:` 行的 `no duplicated face` **挡不住**（那是否定式约束）。
  处置：从同一张卡里裁出**中间那个正面全身**视图当参考图（同一套美术，不是重新生成 → 身份不会漂）；
  提交脚本优先用单视图目录，并替换 ComfyUI `input\` 里已暂存的文件
  （`LoadImage` 在**执行时**读文件，所以已排队的任务会自动用上新图，不用重排队列）。
  详见 **references/assets.md「多视图角色卡还会导致人物被复制」** 与 **references/incidents.md 2.19**。
- **★★ 无台词镜不写情绪词（红线）**：`a proud beam on his face` / `a wide grin` /
  `with wide eyes … in shock` 这类**情绪词会带出「大张嘴」脸型**——比 `mouth open` 更隐蔽，
  只扫「张嘴动作」会全漏。实测 E02-04 的 `proud beam` → 爸爸起立后连续 6.4 秒嘴大张。
  `Focus:` 与 `Eyeline:` 行同样会带出笑脸（`the boy grins back`、`locked on the proud standing man`）。
  改法：**删掉情绪词，只留静态闭嘴状态**（`his jaw closed and his lips pressed together`）。
  判据已并入 `scripts/nodlg-voice-scan.mjs`（情绪词表 + 否定式说法不误报）。
  详见 **references/prompt-spec.md「无台词镜」** 与 **references/incidents.md 2.20**。
- **★★ 手势 / 比形状的镜头，提示词里别写道具名（红线）**：H3 先验里 `scissors` / `paper` 是**实物名词** ——
  石头剪刀布直接写道具名 → 模型给你一把真剪刀，还多出一段动作戏（E02-01 v1）。
  处置：写**指型**（`a V shape made of two spread fingers`）+ 显式声明 `there is no object in either hand`。
  详见 **references/prompt-spec.md「手势」** 与 **references/incidents.md 2.31**。
- **★★ `Camera:` 行不写死 = 随机跳机位（红线）**：不写 locked-off 时 H3 会换机位换景别
  （E02-01：f000 过肩中景 → f060 窗边空镜 → f120 侧面近景），**场景地理都变了**，观众以为换场。
  处置：`Camera:` 行补 `the camera is completely locked off and never moves or zooms at any time,
  the framing and the lighting stay identical in every single frame`。**逐镜都要写** —— 漂移是随机的。
  详见 **references/prompt-spec.md「镜头锁死」** 与 **references/incidents.md 2.26 / 2.31**。
- **字幕锚点不能取「VAD 的第一个突发」**：VAD 只看能量/谐波，撞击、关门、道具落地
  同样有谐波结构，会被判成「有人声」。锚到音效上 → 字幕早出现好几秒，
  等台词真念出来时屏幕上已经没有字（实测 ep03 E03-04 早 4 秒）。
  `scripts/vad.py --scores` 给出每个突发的 `medF0` / `stab`，
  字幕落点要按**台词内容**定位（滑窗 ASR 求命中并集），结果固化进项目侧锚点表供后期链离线读取。
  见 **references/incidents.md 2.9**。
- **判据也不能和字幕生成器用同一套 VAD**：这是同一条红线的下半截。
  字幕生成器锚在哪个突发，判据就拿同一套 VAD 去验「起点是否落在突发上」——
  锚到音效上时起点照样落在突发区间内 → 判据判 PASS。
  **构造器与判据共用同一个错误信号源 = 结构性假通过**
  （实测 ep01 8 条字幕 4 条错位，最严重一条早 9.2 秒，旧判据却报「起点 8/8 落在人声 ✓」）。
  权威判据见 `scripts/subtitle-anchor.mjs`（v2，三层证据，逐层降级）：
  ① **内容**——把字幕窗口里真正的语音突发切出来转写，跟台词做**拼音音节级** LCS ≥ 0.55
     （用拼音是因为 ASR 会把同音字听成别的字：实测「已录屏。」被听成「一路平安」，字符级相似度 0，
     正确的字幕会被误判成错位；`scripts/pinyin.py`，需 `pip install pypinyin`）；
  ② **定位**——不看当前字幕，从音频实测这句的落点（整镜 ASR 确认本句在镜内 → 逐突发 ASR →
     相邻命中合并），要求字幕起点落在落点起点 ±0.45s 且盖住整句，专抓「整体偏早偏晚」；
  ③ **开口落点**——ASR 判读不了时用（2 字喊声「儿砸！」「不——」会被听成英文或空），
     判 **WARN（弱证据，需人工确认）**，既不假装通过也不误判错位。
  改判据后先跑 `node scripts/subtitle-anchor.mjs --selftest`（内置 7 条已知缺陷样本，
  抓不出已知缺陷 = 判据作废）。锚点表的写盘有安全闸：一句一组窗口、按句单调不重叠、
  定位不到就不写、人工锚点（`method` 含 `manual`）不覆盖。见 **references/incidents.md 2.10 / 2.13 / 2.14**。
- 合并**是否加 gamma 按场景实测亮度决定**：小满的暗调剧场（均值 ~30）用 `eq=gamma=1.8`；
  我们家超吵的明亮卡通场景（均值 111—171）**不加**，套上去必过曝。判断要看数值，不能凭目视。

### 7. 验收：数值判据 + 目视复核，双轨

数值判据：单集验收 10 项、画面内模型文字扫描、白底/多宫格扫描（含扫**合集字幕版**）、字幕-语音同步、亮度测量。

目视复核（不可省）：用 `scripts/shot-grid.py` 把一集所有分镜拼成一张总表，打开看五件事——
人数是否等于该镜 `Cast:` 行、有没有「只有头没有身体」的漂浮头部、有没有人被复制成两个、
有没有多宫格拼版、有没有画面内文字；**再查两件数值判据抓不到的**：一镜内取景有没有跳机位、
手势有没有被渲成实物道具（清单见 **references/verification.md「目视复核」**）。
**前五件全是数值判据的盲区**；检不出已知缺陷 = 判据作废，不能拿无效判据充当验证。

**还要查第六件：同一角色跨镜是不是同一个人。**
上面五件事全是**单镜视角**——E01-04 的父亲在那一镜里「像个人」，但和角色卡完全不是一个人
（渲成高瘦黑发绿衫白围裙，卡里是圆脸寸头绿白格子衫矮壮），五件事全绿也照样穿帮。
用 `scripts/identity-grid.py` 按角色聚合成「一行一个角色 = 角色卡 + 该角色出现的各镜帧」，
从左往右扫一眼：脸型/发型是否同一人、服装是否还是同一套、身高比例是否稳定。
L1 资产内部 / L2 资产↔单镜 / L3 跨镜的完整三层复核见 **references/consistency.md**。

**还要查第七件：无台词镜的嘴型。**
前六件事全是「画面本身对不对」，这一件查的是「画面和声音对不对得上」：
**无台词镜出现明显张嘴/说话口型 = 缺陷**（该镜音频已被后期压成房间声 → 观众听到嘴动没声音）。
反向也要查：有台词镜出现「嘴在动但那一段音频是静音」同样是缺陷。
这类缺陷**数值判据全部抓不到**（波形正常、验收全绿），只能逐帧目视。
排查办法：对无台词镜抽 3—4 帧看嘴型，或用 `scripts/soft-vad.py --scores` 看该镜音频是否只剩环境音底。
**同一类缺陷要全量扫**，不要只修用户报的那一镜（同一个提示词模板会被复制到全集）。

**每条判据都要做阳性对照，确认它真的会报警。** 「跑完没报错」不等于「验过了」——
判据依赖缺失时会静默返回空结果，验收照样显示 ✓，那是假通过。
做法：用 ffmpeg `drawtext` 在字幕带合成一行白字再探测，期望 `hits=240/240、gate=true`；
真实镜必须是 `hits=0`。两条同时成立才算这条判据可用。
（我们家超吵踩过：`lib/text-detect.mjs` 依赖的 `probe_text.py` 移植时漏了，
画字检测恒为 0，验收「画面内模型文字：无」是假的。）
判据脚本遇到探测失败要**显式报错**（返回 `error` 字段、验收判 ✗「判据失效」），
不要用空结果伪装成通过。

**亮度要母版与字幕版对照。** 字幕版的过曝率里混着烧录字幕的白色像素：
实测第01集字幕版过曝 0.1665%、母版 0.0518%，差值 0.115% 全是字幕，不是场景过曝。
只测字幕版会把「场景过曝」误判成「加 gamma」。
另外测亮度/白底的工具必须真能读 mp4——用 `cv2.imdecode` 读 mp4 会返回空，
输出看着像跑过了，实际一个数都没测；视频要走 ffmpeg rawvideo 抽帧。

### 8. 交付

交付件是**带字幕的合集**（`成片\合集\第NN集_<标题>_字幕版.mp4`），加分镜目录和 `.srt`。
旧版交付件改 `旧_` 前缀移入 `成片\合集\旧版_归档\`（文件保留，不删）。**重渲后必须先重跑 `collect-all.mjs` 回收再跑后期链** —— 回收才是「把最新出片搬进成片目录」的那一步，漏了它交付的是上一版，且所有验收判据都会通过（见 references/incidents.md 5.5）。

### 9. 长周期无人值守

渲染十几个小时时，用定时任务推进（每 2 小时跑一次：健康检查 → 重算缺镜 → 必要时补交 →
对渲齐的集跑后期链 → 四项复核 → 目视复核 → 异常镜 `--front` 重渲 → 简短汇报），
并在提示词里写清**DEVICE_LOST 恢复路径**与**结束条件（9/9 交付后任务自删）**。
详见 references/pipeline.md「无人值守值守任务」。

## 五条不能违反的顺序约束

1. **后期链顺序**：回收 → 去字 → 修音 → 残留检测 → 合并烧字幕 → **混配乐** → 验收 → 扫描 → 字幕同步。
2. **判据要打在观众真正看到的那一份文件上**：成片分镜是合并前的，合集字幕版是合并后的，阈值必须跟着最终产物走。**配乐同理——必须混在验收之前。**
3. **台词零改动**：`<d>[Chinese]` 里必须是原文，中文只能出现在 `<d>` 内。改提示词、加 `Layout:` / `Cast:` 行都不动 `<d>`，全库 `<d>` 总数应保持不变（用 grep 核对）。
4. **语速/音色只能靠重渲修正**：后期变速会让字幕起点整体漂移。
   声线写错、语速写错、同镜双说话人 → 都是**渲染前**的问题。
5. **半途改镜头风格 = 同集割裂**：运镜/光线/声线这三类可选行一旦启用，
   要么整集开、要么整集不开。只改几镜，观众能听出、看得出前后不是一条片子。

## Output contract

- `成片\合集\第NN集_<标题>_字幕版.mp4`：交付件，带烧录字幕，1 视频轨 + 1 音轨，**含非画内配乐**；`成片\第NN集\*.mp4` 为分镜成片（去字 + 修音后）；`成片\字幕\第NN集.srt` / `.ass` 为字幕源。
- `配乐\bgm-*.mp3` + `配乐\bgm-manifest.json`：配乐源文件与清单（含生成时的 `node_id`，可回捞）。
- `voice-profile.json`：角色声线档案（音色/音高 + 逐镜 tone/pace），项目级跨集共用。
- `H3分镜\第NNN集_分镜提示词.md`：人读版分镜。`渲染排错记录.md`：每条事故「现象 → 原因 → 处置」，带日期，新踩坑必须追加。
- 回复用户时用 `<deliver-assets>` 交付 mp4 本地路径（`type="video"`），不要只报文件名。

## Failure handling

| 现象 | 原因 | 处置 |
|---|---|---|
| 队列被清空、pending=0 但仍有缺镜 | XPU `DEVICE_LOST` / OOM（本地已发生 3 次） | `missing-shots.mjs` 重算 → `submit-video.mjs --only-file=missing-shots.txt --seed=<新种子>` 重交；种子必须换新 |
| 合集出现多宫格拼版 | H3 复刻了角色卡版式 | 该镜加 `Layout:` 行 → 换 seed 重渲 → 跑 `panel-scan-ep.py`（含扫合集字幕版）确认 |
| 只有头没有身体 / 人物被复制 | H3 多角色同框时拓扑出错 | 加 `Cast:` 人数行 + `act` 段逐个点名 → 换 seed 重渲 |
| 画面内模型文字 | H3 在画面上写字 | 去字（`deburn-episode.mjs`）；误伤衬衫领口/纽扣时收紧判据（笔画形态而非居中容差），不要误抹 |
| 成片偏暗（均值 <80） | 场景参考图本身暗 | 合并加 `eq=gamma=1.8`（按实测标定）；或改场景图后重渲 |
| 成片过曝 | 套了不属于该风格的 gamma | 去掉 gamma；重新实测均值/过曝率 |
| 验收「画面内文字」误报 | 判据把服装细节当字 | 收紧判据并补误报样例；误报会连带把成片 inpaint 成糊斑 |
| 字幕与语音对不上 | 字幕按剪辑前时长生成 | 剪片头后重算（`build-subs.mjs`）；跑 `verify-subsync.mjs` 核对每条起点落在人声内 |
| 同一个人在一镜里出现两条嗓子 | 同镜内同角色被分到两个 `(S#)` | builder 改成「同角色复用镜内第一个 ID」→ 只改这几镜 → 换 seed 重渲（见 references/voice-tone.md §9.3） |
| 配乐判据②与③永远互斥 | duck 用了整轨侧链，环境音把 BGM 一直压着 | 改用 VAD 人声区间驱动（`--duck-mode vad`，现已默认）；判据测量窗口同步改到人声区间（见 references/incidents.md 2.6） |
| 语速不对 / 太赶 | 提示词没写 pace，或台词塞太满 | `voice-rate.py` 看实测字/秒；提示词补 tone/pace，**只能重渲**（后期变速会毁字幕同步） |

## Examples

**Example 1 — 从零做一部 9 集短剧**
输入："把这个家庭情景喜剧剧本做成 9 集、每集 90 秒的短剧，用本地 H3 生成。"
做法：复制 `_work` 改写路径与时长口径 → 出资产并逐张复核 → 写 9 集 `episodes/epNN-data.mjs` 并跑 builder 到全绿
→ 先渲 E01-01 样片并逐帧看 → 提交 80 镜 → 每渲齐一集跑 `run-post.mjs` + 双判据验收 → 交付。

**Example 2 — 已交付的片子被用户指出有问题**
输入："第39s到40s之间有多宫格。"
做法：定位到合集帧号 → 换算成镜号（帧号 ÷ 240 + 1）→ 抽该镜全镜帧确认成因（版式复刻 / 人数复制）
→ 该镜加 `Layout:` / `Cast:` 行 → 换 seed `--front` 重渲 → 重跑该集后期链 → 旧交付件移入归档 → 重新交付，
并把这条事故追加进 `渲染排错记录.md`、把新判据补进扫描脚本。

## Windows (win32) platform notes

Shell / 编码 / 路径 / Python 依赖 / ComfyUI API 的坑清单见 **references/windows-notes.md**。
