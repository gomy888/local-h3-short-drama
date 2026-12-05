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
     → 混配乐（非画内 BGM）→ 单集验收 → 多宫格伪影扫描 → 字幕-语音同步
```

- **去字必须在修音之前**：去字用原片覆盖成片，会把修音结果冲掉。
- **修音必须在合并之前**：合并后是一条音轨，拆不回去。
- **配乐必须在验收之前**：混在验收之后，验收量的是没配乐的版本、交付的是配乐的版本，判据失效。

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

### 7. 出图规范与一致性复核

**资产图有三类，底子完全不同**：角色卡纯白底、场景图是完整环境照、道具图浅色底。
（把场景图也做成白底，H3 会渲出空背景。）

三类资产的提示词模板、字段顺序、负面词策略、场景拆变体判据、道具绑不绑的判据，
以及「角色换了衣服要同步的四处」（角色卡 → 短称映射 → `Cast:` 行 → `act` 点名），
都在 `references/assets.md`。

**一致性分三层**，前两层容易漏：

| 层 | 查什么 | 手段 |
|---|---|---|
| L1 资产内部 | 三类资产之间打不打架 | 资产图逐张目视 |
| L2 资产 ↔ 单镜 | 这一镜的人像不像那张卡 | 角色卡 + 关键帧并排看 |
| **L3 跨镜** | **同一角色在不同镜里是不是同一个人** | `scripts/identity-grid.py` |

L3 是原来漏掉的一层。E01-04 的父亲在那一镜里「像个人」，但和角色卡完全不是一个人
（渲成高瘦黑发绿衫白围裙，卡里是圆脸寸头绿白格子衫矮壮）——
原五件事全是单镜视角，五件全绿也照样穿帮。

`identity-grid.py` 把同一角色的各镜帧摆成一行，一眼就能看出漂没漂：

```bash
python scripts/identity-grid.py "<成片/第01集>" "<shots.json>" "<资产图/角色卡>" "<out.png>"
```

一致性复核的主体仍然是目视活，脚本的职责是把要比的东西摆到一张图上，不是替你下结论。
完整的 L1/L2/L3 复核方法见 `references/consistency.md`。

### 8. 运镜与光线：按叙事功能选

每镜两个可选字段 `move` / `light`，builder 自动生成两行；字段缺失就不生成，
老镜提示词**逐字不变**。

**运镜**用 MiniMax 官方三维度写法（**运动类型 × 幅度 × 速度**，写成自然英文动作句）：

```
Camera movement: The camera pushes in with small amplitude at slow speed toward the bowl
```

官方 13 类运动类型 + 叙事功能选型表 + 光线词库 + 《我们家超吵》第 01 集 9 镜实战样例
见 `references/camera-light.md`。三条硬规则：

1. **一镜一运动**——多个运动用 `then` 串起来会被 H3 自己切成多镜；
2. **多角色同框镜默认 `Static Shot`**——漂浮头和人物复制两个事故都出在多角色同框镜；
3. **光线不能和场景参考图打架**——场景图的光就是成片的光，`Lighting:` 只能强化不能改。

### 9. 非画内配乐：后期混，不烧渲染时间

官方 H3 提示词有 `non_diegetic_music` 段，但本管线把配乐放**后期**：
集内一致性可控、音量/duck/淡入淡出可精确控制、能被验收脚本量到、换配乐不用重渲。

```
回收 → 去字 → 修音 → 残留检测 → 合并烧字幕 → 混配乐 → 验收 → 扫描 → 字幕同步
```

**配乐必须在验收之前**——混在验收之后，验收量的是没配乐的版本、交付的是配乐的版本，判据失效。

`scripts/mix-bgm.py` 会打印四条判据：人声与 BGM 的分离度（≥12 dB）、duck 深度（≥3 dB）、
无人声段误伤（<3 dB）、整体响度（-16±1 LUFS / TP ≤ -1.5 dBTP），
并支持 `--no-duck` 做阳性对照——关掉 duck 判据必须掉下来，否则说明这条判据测不出东西。

**duck 的触发源必须是「人声」不是「整轨」**（2026-12-05 实测，第03集《直播间》暴露）：
`sidechaincompress` 的触发源是整条音轨，画内环境音常驻时会把 BGM 一直压着，
判据②「人声处压得够」与③「无人声处别误伤」**永远互斥**（四档阈值全试过，都不行）。
改成按 `scripts/vad.py` 检出的**真实人声区间**打 duck 包络后两条判据才解耦。
判据的测量窗口也必须跟着改到人声区间，否则判据自身作废。详见 `references/bgm.md`。

配乐用 `mcode-tools connector__matrix__batch_text_to_music` 原创生成（无第三方版权问题），
prompt 按官方规范写：**只写配器/速度/节奏/动态，不写抽象情绪词**。
详见 `references/bgm.md`。

### 10. 语音 · 语调 · 语速：按场景选，按角色锁

官方 H3 §4.4 把 **pitch（音高）/ timbre（音色）/ speaking rate（语速）/ accent（口音）/ delivery（表达姿态）**
列为「建立稳定说话人身份」的标准要素，且这些描述**全部写在 `<d>` 外**。

**三层分离**是选型的关键：

| 层 | 内容 | 谁定 | 可否逐镜改 |
|---|---|---|---|
| 音色 / 音高 | `a low, slightly husky adult male voice` | 角色声线档案 | **不可**，改了就是串声线 |
| 语调 tone / 语速 pace | `in a guilty, hushed tone` / `at a slow, careful pace` | 按场景逐镜选 | 可 |
| 动词 | `whispers` / `shouts` / `calls out` | 按场景 | 可，必须与 tone 一致 |

```
... (S1) the father in the green checkered shirt with a low, slightly husky adult male voice,
in a guilty, hushed tone, at a slow, careful pace whispers: <d>[Chinese] 减肥第七天，就吃一根面……</d>
```

**场景 → 语调/语速选型决策表（16 类场景）**、角色声线档案 schema、
语速档位与字/秒的对应、注入代码与实测结果，见 `references/voice-tone.md`。

**语速写死在提示词层，后期改不了**——后期变速会连带毁掉字幕同步。写错只能重渲。

两条实测结论：

- **同镜内同一个人只能有一个 `(S#)`**：一次生成里出现两个说话人，模型可能给同一个人两条嗓子。
  《我们家超吵》81 镜实测 6 镜中招（E01-09 / E02-05 / E02-08 / E03-08 / E06-08 / E09-09）。
  修法只改这 6 镜，重渲 ≈ 70 分钟。
- **跨镜的 `(S#)` 不固定在本管线不是缺陷**：官方那条规则针对「一次生成多镜」，
  而本管线是逐镜独立生成，模型根本看不到别的镜。

判据：`scripts/voice-check.mjs`（声线漂移 / 同镜双 ID / 语调矛盾，含阳性对照自检）
与 `scripts/voice-rate.py`（从字幕时间轴实测每镜字/秒，对目标档位）。
注入用 `scripts/voice-prompt.mjs`，**字段缺失时提示词逐字不变**（已对 81 镜实测）。

注入的三档写法（见 `references/voice-tone.md` §9.1.1）：

| 档位 | 用在哪 |
|---|---|
| 全声线（音色 + 语气 + 语速） | 新项目从头建档案 |
| **只写语气/语速**（`toneOnly: true`） | **给已经渲好的角色补表演**——音色由参考图锁住，重写音色描述会让模型换嗓子，造成跨镜漂移 |
| 同镜逐句不同语气（`shotVoice[角色]` 写数组） | 一镜里同一个人说两句、语气要分开 |

档案的 `shots` 段是设计意图，真正落地的镜头另列 **apply 清单**：
「提示词 = 已渲染版本」是不变量，给渲好的镜头补描述却不重渲，事后无法追溯。

---

### 11. 字幕锚点：VAD 的「有声音」不等于「有人说话」

字幕时间轴如果锚在 VAD 的**第一个语音突发**上，撞击、关门、道具落地这类音效
（有谐波结构，同样过得了 VAD）会被当成台词位置。

实测《我们家超吵》ep03 E03-04：搪瓷盆砸下去的声音占了 0.24—4.27s，
奶奶那句「像我孙子一样结实！」其实在 4.62—8.27s —— 字幕因此早出现 4 秒，
等这句话真念出来时，画面上已经没有字。

`scripts/vad.py --scores` 给每个突发额外算 `medF0` / `stab` / `score`，
让「像不像连续说话」可量化；字幕落点再按**台词内容**定位（滑窗 ASR 求命中并集），
结果固化进项目侧锚点表供后期链离线读取。

**这条后来升级成整条红线**：判据也不能用同一套 VAD——
字幕生成器锚在哪个突发，判据就拿同一套 VAD 去验「起点是否落在突发上」，
锚到音效上时起点照样落在突发区间内 → 判据判 PASS。
**构造器与判据共用同一个错误信号源 = 结构性假通过**
（实测 ep01 8 条字幕 4 条错位，最严重一条早 9.2 秒，旧判据却报「起点 8/8 落在人声 ✓」）。
权威判据见 `scripts/subtitle-anchor.mjs`（v2：内容 / 定位 / 开口落点三层证据），
软 VAD 见 `scripts/soft-vad.py`；详见 `references/incidents.md` 2.10 / 2.13 / 2.14。

判据 v2 补的两件事，都是这轮实测踩出来的：

- **相似度按拼音音节比，不按字符比**。ASR 会把同音字听成别的字——实测 ep01 E01-06 的
  「已录屏。」被听成「一路平安」，读音完全一样、字符全不同，字符级相似度 0，
  **正确的字幕被判成错位**。拼音级一比就是 1.0（`scripts/pinyin.py`，需 `pip install pypinyin`）。
- **ASR 判读不了的短句判 WARN，不判 PASS 也不判 FAIL**。「儿砸！」「不——」这类 2 字喊声
  会被 ASR 听成英文或空，这时只剩「开口落点」这一个弱证据，如实标出来让人来听。

```bash
node scripts/subtitle-anchor.mjs --selftest     # 判据自检：内置 7 条已知缺陷样本
node scripts/subtitle-anchor.mjs --shots "<shots.json>" --shots-dir "<成片根>" \
     --subtitles "<字幕根>" --ep 1 2 3 \
     --asr-cmd "node scripts/asr-mcode.mjs %s" --asr-cache "<缓存.json>"
```

**注意 ASR 的可靠性边界**：整镜 ASR 可靠，**短切片 ASR 不稳定**（会返回无意义文本）。
做定位要用滑窗取并集，做验证要用整镜或长窗，不要拿单片结论当证据。

详见 `references/incidents.md` 2.9。

## 脚本

| 脚本 | 作用 |
|---|---|
| `scripts/shot-grid.py` | 把一集所有分镜各抽 N 帧拼成一张总表。**唯一能抓人物拓扑缺陷的手段** |
| `scripts/identity-grid.py` | 按角色聚合成跨镜身份对照表（角色卡 + 该角色出现的各镜帧）。查**同一角色跨镜是不是同一个人** |
| `scripts/mix-bgm.py` | 混非画内配乐（BGM）：**VAD 人声区间驱动** duck + 响度归一，并自证**没有压住人声** |
| `scripts/vad.py` | 人声活动检测：16 kHz 单声道 → RMS + 频谱平坦度 + 高频占比 + 超出本地噪声底的分贝数，输出真实人声区间。`--scores` 额外给出每个突发的 `medF0` / `stab` / `score`（区分「说话」与「撞击音效」） |
| `scripts/soft-vad.py` | **软 VAD**：门限比 `vad.py` 灵敏，轻声/低声线台词也能抓全；每段给出时长 / RMS / 中位F0 / **F0 稳定性**（稳定性 ≥0.5 才是人说话，门声脚步只有 0.2—0.4）。语速必须在它的语音区间上量 |
| `scripts/pinyin.py` | 字符 → 拼音（无声调）映射，供判据做**同音容忍**（ASR 把「已录屏」听成「一路平安」时，字符级相似度为 0、拼音级为 1）。需 `pip install pypinyin`，没装时判据退回字符级并打印告警 |
| `scripts/asr-mcode.mjs` | ASR 后端（MCode connector `listen_audio`）：上传音频 → 转写 → 输出 JSON。作为 `subtitle-anchor.mjs --asr-cmd` 的模板使用 |
| `scripts/subtitle-anchor.mjs` | **字幕锚点权威判据 v2**（ASR 后端可插拔）：① 内容（拼音音节级相似度，容忍同音误识）② 定位（从音频实测这句的落点，抓「整体偏早偏晚」）③ 开口落点（短喊声判据不了时给弱证据 WARN）。错位的镜自动实测逐句落点并写出锚点表（人工锚点不覆盖）。`--selftest` 内置已知缺陷样本 |
| `scripts/voice-check.mjs` | 对白声线判据：音色跨镜漂移 / 同镜双说话人 / 语调与语速矛盾。`--selftest` 自带阳性对照 |
| `scripts/voice-rate.py` | 从**字幕时间轴**实测每镜实际语速（字/秒），对目标档位判定 |
| `scripts/voice-prompt.mjs` | 声线短语生成 + 提示词注入（纯函数，字段缺失时逐字不变）。支持 `toneOnly` 与同镜逐句语气 |
| `scripts/nodlg-voice-scan.mjs` | **无台词镜发声线索扫描**：H3 在无 `<d>` 的镜上会把 breathing/panting/sigh/hum/muttering/laughter/电视人声渲染成**无语义呓语**（不是喘息），后期压掉后该镜只剩房间声，而画面嘴还在动 → 「嘴动没声音」。本脚本扫描 `Ambience` 与动作段里的人声/张嘴线索并给出改法；机器声（冰箱压缩机 humming）、风的拟声不算人声，不误报。`--selftest` 内置 10 条已知坏样例 + 5 条好样例 |
| `scripts/prescan-duplicate.mjs` | **多人同框复制风险扫描（渲前）**：H3 在多人物同框时有三个已实测的复制触发器，而 `Layout` / `Cast` 两条**通用约束全写齐了也挡不住** —— ① 三人以上 + 相同表情 + 脸占满画面 → 复制出第 N+1 个人；② 白围裙/红围巾/绿格子衬衫这类高辨识度单品 + 另一个人 → 画面边缘多出「无头围裙躯干」；③ 宽景 + 两人无左右站位 → 左右镜像复制。这三类缺陷**所有数值判据都抓不到**（文字扫描 0 命中、白底 0 帧），只能目视 → 必须**提交前**静态拦一道，否则一轮 11 分钟 GPU 白烧。逐条给出可直接粘进 `act` 段的加固句；`--selftest` 内置 5 条样例 |
| `scripts/voice-prompt.selftest.mjs` | 注入器行为自检（8 项：向后兼容 / toneOnly / 逐句语气 / 幂等 / 台词零改动） |
| `scripts/q-peek.mjs` | 按 `number` 排序查看队列，确认插队是否生效（`/queue` 返回的是 heap 数组，不排序） |
| `scripts/verify-line-fingerprint.mjs` | 台词逐字指纹锁：比对分镜 `<d>` 与原始台词表。builder 的「不重不漏」不校验逐字 |
| `scripts/h3-node-check.mjs` | 读 `/object_info/<class>` 列出 H3 节点真实必填/可选字段与动态输入名 |

```bash
python scripts/shot-grid.py "<成片/第01集>" "<out.png>" 2 2 0.42
python scripts/identity-grid.py "<成片/第01集>" "<shots.json>" "<资产图/角色卡>" "<out.png>"
python scripts/mix-bgm.py "<合集字幕版.mp4>" "<bgm.mp3>" "<out.mp4>" --srt "<第01集.srt>"
python scripts/voice-rate.py "<第01集.srt>" "<shots.json>" --profile "<voice-profile.json>"
node   scripts/voice-check.mjs "<shots.json>" --profile "<voice-profile.json>"
node   scripts/voice-check.mjs --selftest
node   scripts/nodlg-voice-scan.mjs "<shots.json>"
node   scripts/nodlg-voice-scan.mjs --selftest
node   scripts/prescan-duplicate.mjs "<shots.json>"
node   scripts/prescan-duplicate.mjs --selftest
node   scripts/voice-prompt.selftest.mjs
node   scripts/subtitle-anchor.mjs --selftest
python scripts/vad.py --scores "<成片/第01集/E01-04_E01-04_00001_.mp4>"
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
| `scripts/shot-grid.py` / `scripts/identity-grid.py` / `scripts/mix-bgm.py` 的 `FF` | 你的 ffmpeg 路径（或设环境变量 `FFMPEG`） |
| `scripts/h3-node-check.mjs`、`scripts/q-peek.mjs` | 传参 `[API=http://127.0.0.1:8188]` |
| `SKILL.md` 的「环境坐标」表 | 你的 ComfyUI / Python / ffmpeg 路径 |

**Python 依赖**：`shot-grid.py` / `identity-grid.py` / `mix-bgm.py` / `vad.py` 需要 **opencv / numpy**，
用 ComfyUI 自带的 `python_embeded\python.exe` 跑（系统 Python 3.13 没有 numpy 会直接报错）。

模型要求：H3 Ref2VA（`minimax_h3_ref2va_pruned_int8_convrot` + 8 步 turbo LoRA）、
资产模型 Z-Image Turbo、Intel Arc B70 XPU（单镜 10—11 分钟）。

---

## 目录

```
local-h3-short-drama/
├── SKILL.md                    触发面 + 10 步流程 + 五条红线 + 故障表 + Windows 适配
├── references/
│   ├── pipeline.md             阶段脚本清单、移植改写表、无人值守值守任务写法
│   ├── prompt-spec.md          提示词解剖、refs 绑定规则、Cast/Layout、台词容量、运镜与光线写法、声线写法
│   ├── camera-light.md         官方运镜三维度 + 叙事功能选型表 + 光线词库 + 实战样例
│   ├── voice-tone.md           官方语音五维度 + 场景语调语速选型表 + 声线档案 + 判据 + 三种注入档位 + 语气修正的 A/B 采纳标准
│   ├── bgm.md                  非画内配乐：生成、混音规范、人声清晰度判据
│   ├── assets.md               角色卡/场景图/道具图出图规范 + 表 schema + 改一处同步四处
│   ├── consistency.md          L1 资产内部 / L2 资产↔单镜 / L3 跨镜 / L4 声线 四层一致性复核
│   ├── verification.md         判据目录 + 盲区矩阵 + 自证方式 + 静默失效 + 「判据不能与被验证对象共用信号源」
│   └── incidents.md            三个项目的事故台账（现象→原因→处置）
└── scripts/                    15 个确定性工具，全部可独立运行
```

---

## License

[MIT](LICENSE) © 2026 PenglongHuang
