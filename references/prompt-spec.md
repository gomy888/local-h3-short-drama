# H3 提示词规格

Ref2VA 模式下，提示词同时承担三件事：画面描述、表演指令、音频归属。
写坏了任何一件都会在成片上暴露出来。

## 骨架（行序有意义）

```
Reference binding: <Picture 1> is the character reference; ...; <Picture N> is the scene reference; ...
Style: 3D animated cartoon style, Pixar-quality CGI, ...        ← 写实项目换成对应画风锚
Ambience: <环境音>                                             ← 纯环境声，不含人声
<英文动作段>; <交付短语>, (S1) <说话人> <动词>: <d>[Chinese] 台词</d>
Layout: one continuous cinematic frame; ...                    ← 禁拼版 + 禁人物拓扑缺陷
Cast: exactly three people in this frame: ..., ...            ← 肯定式人数约束
Camera: ...
Framing: medium.
Focus: ...
Eyeline: ...
Camera stability: stable.
```

## 在场角色必须绑参考图

**提示词里写了谁在场，refs 里就必须有那个人的角色卡。**

漏绑的后果：H3 只能凭空生成一个「泛用人」——我们家超吵 E01-04 的父亲一度渲成
高瘦黑发、绿衫白围裙的陌生男人（角色卡里的王大力是圆脸寸头、绿白格子衫、矮壮）；
E01-05 背景的妈妈成了棕色卷发黄开衫（李芸是黑直发白围裙）。

角色卡上限 4 张／镜，够用就把在场的人都绑上。`Cast:` 行的人数与 refs 里的角色数应当一致。

排查工具 `check-stale-char.mjs`：扫出「提示词里出现、但 refs 里没有该角色」的称呼。
注意误报（"the childrens desk" 含 "the child"），也注意**画外提及不算缺陷**
（eye 行提到某人但画面里没出现，H3 不会凭空生成）——只修「人在画面里」的那些。

## Reference binding

按 refs 顺序逐张说明，角色 → 道具 → 场景，场景恒在最后：

```
<Picture 1> is the character reference; this person's face, features, hairstyle and costume colours all follow <Picture 1>
<Picture 3> is the prop reference; this object's shape, colour and material all follow <Picture 3>
<Picture 4> is the scene reference; the environment and the lighting follow <Picture 4>
```

ref 数量上限：本机 `MiniMaxH3AudioConditioningT8` 的 `ref_images` 是 COMFY_AUTOGROW_V3 动态输入，
`max: 9` → 实际可用 `ref_images.ref_image_0..9`（10 个槽位）。
保守按 **≤9 张**控制；用 `scripts/h3-node-check.mjs` 可以随时查本机真实上限。
本管线控制在 角色 ≤4 / 道具 ≤2 / 场景 =1。

## Style 行

写实项目：`Style: cinematic live-action, ...`；卡通风（本管线的《我们家超吵》）：
`Style: 3D animated cartoon style, Pixar-quality CGI, bright saturated colours, soft warm lighting, family sitcom atmosphere, clean rounded shapes, expressive stylised faces.`

作用是显式锚定画风。资产是插画风时，H3 容易被带偏成真人实拍；负面词也要跟着改——
写实项目禁 `cartoon/anime/3d render`，卡通项目禁 `真人实拍/2D 平面/换脸/多余肢体/画面文字`。

## 台词写法

```
<英文交付短语>, (S1) <说话人> <动词>: <d>[Chinese] 台词</d>
```

- 交付短语 = 表演指令（`whipping his head towards the fridge and breaking into a sly grin`），
  动词 = 说话方式（`whispers` / `announces` / `stammers` / `shouts`）。
- 交付短语放在 `<d>` 前面有两个作用：给模型表演指令；把音频挂到正确的人。
  **多角色同框镜尤其重要**——否则模型可能让错的人说这句。
- 一镜多条台词时用 `(S1)` `(S2)` 连续排列，中间用 `; ` 分隔。
- 中文只能出现在 `<d>` 内，builder 会校验 `<d>` 之外无中文。

**台词零改动**：`<d>` 里是剧本原文，只去掉 ASCII 双引号。舞台提示（括号动作、笑声位）不进 `<d>`，
只进分镜 MD 的 `note`。

## Layout 行（禁拼版 + 禁人物拓扑）

```
Layout: one continuous cinematic frame; every character shares one physical scene and one space;
never a character sheet, a multi-view portrait collage, a split-screen, or a picture-in-picture;
each person appears exactly once in a single natural pose, with exactly one head and one body each,
no duplicated face, no extra or floating head, no headless body, nobody standing behind anyone else;
the plain white studio backdrop of the reference images must never appear.
```

两段职责：

- **前半段禁拼版**：H3 会把参考图的多视图版式当成构图复刻（角色卡白底设定表、分屏、画中画）。
- **后半段禁拓扑缺陷**：多角色同框时 H3 会渲出「只有头没有身体的漂浮头部」或「同一人被复制两份」。

## Cast 行（肯定式人数约束）

由 builder 按 refs 里角色数自动生成，顺序与 `<Picture N>` 一致：

```
Cast: exactly three people in this frame: the schoolboy with the red scarf,
the grandmother in the bright red track jacket, the mother in the beige home-wear and white apron.
Each of them has one head and one body, each of them appears once, and nobody else is in the frame.
```

**这是三个项目里最有价值的一条加固。** 肯定式（"恰好三个人是谁"）比否定式（"不要复制"）
对模型的执行力强得多——《我们家超吵》E01-07 在只有 Layout 禁令时渲染出四个人，
加上 Cast 后重渲才稳定。

短称映射（builder 里维护，与 `SPK` 说话人映射分开）：

| id | 短称 |
|---|---|
| char_王大力 | the father in the green-and-white checkered shirt |
| char_李芸 | the mother in the beige home-wear and white apron |
| char_王一鸣 | the schoolboy with the red scarf |
| char_王秀兰 | the grandmother in the bright red track jacket |
| char_王老师 | the teacher in the pink blouse and grey cardigan |

短称规则（服装 + 身份、不含名字、不能是裸指代、换衣服要同步四处）见 **references/assets.md**。

## 角色指代：逐个点名，不要裸指代

同一镜里出现两个以上角色时，`act` 段里**不要**写裸指代 `the woman` / `the man` / `the boy`，
也不要写泛指 `three faces are now stacked in the doorway`。这两种写法会诱发 H3 复制角色。

写成带服装+站位的点名：

```
... so that exactly three people stand shoulder to shoulder in the doorway,
the mother in the beige home-wear and white apron on the left,
the grandmother in the bright red track jacket in the middle,
the schoolboy with the red scarf on the right ...
```

连续镜可以省略重复身份（`the same man crouches down ...`），但**多角色同框镜必须点名**。

## 台词容量

- H3 实际语速 7—8 字/秒，10 秒镜留呼吸后：**单镜 ≤50 字、单句 ≤35 字**。
- 超 35 字在自然停顿处（。？！—）拆成 `LxxA` / `LxxB`，拆后逐字与原文一致。
- 集台词总量 = 镜数 × 10 秒 ÷ 语速，反推每镜分几句。

## 镜头参数

- `Camera:` 景别+机位+焦段+景深（`Medium shot, eye level, 50mm lens, shallow depth of field`）
- `Framing:` `wide` / `medium` / `medium close`
- `Focus:` 锁在什么上（`locked on the man face and the bowl`）
- `Eyeline:` 视线方向
- `Camera stability: stable.`

`Focus` 与 `Eyeline` 要和动作段一致，H3 会据此决定人物朝向与注意力落点。

## 无台词镜

定场 / 反应 / 环境音镜也要写完整的 `act` + `Ambience`，只是不写 `<d>`。
H3 在没有 `<d>` 的镜上会生成无语义呓语，靠后期 `fix-nodialogue` 压掉——但提示词里
`Ambience` 写清楚环境声，能让压音后的效果自然得多。
