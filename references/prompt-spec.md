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
Camera: <景别>, <机位>, <焦段>, <景深>                          ← 静态参数
Camera movement: <运镜句>                                     ← 可选：官方三维度写法
Lighting: <这一镜的具体光>                                    ← 可选：只能强化场景图已有的光
Framing: medium.
Focus: ...
Eyeline: ...
Camera stability: stable.                                     ← 只有没有运镜时才写
```

> `Camera movement:` 与 `Lighting:` 两行是**可选**的，字段缺失就不生成。
> 老镜的提示词因此逐字不变（已对 81 镜验证过）。
> 完整规则见 **references/camera-light.md**。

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

## 对白声线 · 语调 · 语速

官方 H3 §4.4 明确：说话人出场时要用 **pitch / timbre / speaking rate / accent / delivery**
建立稳定身份，且这些描述**全部写在 `<d>` 外**。

声线短语紧跟在说话人名后面：

```
<英文交付短语>, (S1) <说话人> <声线短语> <动词>: <d>[Chinese] 台词</d>
```

```
... (S1) the father in the green checkered shirt with a low, slightly husky adult male voice,
in a guilty, hushed tone, at a slow, careful pace whispers: <d>[Chinese] 减肥第七天，就吃一根面……</d>
```

**三层分离**（这是选型的关键）：

| 层 | 内容 | 谁定 | 可否逐镜改 |
|---|---|---|---|
| 音色 / 音高 | `a low, slightly husky adult male voice` | 角色声线档案 | **不可**，改了就是串声线 |
| 语调 tone / 语速 pace | `in a guilty, hushed tone` / `at a slow, careful pace` | 按场景逐镜选 | 可 |
| 动词 | `whispers` / `shouts` / `calls out` | 按场景 | 可，且必须与 tone 一致 |

场景 → 语调/语速选型决策表（16 类场景）、角色声线档案 schema、
语速档位与字/秒的对应、判据与实测结果，全部见 **references/voice-tone.md**。

**同镜内同一个人只能有一个 `(S#)`**：一次生成里出现两个说话人，模型可能给同一个人两条嗓子。
（我们家超吵实测 6 镜中招：E01-09、E02-05、E02-08、E03-08、E06-08、E09-09。）
跨镜的 `(S#)` 是否稳定，取决于是一次多镜生成还是逐镜独立生成——本管线是逐镜独立，跨镜不影响模型。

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

## 参考绑定顺序：refs 顺序必须等于动作段的叙述顺序

H3 的多张角色参考是**按位置**绑定的 —— `<Picture N>` 绑到动作段里**第 N 个被描述的人**。
参考绑定行不带人名（`<Picture 1> is the character reference; this person's face … follow <Picture 1>`），
模型只能按出现顺序配对。

**顺序错位 ⇒ 两个人被配成同一个身份 ⇒ 画面里出现两个一模一样的人。**

《我们家超吵》E04-09：`refs = [李芸, 王一鸣]`（Picture 1 = 妈妈），动作段却先写男孩
`…the 10-year-old Chinese schoolboy … and the 39-year-old Chinese woman…`
→ 连渲两版都渲出两个一模一样的蓝白校服男孩，妈妈根本没出现。
同集同场景的 E04-05（`refs = [王大力, 李芸]`，动作段先写爸爸，顺序一致）→ 两个完全正确的人。

> **否定式唯一性约束对这种缺陷无效**：`there is no second boy, no second woman, no duplicated face`
> 约束的是「不要多一个人」，而模型是「把两个人配成了同一个身份」——
> 画面上人数没错，只是两人长得一样。加约束句没用，只能从绑定顺序上修。

### 怎么改

**首选：改 `refs` 顺序**，让参考顺序 = 动作段叙述顺序。
改动面最小（只动 `refs` 一项，`act` / `cam` / `focus` / `eye` / 台词都不动）：

```js
// 动作段先写男孩、妈妈在后 → 参考顺序也按这个来
refs: [B, M, LIV, CASH]        // Picture 1 = 男孩，Picture 2 = 妈妈
```

**次选：把动作段重排**成按 `Cast` 顺序介绍人物（某人那段描述整体挪到前面）。
代价大（动 act 全文），只在动作段顺序已经写死不能动时才用。

**顺带把两人的姿态拉开**（同姿态是最常见的塌缩放大器）：

- 别写 `both of them looking down at the banknotes`（完全相同的动作）；
  改成 `the boy leans forward on his toes to look at … while the woman stands upright with her arms folded and looks down at …`。
- 写出**身高差**：`the boy is much shorter than the woman so that the top of his head reaches only to her waist`。
- `Focus` 锁道具不锁人脸（`locked on the money on the coffee table`）。

### 渲前机械判据

```
node scripts/prescan-bind-order.mjs <shots.json>     # --selftest 自检
```

`Cast` 行由 builder 按 **refs 顺序**生成，所以 `Cast` 顺序 == 参考顺序；
脚本再比一次「Cast 里每个人在动作段里第一次出现的先后」（用角色词 mother/woman、father/man、
schoolboy/boy、grandmother… 锚定），两者不一致就报 `[B]`，并给出可直接用的改法。
`[B2]` 表示 Cast 里有人在动作段里找不到对应称呼（绑定悬空，属中危）。

## 每个人只「定位」一次：位置写两遍 = 渲成两个人

同一段 `act` 里，**同一个角色只能被定位一次**（位置 + 姿态写一遍），之后再出现一律用代词
（`he` / `she` / `the man` / `the woman` / `the boy`）。

《我们家超吵》E04-09 v6 实测：act 里先后写了

```
the 10-year-old Chinese schoolboy ... on the left of the pair,
...
the boy leans forward on his toes to look at the banknotes spread on the coffee table
```

→ H3 把它渲成了**两个男孩**：一个按第一处站位站着，一个按第二处蹲在茶几前看钱，
妈妈站在中间（同一句里妈妈只被定位一次，所以妈妈没被复制）。

**否定式唯一性约束挡不住这个**：`there is no second boy, no second woman, no duplicated face`
是在说「不要多一个人」，而模型是「照着第二处描述又画了一个人」——数量约束与生成动作不同源。

### 写法

- ✅ 一次定位 + 代词承接：

  ```
  a 10-year-old Chinese schoolboy ... stands on the left of the pair and looks down at the
  banknotes spread on the coffee table in front of them, his jaw closed ...;
  a 39-year-old Chinese woman ... stands on the right of the pair with her arms folded across
  her chest and looks down at the same banknotes, her jaw closed ...
  ```

  （两个人各写一句，各自只定位一次；第二个动作用 `the same banknotes` 共享同一物体，不用代词重述。）

- ❌ 同一人两处定位：

  ```
  the boy ... on the left of the pair; ... the boy leans forward on his toes to look at ...
  ```

  （第二处若必须写，用 `and he ...` 挂在同一句里，不要另起一个带角色名的主语。）

- 对照组：E03-07 v4 的三人镜里每人只定位一次
  （`the man on the left` / `the boy in the middle` / `the woman on the right`），
  后面全部用代词 → 全程三人、不复制、嘴全闭。

## 集合指代：定位不能用「the pair / them / both of them」

同一段 `act` 里，**集合指代**（`the pair` / `the couple` / `the two of them` / `both of them` / `them`）
不能用来给人物做**空间定位**或当**动作主语**。

### 为什么危险

`the pair` 是**参照物**——模型必须先凭空造出「这一对」才能满足方位关系，
于是双人镜渲出**三个人**（《我们家超吵》E04-09 v8：多出来那位黑发无围裙的女人，
正好对应动作段里那句**没提到围裙**的文本描述 → 模型按文本造一个实体、再照参考图造一个）。
详见 **references/incidents.md 2.23**。

### 界线：元陈述（安全） vs 场景内指代（危险）

| 写法 | 判定 | 例子 |
|---|---|---|
| 集合词出现在**约束句**里 | ✅ 安全 | `both of them are visible together in one frame and never leave it` |
| 集合词出现在**空间定位**里 | ❌ 危险 | `stands on the left of the pair`、`between the two of them` |
| 集合词作**动作/状态主语** | ❌ 危险 | `the two of them standing side by side` |
| 复数代词 `them` 作参照 | ❌ 危险 | `in front of them`、`behind them` |

### 写法

- ✅ 定位一律**具名互指**：

  ```
  stands at the left side of the frame, immediately beside the woman
  stands at the right side of the frame, immediately beside the boy
  ```

  （互指不是二次定位，不违反「每人只定位一次」。）
- ✅ 集合词只留在约束句里，并**与 Cast 人数一致**：

  ```
  the boy and the woman are the only two people in this frame and they stand shoulder to shoulder
  ```

  集合指代若自带数字，数字**必须等于 Cast 人数**
  （E05-06 两人镜写过 `all four of them` → 文本自相矛盾，模型按错的数量渲人）。

### 渲前机械判据

```
node scripts/prescan-dangling-ref.mjs <shots.json>
node scripts/prescan-dangling-ref.mjs --selftest
```

`[D]` 方位参照集合词（高）/ `[D2]` 集合词作动作主语（中）/ `[D3]` 复数代词作参照（中）/
`[N]` 数量与 Cast 矛盾（高）。

## 无台词镜的闭口约束：集合句不够，要个体级 + 静态锚点 + 拉远景别

无台词镜里写 `every mouth in this frame is closed, nobody is speaking and nobody is shouting`
**不足以保证全程闭嘴**。《我们家超吵》E02-07 v7 已在动作段写死这句与
`his jaw clamped shut and his lips pressed into a tight line`，
脸部放大带仍在 **f112—f148 张嘴**（f136/f144 露齿）；
而 v6（65mm 中景）全程闭口 ✅ → 是**推近过程中模型自行「表演」**，
集合级闭口句在长时间轴上会被稀释，脸越推近越显眼。

### 三管齐下

1. **景别拉远 + 深焦**：`Medium wide shot, eye level, 35mm lens, deep focus`（同 E02-03 / E03-07 / E04-09）。
2. **静态锚点**：`holding a completely still frozen pose like a statue for the whole shot`。
3. **个体级 + 时间域的唇线约束**：

   ```
   his jaw clamped shut and his lips sealed together in a tight line that does not move at all
   from the first frame to the last frame
   his lips never part and no mouth in this frame ever opens
   ```

### 验收

**整帧带缩到 0.16 判不了嘴型** —— 必须用**脸部放大带**（每 4—8 帧一格、原分辨率）逐格看嘴。
抽帧时间点选错会把「有缺陷」看成「没问题」。详见 **references/incidents.md 2.24**。

## 镜头锁死：Camera 行必须显式写死，否则模型自己改构图

`Camera:` 行只写景别 / 机位 / 焦段 / 景深 **不够**。
H3 会自发**推近、变焦、改亮度**；构图一变，人物的表演就跟着变
（嘴张开、头抬起、表情夸张、卡通符号）。

### 症状：漂移时段每次都不同

《我们家超吵》E02-07 同一条 act（35mm 深焦 + 静态雕像 + 个体级时间域唇线）：

| 版本 | 张嘴时段 | 伴随现象 |
|---|---|---|
| v7 | f112—f148（中段，露齿） | 推近中脸变大，口型更显眼 |
| v8 | f205—f239（末尾） | f200 后画面明显变亮 |

两次**漂移时段不同** → 不是「推近」这一个原因，而是**镜头没钉死**这一类原因。

### 更严重的形态：跳机位（场景地理都变了）

E02-01 没写 locked-off，10 秒里换了 4 个取景：

| 帧 | 取景 |
|---|---|
| f000 | 越过妈妈的过肩中景 |
| f060 | 窗边空镜 |
| f120 | 侧面近景（脸占满，嘴大张） |
| f239 | 回到中景 |

**跳机位比推近更致命**：推近只改画面大小，跳机位改的是**场景地理**，
观众会以为换了一场戏。人物表演也跟着变（f120 爸爸嘴大张露齿）。

### 写法

```
Camera: Medium wide shot, eye level, 35mm lens, deep focus, <主体描述>;
the camera is completely locked off and never moves or zooms at any time,
the framing and the lighting stay identical in every single frame
```

- `Framing:` 行只是粗分类，**约束不了运动**；必须写在 `Camera:` 行里。
- 镜头上写死之后，才谈得上「静态锚点 + 个体级时间域闭口」这三管齐下。

### 同源：禁卡通符号

角色做出戏剧性动作时，H3 会给他加**卡通化特效符号**（E02-04 v3：站起来的爸爸头顶一圈
**黄色「震惊」放射线**）。这类符号在写实场景里非常刺眼，且与「不写情绪词」的红线同源：

```
there is no cartoon effect, no ray of light, no emphasis mark,
no stress line and no graphic symbol anywhere around him
```

### 同源：姿态写具体才被执行

E02-04 v3 的 `his head bowed as he looks down at his own hands` **没被执行**（渲成仰头瞪眼）。
改成更具体、身体部位明确的写法：

```
his shoulders drawn in and his chin tucked down toward his chest,
his eyes staying on his own hands on the chair back
```

详见 **references/incidents.md 2.26**。

## 手势 / 道具名会被渲染成实物：比形状用手写「指型」

H3 的先验里 `scissors` / `paper` / `knife` 是**实物名词**。
「用手比一个形状」如果直接写道具名，模型会真的给你一把剪刀。

### 症状

《我们家超吵》E02-01 v1 动作段写
`rock paper scissors gesture, the man showing scissors and the woman showing paper`
→ f120 渲成**妈妈递过来一张纸、爸爸拿着一把真剪刀在剪纸**：
手势没了，物件多了，还凭空多出一段动作戏。

### 写法

```
the man shows a V shape made of two spread fingers and the woman shows an open flat palm
with the fingers spread flat, these are finger gestures only and there is no object in either hand
```

- **指型描述**（V 形 / 摊开的手掌 / 握拳 / 竖起拇指）替代理具名。
- 再补一句 **`there is no object in either hand`**，把「手上有东西」这条先验一起堵掉。
- 「OK」「胜利」「六」这类手势同理：**别写符号名，写手型**。
- 手指数量也给死（`two spread fingers` 而不是 `scissors`），否则模型会自己编。

## 画面内文字：道具会自造 UI 与伪文字

H3 会给画面里的道具**自造界面与伪文字**：

- 手机屏上自造直播 UI（大数字 + 小字 + 彩色圆按钮）—— 手机**不在 refs 里**时最严重（E03-06）。
- 墙上的公告栏写成乱码笔画（E02-07 v7）。
- 书封面乱码（E04-03）。

### 写法

1. 道具**不在 refs 里就不要让它带界面**，或让它**背面朝镜头**：

   ```
   the phone in her hand is turned with its plain dark back facing the camera
   so that its screen is never visible at all
   ```

2. 全画面禁字：

   ```
   there is no writing, no number, no letter, no icon, no logo, no caption
   and no text of any kind anywhere in this frame
   ```

3. 书 / 黑板 / 墙面这类**大片平面**：

   ```
   a plain clean surface with no writing, no numbers, no letters, no symbols and no drawings on it
   ```

### 判据

`verify-episode.mjs` 的「画面内大字/数字牌」会**误报**（深色手机背面被判成数字牌）；
`panel-scan-ep.py` 的白块判据会**误报**（白墙 + 发光灯环）。
**告警必须裁图放大目视定性** —— 真缺陷（E03-06 的手机数字）和误报长得很像。
详见 **references/incidents.md 2.25**。

## 承载文字的表面：书本 / 书脊 / 封面 / 公告栏（"no writing" 对它无效）

**实测结论：上面第 2、3 条写法对「书」无效（3/3 失败）。**

| 镜 | 提示词写了 | 模型渲出来 |
|---|---|---|
| E04-01 | `every book spine on the shelf is blank with no writing on it` | 书架满屏成排伪中文 `科秋学肝`/`数圆数`/`数中中数片`/`学利数数日` |
| E04-02 | `the exam drill book cover shows nothing but a plain surface with no writing, no characters and no numbers on it` | 书封大字 `教中L数学` + 一行小字 |
| E04-03 | 同上 | 左侧书脊伪中文 |

不是抄参考图（道具卡是纯红封面无字、场景卡的书架书脊也干净）→ **模型自造的先验**：
中文场景 + 书 = 必有中文书名；书封朝镜头 = 必有封面标题。

### 处置（按优先级）

1. **让承载文字的表面不进画**（唯一可靠手段）：
   - 书架 → 换成低柜/电视柜/空墙，或把镜头转到书架的反面；
   - 书封 → `he holds the book closed with its plain red back cover facing the camera and the front cover turned away`；
   - 公告栏 / 黑板 / 试卷 → 出画。

   ```
   there is no bookshelf, no shelf, no books standing on a shelf and no book cover
   facing the camera anywhere in this frame
   ```

2. **后期定点抹除**（局部成排时可行）：
   `_work/erase-region.py <in.mp4> <out.mp4> <x> <y> <w> <h> [--radius 8]`
   矩形 inpaint，保留音轨、H.264 输出（与 ComfyUI 直出片同编码，concat 才不会失败）。
   **书脊区域在多数镜里是静止的**（E04-01 的 f0/f120/f239 三帧书脊完全对齐）→ 固定矩形即可。
   矩形要压在**单个书脊**上，别跨到相邻书脊；inpaint 只救「局部、成排」，满屏大字会糊成一团。

3. "no writing" 句子**照写**，但只当加分项，不能当保证。

### ★ 第二条可靠路径：小到读不出来（E02-09 v2 实测）

「让承载文字的表面不进画」是最可靠的手段，但**不是唯一出路**。
实测（ep02 E02-09 的钞票）：**道具卡绑对了、措辞也对**，模型仍然自造伪文字 ——

| 版本 | 道具卡 | 钞票在画面里 | 结果 |
|---|---|---|---|
| v1 | **没绑** | 占满画面、正对镜头 | 乱码汉字两行 + 实心黑方块 + 倒着的 50 |
| v2 | 绑了 `prop_现金` | 85mm 特写、正对镜头 | **换成拉丁伪文字**（6 倍放大可见字母串） |
| 对照 E04-01 / E04-03 / E04-09 | 绑了 `prop_现金` | 小 / 斜 / 只露边 | **干净**（毛 portrait + 数字 + 钞带） |

根因：**卡上被清洗掉的那块文字，模型会自己补出来。** 现金卡清洗时把「中国人民银行」填平了，
卡上只剩毛 portrait + 数字 + 国徽 + 钞带；钞票一旦占满画面近距离正面呈现，
模型必须把缺失的那块补出来，**补出来必然是乱码**（这回是拉丁字母）。
模型只可靠地复制**卡上真实存在**的东西；卡上缺失、又被要求正面呈现的部分，它会当场编。
→ 所以除了「不进画」，第二条路是：**让这个表面在画面里小到读不出来**
（几十像素的印刷只是一团糊，和 E04-03 地上的钞票效果一样）。
做法：景别拉远（85mm 特写 → 50mm 中景）+ 主体退到画面下缘 + `Focus` 让它虚焦。

### ★ 定性口径：可读乱码 = 缺陷；失焦的书写纹理 = 可接受

同一类「画面里有字」要分两档，否则要么放过真缺陷、要么把好片子当废片重渲：

| 观感 | 判定 | 实例 |
|---|---|---|
| 放大后**能读出字形**（真汉字、拉丁字母串、数字、实心方块） | **缺陷，必重渲** | E04-01 书架 `科秋学肝`；E02-09 钞票的字母串；E04-09 书架 `SLIDE LEATHER` |
| 放大后只有**灰糊笔画**，读不出任何字符，形状像失焦的书写 | **可接受** | E02-06 作文纸的页眉与正文行；E02-05 墙上虚焦公告栏；E04-01 v2 钞票上的淡印 |

判据：把该表面**裁剪放大 4—8 倍**再看。读不出字符 → 放过；读得出字符 → 缺陷。

**★ 先量「交付尺度下的尺寸」，再决定要不要放大看**（E04-04 / E04-05 校准）：

| 步骤 | 做法 |
|---|---|
| 1 | 量那行「字」在**交付帧**（1184×672）里的**高度**与**总长度** |
| 2 | 高度 **< 10px** 或总长 **< 80px** → 观众看不见字形，**直接放过**（不必放大） |
| 3 | 高度 ≥ 10px **且** 总长 ≥ 80px → 裁剪放大 4—8 倍看字形：读得出字符 = 缺陷，读不出 = 可接受 |

对照实例：
- **E02-09 v2**（缺陷）：钞票占满画面，伪文字串高约 30px、长约 200px → 放大后读得出拉丁字母 → 缺陷。
- **E04-04 / E04-05**（可接受）：同一张钞票卡渲出的细字行高约 6px、长约 40—50px →
  放大后仍是读不出字符的糊笔画 → 放过。
- 差别不在「有没有字」，在**交付尺度下这行字有多大**。
  同一条口径因此能对「一张占满画面的钞票」和「一小把钞票」给出确定答案。

### 验收

现有两档文字检测对这一类**结构性漏检**（黄字灰度 <245 过不了亮度闸；竖排字 h>62 / w<45
过不了形状闸）→ ep04 曾整集验收「全部通过」而画面满屏伪中文。
**凡是书架 / 书封 / 黑板 / 公告栏 / 试卷 / 包装 / 标签入画的镜，必须逐镜目视复核。**
详见 **references/incidents.md 2.29 / 2.30** 与 **references/verification.md「盲区矩阵」**。

## 无台词镜的主体朝向：让嘴型不可读，而不是让模型闭嘴

H3 的 Ref2VA 在**看得见的人脸**上总会生成说话类口型，负面约束压不住。
E02-07 v7→v9 连上三套配方（定格雕像 + 个体级颌锁+唇封 + 整句时间域闭口 + 「没人说话」
+ 35mm 深焦 + 镜头锁死 + 无第二人）全部失败，v9 的脸部放大带 60 格里约 40 格仍在张嘴。

### 写法

① **背影**（脸彻底不入画）：

```
seen entirely from behind, the back of his head and the back of his shoulders
and the back of his green checked shirt facing the camera,
his face turned completely away from the camera and never visible at any moment of this shot
```

② **远景**（脸小到不可读）：

```
Wide shot from the back of the empty classroom, 24mm lens, deep focus,
the man standing small and alone far away in the corner by the tall windows
```

③ **换主体**：手部特写 / 道具特写，主体不含脸。

④ 画面里若有**别人**（E02-04 周围一圈家长），把旁听者也写成沉默不笑：

```
the parents around him have turned to look at him and keep silent,
their faces calm and unsmiling, every one of them with their own lips pressed together
```

⑤ 有动作的镜要写成「**动作之后定格**」，否则模型会把动作当成「在说话」：

```
and once he is on his feet he stops moving completely
and holds this bent posture frozen like a statue for the whole shot, not shifting at all
```

### 验收

脸可读的镜**必须**用脸部放大带判嘴型（整帧带缩到 0.16 判不了）；
脸不可读的镜用整帧带确认「画面里确实没有可读的脸」。
详见 **references/incidents.md 2.28**。

## 多人同框：通用约束不够，必须在 act 段写具体约束

`Layout`（禁拼版 + 禁拓扑）与 `Cast`（肯定式人数）是**通用约束**，能挡住大部分复制，
但对下面两类触发器**实测无效**，必须把约束写进 `act` 段（逐镜写，不靠 builder 通用句）。

### 触发器 A：三人以上同框 + 相同表情 + 脸占满画面 → 复制出第 N+1 个人

《我们家超吵》E03-07（爸爸+儿子+妈妈看手机）连渲两版都渲出**第四个人**（第二个儿子）：

| 要素 | 失败版 | 本次改法 |
|---|---|---|
| 站位 | `all crowd shoulder to shoulder` | 左/中/右分开站，`clear empty space between them` |
| 表情 | `identical astonished wide-eyed expressions` | 去掉 identical，各自单独描述 |
| 景别 | `Close-up … the three faces filling the frame` | `Medium shot, 50mm, deep focus` |
| Focus | `locked on the three astonished faces` | `locked on the phone screen in the middle of the frame` |
| 唯一性 | 只有 Layout / Cast 通用句 | act 内显式 `no second man, no second boy, no second woman` |

**三个致命要素要同时拆掉：拥挤站位 + 相同表情 + 大特写把脸填满画面。**
`Focus` 锁在「几张脸 / 几个人」上等于叫模型把脸画满画面，是最强的复制放大器 ——
Focus 要锁在道具或物体上。

### 触发器 B：带高辨识度服装的人 + 另一个人 → 画面边缘多出「无头躯干」

《我们家超吵》E04-09（妈妈穿白围裙 + 儿子看钱）连渲两版都在**右缘多出一个没有头的白围裙躯干**。
`Layout` 里已经写了 `no headless body`，仍然无效 —— 模型把「白围裙」当成一块
可以贴到画面边缘的**服装色块**，而不是一个人。

act 段逐条写：

- 服装只有一件、穿在谁身上：`exactly one white apron in this frame and it is worn by the woman herself`
- 画面两侧边缘是空的：`the left edge and the right edge of the frame are empty living room wall with nothing standing in them`
- 没有半身/无头躯体：`no partial figure and no body without a head at either edge of the frame`
- 人物完整入画不裁切：`both of them are fully inside the frame from the top of the head to the waist and never cropped`

### 通用写法：服装单品唯一性

画面里出现**高辨识度单品**（白围裙 / 红围巾 / 绿格子衬衫 / 黑假发 / 校服）时，
在 act 段加一句「这件单品只有一件、穿在谁身上」：

```
there is exactly one white apron in this frame and it is worn by the mother herself;
there is exactly one red scarf in this frame and it is worn by the schoolboy himself.
```

围裙/围巾/格子衬衫是高风险单品 —— 颜色面积大、轮廓独特，模型最容易把它们单独复制一份贴到画面边缘。

### 铁律

1. **通用约束（Layout / Cast）+ 具体约束（act 段）两层都要写**；只写通用约束，实测会漏。
2. **人多 + 相同表情 + 大特写 = 必复制**，三者不能同框。
3. **Focus 不要锁在「人脸 / 几个人」上**，锁在道具或物体上。
4. **写服装单品唯一性**；**写画面边缘是空的**。
5. 复制类缺陷**只能目视复核**，数值判据抓不到（见 references/verification.md）。
6. **提交前先静态扫一遍**：`node scripts/prescan-duplicate.mjs <shots.json>`
   （多人同框镜里「没钉唯一性 / Focus 锁人脸 / 高辨识度单品没钉只有一件 / 三人相同表情」逐条报出并给加固句；
   `--selftest` 自检）。这些缺陷渲染后只能靠目视发现，渲完才发现就是白烧一轮 GPU。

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

## 运镜（官方三维度）

MiniMax 官方 H3 指南规定：一个完整运镜表达 = **运动类型 × 幅度 × 速度**，
写成自然英文动作句，**不要**堆成标签列表。官方原句：

```
The camera pushes in with small amplitude at slow speed toward the folded letter in her hands.
The camera pans right with large amplitude at fast speed, revealing the open doorway.
The camera holds a static shot as the runner exits the frame.
```

官方运动类型共 13 类（`Zoom In/Out`、`Push In/Out`、`Pan Left/Right`、`Truck Left/Right`、
`Tilt Up/Down`、`Pedestal Up/Down`、`Arc Shot`、`Tracking Shot`、`Static Shot`、
`Shake Slightly/Strongly`、`POV`、`Roll Clockwise/Counterclockwise`），
幅度 `with small/large amplitude`，速度 `at slow/fast speed`。

三条硬规则：

1. **一镜一运动**。多个运动用 `then` 串起来会被 H3 自己切成多镜。
2. **多角色同框镜默认 `Static Shot`**（本项目 accidents 1.2 / 1.3 都出在多角色同框镜）。
3. **`Camera stability: stable.` 与运镜行互斥**。

按叙事功能选型、光线词库、以及实战选型样例见 **references/camera-light.md**。

## 光线

**硬约束：光线不能和场景参考图打架。**
`Reference binding` 已写死 "the environment and the lighting follow <Picture N>"——
场景图里的光就是成片的光。`Lighting:` 行只能**强化场景图已有的光**，
不能改色温、不能换光源种类，否则模型要么忽略场景图、要么渲出两个光源。

写法是「光源 + 方向 + 质感 + 落点」，不是形容词堆：

```
one warm under-cabinet strip light pooling on the counter, the rest of the kitchen falling into soft shadow
```

场景类型 → 光线词库见 **references/camera-light.md**。

## 非画内配乐（non-diegetic music）

官方 H3 提示词有独立的 `non_diegetic_music` 段（只观众听得见的背景音乐），写法要求：
**1—3 句英文，只写配器 / 速度 / 节奏 / 动态变化，不写抽象情绪词**，无配乐写 `N/A`。

```
non_diegetic_music: Sparse piano notes at a slow tempo, joined by sustained low strings that gradually increase in volume before fading out.
```

**本管线不走提示词路线，配乐在后期混。** 理由、混音规范、人声清晰度判据见
**references/bgm.md**。`Ambience:` 行管的是画内环境音，和非画内配乐是两回事，别混。

## 无台词镜：不给模型任何「要出声」的线索

定场 / 反应 / 环境音镜也要写完整的 `act` + `Ambience`，只是不写 `<d>`。

**硬规则（我们家超吵 2026-12-05 实测踩出来的）：无台词镜的 `Ambience` 里不出现任何
人声类声音，动作段也不出现「张嘴/说话」类描述。**

| 不要写 | 为什么 | 改成 |
|---|---|---|
| `heavy breathing` / `heavy collective panting` | H3 不会渲染成喘息，会渲染成**无语义呓语** | `their chests heaving and their mouths pressed shut` |
| `a deliberate sigh` / `a confident hum` / `a slow disbelief hum` | 同上，叹气和哼声都变呓语 | 非人声底噪（`a soft scrape of wood`、`a soft clock tick`） |
| `muttered swearing` / `a wave of suppressed laughter` / `someone coughing` | 同上 | 动作感极强的非人声（`a metal squeak, a hammer tap`） |
| `the television muttering` / `the television murmuring on` | 电视里的人声 → 呓语 | `a television glowing silently in the corner` |
| `keeps talking into the phone` / `talks with his hands flying` | 直接给「他在说话」的动作指令 | `begs wordlessly with his hands flying` |
| `his mouth open` / `mouth half open` / `open-mouthed expressions` | 画面嘴张开 + 音频被压 → **观众看到嘴动却没声音** | `his jaw clenched shut` / `his lips pressed shut` / `her lips pressed tight with strain` |
| `a proud beam on his face` / `a wide grin` / `with wide eyes … in shock` | **情绪词会带出「大张嘴」脸型**（比 `mouth open` 更隐蔽）：H3 看到 beam / grin / laugh / wide-eyed / shock / astonished / amazed / delighted / proud smile，就直接给一张张着嘴的笑脸或震惊脸，后半句「嘴闭上」压不住 | 删掉情绪词，只留静态闭嘴状态：`his jaw closed and his lips pressed together in a firm straight line`；要笑就写 `the corners of his mouth lifted a little, his lips closed` |
| `he grins back` / `locked on the proud standing man` | 情绪词不只在动作段 —— **`Focus:` 与 `Eyeline:` 行同样会带出笑脸** | 同样改成只写眉眼与闭嘴唇 |

**★ 第三条硬规则：无台词镜不写情绪词。**
无台词镜的三条硬规则 = ① 不给发声线索（Ambience）② 不写张嘴动作（动作段）
③ **不写情绪词**（动作段 / Focus / Eyeline）。
第 ③ 条最隐蔽：**只扫 `mouth open` 会全漏** —— 情绪词绕过了「张嘴动作」这条规则，
直接让模型给一张大张着嘴的脸（我们家超吵 E02-04 的 `a proud beam on his face`
→ 爸爸起立后连续 6.4 秒嘴大张，见 incidents 2.20）。

**判据**：`scripts/nodlg-voice-scan.mjs <shots.json>` 已经把情绪词表并入
（否定式说法如 `nobody is laughing` 不误报；`--selftest` 全绿）。

**成因链（必须完整理解，否则还会再犯）**：

```
Ambience 写了人声类声音
  → H3 在无 <d> 的镜上生成无语义呓语（实测 4 镜里 3 镜，ASR 转出来是乱码音节）
  → 后期 fix-nodialogue 把呓语压掉，只留环境音底
  → 该镜音频变成 -40～-60dBFS 的房间声
  → 画面上嘴还在动 → 观众听到「嘴动没声音」
```

**为什么不能靠后期救**：原片里根本没有可保留的喘息声 —— 呓语不是喘息，
压掉之后只剩房间声。只能**从画面侧与提示词侧一起解决**（不给发声线索 + 嘴闭上）。

**验收要点**：无台词镜不能只看波形。必须**逐帧看嘴型**：
无台词镜出现明显张嘴/说话口型就是缺陷（数值判据抓不到嘴型，只能目视）。
反过来，有台词镜出现「嘴动但那一段音频是静音」同样是缺陷。
