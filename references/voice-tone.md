# 对白语音 · 语调 · 语速：按场景选，按角色锁

运镜和光线是**这一镜怎么拍**，语音是**这个人怎么说话**。
两者都是提示词层的事，都**改不了**——一条片子渲完，语速就钉死了，后期变速会连带毁掉字幕同步
（字幕起点是按真实人声算的，拉快 10% 字幕就整体漂移）。

所以语音必须**在渲染前写对**，而且写的时候要同时满足两个互相拉扯的要求：

- **按场景选**：同一句台词，在深夜偷吃时是压着嗓子的，在饭桌上吵架时是尖的。
- **按角色锁**：王大力在 9 集 81 镜里必须是**同一条嗓子**，不能第 3 集低沉第 5 集变成少年音。

本文件给出的就是解决这两件事的方法：**音色与音高锁在角色档案上（不可变），语调与语速按场景逐镜选（可变）**。

---

## 1. 官方依据（可直接引用）

MiniMax H3 官方提示词指南 `references/base-en.txt` **§4.4 Speakers, Dialogue, and Singing** 原文：

> When a speaker first appears, provide enough information from the visual and audio context to establish
> a stable identity, such as character type, age, gender, whether the person is on-screen, **pitch, timbre,
> speaking rate, or accent**. Place the speaker's identifying phrase, ID, action, and **delivery** outside `<d>`.
> Inside `<d>`, include only the language tag and the actual user-provided spoken content.

即：官方把**音高、音色、语速、口音**列为「建立稳定说话人身份」的标准要素，
且**识别短语 + 说话人 ID + 动作 + 表达方式全部写在 `<d>` 外面**。

官方示例里的声线写法（逐字摘自 base-en.txt）：

```
the middle-aged baker with a calm, slightly raspy voice (S1) ...
the young woman with a quiet, breathy voice (S1) says: <d>[English] I get off at the next station.</d>
the young man ... says in a casual young male voice with a playful tone and an easy conversational pace ...
```

Full-reference 模式（`references/ref-en.txt`）补了一条更硬的规则：

- **§5.4**：`Assign (Sx) once according to the order of actual vocal events in the target video.
  Reuse the corresponding ID at every actual vocal event` —— **同一说话人跨镜复用同一个 ID**。
- **§2.4**：`<Audio 1> is the voice-timbre reference for <Subject 1> (S1).` —— 音色可以用参考音频锚定。
- **§4.2**：音色参考用 `reference` 关系标记（只借音色，不复制原信号）。

**本机节点真值**（`scripts/h3-node-check.mjs` 实测）：`MiniMaxH3AudioConditioningT8`
有可选输入 `ref_audios.ref_audio_0..3`（类型 `AUDIO`，最多 4 路），
另有 `drive_audio` / `final_audio` / `ref_video_audios`。
→ **音色参考音频在本机是接得上的**，见第 6 节（但本管线尚未启用，见第 10 节验证状态）。

---

## 2. 五个可控维度

| 维度 | 官方措辞 | 本管线写法示例 | 说明 |
|---|---|---|---|
| **音色 timbre** | timbre | `a low, slightly husky adult male voice` | **必须是可听辨的生理特征**：沙哑 / 气声 / 清亮 / 喑哑 / 鼻音 / 尖细 |
| **音高 pitch** | pitch | `a low-pitched voice` / `a bright, high-pitched child voice` | 写**相对档位**（low / mid / high），不写 Hz |
| **语速 rate** | speaking rate | `at a slow, measured pace` / `at a quick, clipped pace` | 官方原文就是 "speaking rate" |
| **口音 accent** | accent | `with a soft northern Mandarin accent` | 中文剧**建议不用**，模型会串味（见规则 6） |
| **表达姿态 delivery** | delivery / tone / cadence | `in a guilty, hushed tone` / `with an amused cadence` | 情绪写在这里，**不要**混进音色 |

### 音色 ≠ 情绪（最常犯的错）

- ✅ 音色：`a breathy young female voice`（生理特征）
- ✅ 情绪：`in a guarded, restrained tone`（表达姿态）
- ❌ 混写：`a sad voice` —— 这是情绪，不是音色；换个场景就没法复用，声线必然漂。

**规则**：音色写进角色档案，**一辈子不改**；情绪写进逐镜的 tone，**随场景变**。

---

## 3. 写法规范

### 3.1 基本骨架

```
<英文交付短语>, (S1) <说话人> <声线短语> <动词>: <d>[Chinese] 台词</d>
```

官方要求「识别短语、ID、动作、delivery 都在 `<d>` 外」，所以声线短语**紧跟在说话人名字后面**：

```
... tiptoeing flat against the wall, (S1) the father in the green checkered shirt
with a low, slightly husky adult male voice whispers: <d>[Chinese] 减肥第七天，就吃一根面……</d>
```

### 3.2 首次出场写全，后续复用

官方是「when a speaker **first appears**」给全声线。本管线的做法**更进一步：每镜都带完整声线短语**。

理由：H3 是逐镜生成的，**镜头之间没有记忆**——第 9 镜的模型不知道第 1 镜那人是什么嗓子。
每镜重复同一段固定文本，声线跨镜就不可能漂（漂移只可能来自人为改了档案）。

### 3.3 说话人 ID：跨镜不固定 ≠ 缺陷，同镜双 ID 才是

官方 §5.4 要求 `(Sx)` 按目标视频里**实际发声顺序**全局分配、跨镜复用。

**《我们家超吵》81 镜全量实测（2026-12-05）**：55 个有台词的镜、68 条台词，只用了 `S1/S2/S3`。
同一角色跨镜拿到过不同 ID（王大力 21 镜用过 S1/S2/S3，王秀兰 13 镜用过 S1/S2/S3……）。

**但这不是缺陷。** 官方 §5.4 说的是**一次生成多镜**（T2VA 一条提示词含 [Shot 1]…[Shot N]）的场景——
那时 ID 必须在同一次生成内部保持一致。本管线是**逐镜独立生成**（一镜一次 H3 调用），
跨镜的 `(S1)` 对模型没有任何意义，模型根本看不到别的镜。

**真正的缺陷是「同一镜内同一个人拿到两个 ID」**——那是一次生成内部的事，模型看得见：

| 镜号 | 角色 | 现象 |
|---|---|---|
| E01-09 | 王秀兰 | `(S1)` + `(S2)`，两句都是奶奶 |
| E02-05 | 王老师 | `(S1)` + `(S2)`，两句都是王老师 |
| E02-08 | 王大力 | `(S1)` + `(S2)`，两句都是父亲 |
| E03-08 | 王秀兰 | `(S1)` + `(S2)` |
| E06-08 | 王一鸣 | `(S1)` + `(S2)` |
| E09-09 | 李芸 | `(S1)` + `(S2)` |

后果：一次生成里出现**两个说话人**，模型可能给同一个人**两条嗓子**
（第二句变成另一个音色，或变成画外音）。这是渲染完才发现、也修不了的——**必须重渲那一镜**。

### 3.4 两层修法与成本

| 修法 | 改动面 | 重渲成本 | 收益 |
|---|---|---|---|
| **Tier 1：同镜内同角色复用第一个 ID** | 只改 6 镜 | **6 镜 ≈ 70 分钟** | 消除「两条嗓子」风险 |
| Tier 2：全局固定角色 ID（官方字面要求） | 改 68 条台词 → 81 镜全变 | 81 镜 ≈ 14 小时 | **本管线收益为零**（逐镜独立生成，跨镜 ID 对模型无影响） |

**本管线只做 Tier 1。** Tier 2 是给「单次多镜生成」的项目准备的。

### 3.5 其它官方条目

| 情形 | 官方写法 |
|---|---|
| 群声（两人同时喊） | `(S1,S2) shout together: <d>[Chinese] ...</d>` |
| 画外音 | 固定短语 `says in an off-screen voiceover`，且紧跟一句 `while his lips remain completely closed` |
| 台词跨镜续说 | 两段都用 `<scenetrans>`，并写明 `continues seamlessly across the cut` |
| 视频末尾被截断 | 用 `<cutoff>` |

---

## 4. 场景 → 语调 / 语速 选型决策表

### 4.1 两层分离（先想清楚改哪个）

| 层 | 内容 | 谁定 | 可否逐镜改 |
|---|---|---|---|
| **角色层** | 音色 timbre、音高 pitch、（口音 accent） | 角色声线档案 | **不可**，改了就是串声线 |
| **场景层** | 语调 tone、语速 pace、强度/音量、动词（whispers/shouts） | 逐镜按场景选 | 可，按场景 |

### 4.2 场景选型表

| 场景 | 语调 tone | 语速 pace | 强度 |
|---|---|---|---|
| 清晨厨房、日常家务 | relaxed, matter-of-fact | unhurried, conversational | normal |
| 深夜偷吃、怕吵醒家人 | guilty, hushed | slow, careful | low |
| 饭桌上吵架 | sharp, heated | fast, clipped | rising |
| 哄孩子睡觉 | tender, soothing | slow, gentle | soft |
| 课堂、家长会发言 | formal, measured | measured, deliberate | projecting |
| 打电话、发语音 | restrained, guarded | slightly slow, careful | flat, distant |
| 旁白 / 内心独白 | inward, reflective | steady, even | low, close |
| 报喜、得意 | playful, triumphant | brisk, bouncing | bright |
| 恐惧、紧张 | anxious, breathless | fast, uneven | rising |
| 悲伤、哭腔 | broken, choked | uneven, with pauses | wavering |
| 道歉、认错 | subdued, sincere | slow, halting | low |
| 训斥、碎碎念 | stern, clipped | fast, emphatic | sharp |
| 老人说话 | warm, unhurried | slow, deliberate | soft |
| 儿童说话 | eager, bright | quick, short | high |
| 群体场面（家长会人群） | overlapping, mixed | overlapping | mixed |
| 念稿、播报 | neutral, precise | steady, uniform | flat |

**选型的顺序**（不要跳步）：
1. 先定**这个人在这个场景在干什么**（偷吃 / 吵架 / 哄睡）→ 查表取 tone + pace；
2. 再按**情绪强度**微调（见 4.3）；
3. 最后选**动词**（`whispers` / `says` / `shouts` / `mutters` / `snaps` / `drawls`）
   —— 动词要跟 tone 一致，**不要「whispers angrily」这种自相矛盾的组合**。

### 4.3 情绪强度 → 语速 / 音高偏移

| 强度 | 语速 | 音高 | 音量 | 停顿 |
|---|---|---|---|---|
| 1（极克制） | 明显放慢 | 略降 | 低 | 多 |
| 2 | 偏慢 | 略降 | 偏低 | 偏多 |
| 3（常态） | 中等 | 不变 | 正常 | 正常 |
| 4 | 偏快 | 略升 | 偏高 | 偏少 |
| 5（爆发） | 快而碎 | 明显升高 | 高 | 几乎没有 |

**同一镜里不要跨两档以上**：从「平静」直接跳到「爆发」要用转折词连起来
（`starts calm and then snaps into a raised, fast pace`），不要并列两个互斥的形容词。

### 4.4 语速档位 ↔ 字/秒

两个数不是一回事，别混：

| 数 | 含义 | 实测 |
|---|---|---|
| **容量上限 7—8 字/秒** | 一镜 10 秒能塞下多少字（留呼吸后单镜 ≤50 字、单句 ≤35 字） | 见 `references/prompt-spec.md` |
| **实际语速 2—8 字/秒** | 成片里真实说出来多快（含停顿、气口、轻声） | 第 01 集实测：耳语台词 **1.8—2.1 字/秒** |

**实际速率分档**（用 `scripts/voice-rate.py` 实测得到，第 01 集）：

| 档 | 实际字/秒 | 典型场景 |
|---|---|---|
| 慢 slow | 1.5—3.0 | 耳语、深夜、道歉、哭腔 |
| 中 medium | 3.0—5.5 | 日常对话、课堂 |
| 快 fast | 5.5—8.0 | 吵架、抢话、播报 |

**判据用法**：目标档位（场景选型表给出） vs 实测档位（`voice-rate.py` 给出）。
实测远快于目标 = 这一镜的台词塞太满，H3 只能赶着念 → 情绪全丢；
实测远慢于目标 = 可能是台词太短或 H3 没把话说满（也可能正常，别误判）。

### 4.5 落到提示词的一句话模板

```
<交付动作>, (S1) <说话人> <声线短语>, <tone>, at a <pace> pace <动词>: <d>[Chinese] 台词</d>
```

实例（我们家超吵 E01-01，深夜偷吃 → 慢 + 心虚）：

```
tiptoeing flat against the wall with one hand pressed to his chest,
(S1) the father in the green checkered shirt with a low, slightly husky adult male voice,
in a guilty, hushed tone, at a slow, careful pace whispers:
<d>[Chinese] 减肥第七天，就吃一根面……</d>
```

---

## 5. 角色声线档案（voice profile）

### 5.1 Schema

一个项目一份 `voice-profile.json`，**角色是键**：

```json
{
  "王大力": {
    "phrase": "with a low, slightly husky adult male voice",
    "timbre": ["husky", "adult male"],
    "pitch": "low",
    "accent": null,
    "notes": "42 岁；夜里偷吃时压嗓，吵架时抬高"
  },
  "李芸": {
    "phrase": "with a soft mid-pitched adult female voice",
    "timbre": ["soft", "adult female"],
    "pitch": "mid",
    "accent": null,
    "notes": "疲惫感，语速常年偏慢"
  }
}
```

| 字段 | 作用 | 可否逐镜改 |
|---|---|---|
| `phrase` | 直接进提示词的声线短语 | **不可** |
| `timbre` | 音色标签，判据靠它做跨镜漂移检测 | **不可** |
| `pitch` | 音高档位，判据靠它做跨镜漂移检测 | **不可** |
| `accent` | 口音，中文剧一般留空 | **不可** |
| `notes` | 给人看的备注，不进提示词 | — |

### 5.2 跨镜 / 跨集一致性规则

1. 档案写在项目级，**9 集共用一份**——集与集之间换嗓子是最出戏的破绽。
2. 判据检测的是 `timbre` / `pitch` 两个字段在**同一角色的所有出镜之间是否一致**。
3. `tone` / `pace` 逐镜变是**设计意图**，不是漂移，判据不得报警。

### 5.3 实战样例：《我们家超吵》五角色

| 角色 | 声线短语 | 音色 | 音高 | 贯穿全剧的说话习惯 |
|---|---|---|---|---|
| 王大力（父，42） | `with a low, slightly husky adult male voice` | husky | low | 日常大大咧咧带笑腔；偷吃压嗓；吵架抬高 |
| 李芸（母） | `with a soft mid-pitched adult female voice` | soft | mid | 语速常年偏慢，带疲惫感；生气时反而更轻 |
| 王一鸣（小学生） | `with a bright, high-pitched child voice` | bright | high | 语速偏快、句子短；被训时缩着 |
| 王秀兰（奶奶） | `with a slightly hoarse low-pitched elderly female voice` | hoarse | low | 慢、稳、字正；生气时音量不升反沉 |
| 王老师（女教师） | `with a clear, even mid-pitched adult female voice` | clear | mid | 正式、匀速；讲评时略微加快 |

> 这份档案是**能力样例**，不是对已渲染的 81 镜的修改。
> 已渲染的镜头不带声线描述（见第 9 节成本提示）。

---

## 6. 音色参考音频（`ref_audios`）

官方 §2.4 给了「用一段音频锚定音色」的机制，本机节点也确实有槽位：

```
ref_audios.ref_audio_0 .. ref_audio_3   （AUDIO，最多 4 路）
```

语义写法（官方原文）：

```
<Audio 1> is the voice-timbre reference for <Subject 1> (S1).
```

`retention_analysis` 里用 `reference` 标记：

```
<Audio 1>: reference - the target speaker follows <Audio 1>'s voice timbre and measured delivery without copying the original signal.
```

**什么时候值得用**：长剧集、同一角色跨集出场多、纯提示词描述压不住音色漂移时。

**代价与风险**：
- 参考音频会连带把**原音频的节奏、情绪**带过去 → 必须挑**中性、平读**的样本；
- 每个角色占一个槽位（4 路）→ 5 个角色装不下，要分组轮换，会让不同集用不同参考，反而更乱；
- 本管线**尚未启用**（见第 10 节验证状态）。

**先做提示词，后考虑参考音频**：提示词成本是零重渲，参考音频成本是「挑样本 + 试渲 + 可能整批重渲」。

---

## 7. 六条硬规则

1. **音色 ≠ 情绪**。音色写生理特征（breathy / raspy / hoarse / clear / bright），
   情绪写 tone / cadence / delivery。混写会导致声线无法跨镜复用。
2. **音色与音高锁死在角色档案**，逐镜只许改 tone / pace / 动词。改了音色就是串声线。
3. **一镜一情绪档**，强度跨度不超过两档；跨度大要写转折词，不要并列互斥形容词。
4. **同镜内同一角色只能有一个 (S#)**。一次生成里出现两个说话人，模型可能给同一个人两条嗓子。
   （跨镜 ID 是否稳定，取决于是不是单次多镜生成——见 §3.3。）
5. **群声用复合 ID** `(S1,S2)`，同一段话不能配两个 `(S1)`。
6. **台词零改动**：声线描述全部在 `<d>` 外，中文只能出现在 `<d>` 内。
   语速写错**只能重渲**（后期变速会毁掉字幕同步）——这是所有规则的根。

---

## 8. 判据

| 判据 | 工具 | 查什么 | 合格线 | 等级 |
|---|---|---|---|---|
| 声线档案覆盖 | `scripts/voice-check.mjs` | 每个说话角色在档案里都有条目 | 0 遗漏 | WARN |
| **音色 / 音高跨镜漂移** | `scripts/voice-check.mjs` | 实际声线短语是否仍以档案里的固定短语开头 | 0 漂移 | **FAIL** |
| **同镜内同角色双 (S#)** | `scripts/voice-check.mjs` | 一次生成里是否出现两个说话人 | 0 处 | **FAIL** |
| 语调 / 语速 / 动词矛盾 | `scripts/voice-check.mjs` | 同一条台词里 tone 与 pace、动词是否打架 | 0 矛盾 | **FAIL** |
| 逐镜写法与档案不符 | `scripts/voice-check.mjs` | 档案标了 tone/pace，提示词里有没有 | 0 不符 | WARN |
| 说话人 ID 跨镜漂移 | `scripts/voice-check.mjs` | 同一角色跨镜是否恒定同一个 `(Sx)` | 0 漂移 | WARN（`--strict-ids` 转 FAIL） |
| **实际语速** | `scripts/voice-rate.py` | 从**字幕时间轴**实测每镜字/秒，对目标档位 | 落在目标档 ±1 档 | FAIL / WARN |
| 台词红线 | `scripts/voice-check.mjs` | `<d>` 外有中文、`<d>` 内没中文 | 0 处 | **FAIL** |
| **音色本身像不像** | **无自动判据** | 耳朵听 | 只能目视/听 | 盲区 |

### 8.1 实测结果

**《我们家超吵》81 镜（2026-12-05）**：

```
--- FAIL 6 ---
  SAME_SHOT_DUP_ID @E01-09 王秀兰   （S1/S2）
  SAME_SHOT_DUP_ID @E02-05 王老师   （S1/S2）
  SAME_SHOT_DUP_ID @E02-08 王大力   （S1/S2）
  SAME_SHOT_DUP_ID @E03-08 王秀兰   （S1/S2）
  SAME_SHOT_DUP_ID @E06-08 王一鸣   （S1/S2）
  SAME_SHOT_DUP_ID @E09-09 李芸     （S1/S2）
--- WARN 90 ---  NO_VOICE × 68   TONE_MISMATCH × 8   PACE_MISMATCH × 8   SPEAKER_ID_DRIFT × 6
```

零误报：68 条台词全部报「这一镜没写声线短语」——因为现有 81 镜**本就没启用声线**，
这正是判据该有的行为（新功能不是缺陷）。

**第 01 集实际语速实测**（`voice-rate.py`，7 个有台词的镜）：

```
镜号        台词条  字数  人声(s)  占用   字/秒   实际档
E01-01         1     10    6.20    62%    1.61    slow
E01-02         1      7    4.50    45%    1.56    slow
E01-04         1      3    2.20    22%    1.36    slow
E01-05         1     11    6.19    62%    1.78    slow
E01-06         1      3    2.20    22%    1.36    slow
E01-07         1     13    6.07    61%    2.14    slow
E01-09         2     14    9.20    92%    1.52    slow
语速区间 1.36—2.14 字/秒
```

**E01-09 占用 92%**（两句话塞满 9.2 秒）——贴着「台词塞太满」的红线（>92% 判 FAIL）。
这镜正好是双 ID 镜，两处问题叠在一起。

### 8.2 盲区（必须写下来）

- **音色是否真的一致，机器判不了**。判据只能证明「描述没漂」，证明不了「听起来是同一个人」。
  这一项只能靠**人耳**（把同一角色两镜的音轨并排放着听）。
- **语速实测依赖字幕时间轴**。字幕是按真实人声对齐生成的（`build-subs.mjs`），
  所以字幕时间轴算出的字/秒就是真实语速；但如果字幕是估的，这个判据就失效。

### 8.3 阳性对照

**每条判据都要做阳性对照**（`voice-check.mjs --selftest` 自带）：

```bash
node scripts/voice-check.mjs --selftest
```

它构造四类坏样例（音色被换成少年高音 / 跨镜 ID 漂移 / 一句里语速自相矛盾 /
同镜双 ID），要求**必须全部被抓到**，同时要求正常样例**零 FAIL**、
两词动词（`calls out`）**不得误报成声线漂移**。不满足 → 判据作废。

> 实测踩过的坑：入口判断写成 `import.meta.url === 'file:///' + argv[1]` 时，
> **中文路径下 `import.meta.url` 是百分号编码的**，比不出来 → `main()` 根本不跑 →
> 脚本静默 `exit 0` = **假通过**。必须用 `pathToFileURL(process.argv[1]).href`。
> 这就是「判据静默失效 = 假通过」那条铁律的又一个实例。

---

## 9. 工程接入

### 9.1 提示词注入（向后兼容，已实测）

`scripts/voice-prompt.mjs` 是纯函数模块，无副作用：

```js
import { buildVoicePhrase, injectVoice } from './voice-prompt.mjs';

// 档案里没有这个角色 → 返回 null → 提示词一字不动
const phrase = buildVoicePhrase(profile.chars['王大力'], shotVoice?.['王大力']);
// → "with a low, slightly husky adult male voice, in a guilty, hushed tone, at a slow, careful pace"

// 逐镜注入：在 "(S1) <说话人名>" 后面插声线短语
const newPrompt = injectVoice(prompt, { profile, shotVoice, dlg });
```

**向后兼容已实测**：档案为空 / 角色不在档案里时，81 镜提示词**逐字不变（0 改动）**；
启用档案后**正好改动 55 个有台词的镜**，其余 26 个无台词镜不受影响。

实际注入效果（E01-01，深夜偷吃 → 慢 + 心虚）：

```
BEFORE  (S1) the father in the green checkered shirt whispers:
AFTER   (S1) the father in the green checkered shirt with a low, slightly husky adult male voice,
        in a guilty, hushed tone, at a slow, careful pace whispers:
```

与官方 §4.4 的范例（`a casual young male voice with a playful tone and an easy conversational pace`）同构。

### 9.1.1 三种注入档位（2026-12-05 新增）

| 档位 | 写法 | 用在哪 |
|---|---|---|
| 全声线 | `profile` 里有 `phrase` → 音色 + 语气 + 语速全写 | 新项目，角色档案从头建 |
| **只写语气/语速** | `injectVoice(..., { toneOnly: true })` → 只写 `in a X tone, at a Y pace` | **给已经渲好的角色补表演** |
| 只写音色 | `profile` 有 `phrase`、`shotVoice` 为空 | 只锁声线、不动表演 |

**为什么需要「只写语气/语速」这一档**：音色由**角色参考图**锁住（`ref_audios` / 参考图人声），
已经在跨镜之间稳定了。这时候如果为了改某一镜的语气，把音色描述也一起写进提示词，
模型会**换嗓子** —— 观众听到的是另一个音色，比语气不对更糟。
实测做法：只写 `tone` / `pace`，音色一个字不动，跨镜角色不漂。

**同镜逐句不同语气**：`shotVoice[角色]` 写成数组即可，一句一个：

```js
injectVoice(prompt, {
  profile,
  shotVoice: {
    王大力: [
      { tone: 'hesitant, questioning', pace: 'slow' },   // 「那篇作文……」
      { tone: 'curious, probing',     pace: 'medium' }, // 「你妈给了多少稿费？」
    ],
  },
  dlg: [['王大力', 'L1'], ['王大力', 'L2']],
  toneOnly: true,
});
```

数组长度不足时，最后一档向后沿用。

**判据要跟着能力走**：`scripts/voice-check.mjs` 原来把「提示词里的声线短语 ≠ 档案里的音色短语」
一律判成 VOICE_DRIFT（FAIL）。加上 `toneOnly` 这一档之后，**合法用法会被判 FAIL**——
判据一旦误报，就没人敢用了。现在改成：

- 声线短语**只含 tone/ pace、不含 voice/accent/pitch** → 判 `TONE_ONLY`（INFO，不影响通过）；
- 只有真的把**音色**换掉（比如档案是「低沉沙哑男声」，提示词写成「明亮少年声」）→ 才判 VOICE_DRIFT（FAIL）；
- 阳性对照自检里加了一条 toneOnly 样例，防止以后再退化。

### 9.1.2 注入器的两个坑（都已修，附自检）

1. **同角色多句时必须从上一句的插入点往后找**。
   早期实现用 `out.indexOf('(S1) the father')` 找位置，同一角色说两句时**两句都会命中第一个 `(S1)`**，
   于是第二条的语气被插到第一句上，变成
   `(S1) the father in a curious tone, in a hesitant tone asks:` —— 两条语气叠在同一句，第二句没有语气。
   修法：维护一个 `cursor`，每次插入后把 cursor 推到插入点之后。
2. **`buildVoicePhrase` 原来在 `profile.phrase` 为空时直接返回 null**，
   导致「只有语气/语速、没有音色档案」的场景写不进任何东西。
   改成：只有当音色、语气、语速**三者都没有内容**时才返回 null。

自检（8 项，含向后兼容、幂等、台词零改动）：

```bash
node scripts/voice-prompt.selftest.mjs   # 或直接跑项目侧同名自检
```

### 9.1.3 提示词必须与已渲染版本一一对应

档案里的 `shots` 段是**设计意图**（可以写满全剧），
真正写进提示词的镜头要**单独列一张 apply 清单**。原因：

> 逐镜独立渲染的项目里，`shots-1-9.json` 就是「这一镜是按哪版提示词渲出来的」的唯一凭据。
> 给已经渲好的镜头补一句语气描述却不重渲，就会出现**提示词 ≠ 成片**，
> 事后没人说得清某个成片到底是按哪版渲的，重渲 / 排错全乱。

所以：**设计与落地分两张表**（`shots` 写设计，`apply` 写落地），只有两个都有的镜头才进 `apply`。

**弃用时也要回退 `apply` 列表**：换了提示词却保留旧渲染，同样是「提示词 ≠ 成片」。
档案里可以再加一段 `rejected`，写明「为什么不采纳 + 保留的是哪一版」，避免下一个人把同一个想法再提一遍。

### 9.1.4 语气修正的采纳标准：必须 A/B 对照（2026-12-05 实测）

**写语气描述 ≠ 效果更好。** H3 对 tone/pace 的响应是概率性的：
实测 4 镜补了语气描述并重渲，落地后逐项对照旧版：

| 镜 | 旧版（无语气描述） | 重渲版（有语气描述） | 结论 |
|---|---|---|---|
| E01-06 `loud, triumphant` + `quick and clipped` | -13.0 dBFS / **3.30** 字每秒 | -14.8 dBFS / **1.96** 字每秒 | 慢了 40%，更轻 → **弃用** |
| E01-07 `matter-of-fact, slightly smug` + `even and conversational` | -16.9 dBFS / 3.49 字每秒 | -16.4 dBFS / 3.22 字每秒 | 慢 8%，目标缺陷（尾音拖长）没修掉 → **弃用** |
| E02-08 句1 `hesitant, questioning` + `slow, careful` | 3.64 字每秒 | **3.01** 字每秒 | 贴合指令 ✓ |
| E02-08 句2 `curious, probing` + `even and conversational` | 6.47 字每秒 | **4.95** 字每秒 | 贴合指令 ✓，音量音色零漂移 → **采纳** |

规律：**加了任何表演描述，表演都会更「刻意」、整体更慢**——
「quick and clipped」拿到的是更慢的结果。所以描述不是控制，是抽样。

采纳门槛（三条独立证据同时成立才换）：

1. **客观**：在**真实语音区间**上量（`scripts/soft-vad.py` 的语音突发，别用字幕窗口）——
   语音时长 / 字每秒、段落 RMS、中位 F0；
2. **主观**：整镜音频交模型判读（音色 / 语调 / 语速 / 情绪 / 与指令的达成度）；
3. **对照**：与旧版逐项比，只在新版**明确更好**时才替换；**持平就保留旧版**
   （省一次 10—13 分钟的重渲，也省一次交付风险）。

**重渲前先确认「缺陷是真的」。** 上面 3 个被弃用的镜里，缺陷判定本身是错的——
判读片段是按**字幕窗口**切的，而字幕窗口锚在音效上（见 incidents 2.10），于是判读的是门声/环境音。
**语速要在真实语音区间上量**（incidents 2.11），否则会把「偏慢」误判成「偏快」，
把「响亮」误判成「偏私密」，白白烧掉几次重渲。

### 9.2 builder 接入点

在 `buildPrompt()` 里，台词行拼装处（`{dl.p}, (S{i+1}) {SPK[sp]} {dl.v}: <d>...`）
把声线短语插到说话人名后面：

```js
const voice = buildVoicePhrase(VOICE[sp], s.voice?.[sp]);
return `${dl.p}, (S${i + 1}) ${SPK[sp]}${voice ? ' ' + voice : ''} ${dl.v}: <d>[Chinese] ${t}</d>`;
```

`s.voice` 是**逐镜覆盖**（只许写 `tone` / `pace`），`VOICE` 是**角色档案**（音色/音高）。

### 9.3 同镜双 ID 的修法（Tier 1，只改 6 镜）

把「按台词序号分配 ID」改成「**按角色分配镜内 ID，同角色复用第一个**」：

```js
const seen = new Map();          // 角色 → 镜内 ID
let next = 1;
const idOf = (sp) => {
  if (!seen.has(sp)) seen.set(sp, next++);
  return seen.get(sp);
};
const dlg = s.d.map(([sp, k]) => {
  const t = s.LINES[k];
  const dl = s.DELIVER[k];
  const voice = buildVoicePhrase(VOICE[sp], s.voice?.[sp]);
  return `${dl.p}, (S${idOf(sp)}) ${SPK[sp]}${voice ? ' ' + voice : ''} ${dl.v}: <d>[Chinese] ${t}</d>`;
}).join('; ');
```

**改动面**：只改「同镜内同角色重复出现」的 6 镜，其余 75 镜逐字不变。重渲 6 镜 ≈ 70 分钟 GPU。
（注意 `idOf` 要在**每镜内**重置，不能跨镜沿用。）

### 9.4 启用成本（必读）

启用声线描述 = **每一条有台词的镜提示词都变** → 已渲的镜全部作废。
81 镜 ≈ 14 小时 GPU。

**中途启用的后果**：同一集里前面几镜没声线、后面几镜有 → 观众能听出前后不是一个人。
所以声线要么**整集开**、要么**整集不开**，不能只改几镜。

**Tier 1（只修同镜双 ID）没有这个问题**：它不引入新的声线描述，
只把「同一个人两句的 ID」统一，前后镜的听感不会割裂。

---

## 10. 验证状态

| 条目 | 状态 | 依据 |
|---|---|---|
| 五个可控维度（pitch/timbre/rate/accent/delivery） | **官方枚举** | base-en.txt §4.4 |
| 声线短语写在 `<d>` 外 | **官方枚举** | base-en.txt §4.4 |
| 说话人 ID 全局稳定（单次多镜生成场景） | **官方枚举** | ref-en.txt §5.4 |
| 音色参考音频语义 | **官方枚举** | ref-en.txt §2.4 / §4.2 |
| `ref_audios.ref_audio_0..3` 槽位存在 | **本机实测** | `h3-node-check.mjs`（AUDIO，最多 4 路） |
| 场景选型表（16 类场景） | **本机推导**（依据官方维度 + 表演常识） | 未逐场景实渲验证 |
| 实际语速分档（慢 1.5—3.0 / 中 3.0—5.5 / 快 5.5—8.0 字/秒） | **本机实测校准**（第 01 集） | `voice-rate.py` |
| 同镜内同角色双 (S#) 是缺陷 | **本机实测**（6 镜） | `voice-check.mjs` |
| 跨镜 (S#) 不固定在本管线**不是**缺陷 | **本机推导**（逐镜独立生成，模型看不到别的镜） | §3.3 |
| 声线注入向后兼容 | **已实测**（0 改动 / 改 55 镜） | §9.1 |
| 判据 `voice-check.mjs` 能抓出声线漂移 | **已验证**（含阳性对照自检） | `--selftest` |
| 声线描述能让 H3 渲出稳定音色 | **未验证** | 需整集开 + 实渲 + 人耳复核 |
| `ref_audios` 音色锚定 | **未验证** | 本机从未提交过 |
