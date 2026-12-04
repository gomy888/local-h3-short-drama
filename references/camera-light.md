# 运镜与光线：按叙事功能选型

每个镜头的「怎么拍」不是审美偏好，是**叙事决策**。本文件给的是选型依据，不是灵感清单。

来源与可信度（每条规则都标了出处）：

- **运镜词表** = MiniMax 官方 H3 提示词指南（`MiniMax-AI/MiniMax-H3` 仓库
  `skills/h3-prompt-writing/references/base-en.txt` §4.3）的**官方枚举**，逐字沿用。
- **光线词库** = 电影摄影通用词汇。**H3 官方没有枚举光线词**，官方只要求镜头描述里写清
  「environment and lighting」。所以词库是行业共识，不是模型规范。
- **选型决策表** = 本 skill 整理的叙事决策层，**不是官方内容**。

---

## 一、官方运镜三维度：运动类型 × 幅度 × 速度

一个完整的运镜表达有三个维度：**运动类型**（相机怎么动）、**幅度**（构图变化多大）、
**速度**（这个变化多快）。官方明确：**幅度和速度只在有意义时才写**，中幅度与常速通常省略。

### 运动类型（官方 13 类）

| 官方写法 | 中文 | 机身 / 镜头动作 | 典型叙事功能 |
|---|---|---|---|
| `Zoom In` / `Zoom Out` | 变焦推 / 拉 | 机身不动，变焦距 | 强调细节、情绪压缩。**透视不变**，空间感不会变 |
| `Push In` / `Pull Out` | 推轨 / 拉轨 | 机身前后移动 | 逼近＝施压聚焦；拉远＝揭示环境、收束 |
| `Pan Left` / `Pan Right` | 摇摄 | 机身不动，镜头水平枢轴 | 跟随视线、揭示画外 |
| `Truck Left` / `Truck Right` | 平移 | 机身水平平移 | 平行叙事、伴随运动 |
| `Tilt Up` / `Tilt Down` | 俯仰 | 机身不动，镜头垂直枢轴 | 展示高度、连接地面与天空 |
| `Pedestal Up` / `Pedestal Down` | 升降 | 整机垂直升降 | 改变视高（显权威 / 显渺小） |
| `Arc Shot` | 环绕 | 绕主体走弧线 | 展示关系、仪式感 |
| `Tracking Shot` | 跟拍 | 跟随运动主体 | 跟住行走 / 奔跑的人 |
| `Static Shot` | 固定 | 完全不动 | **对话戏的默认**；让表演承担画面 |
| `Shake Slightly` / `Shake Strongly` | 轻微 / 强抖 | 手持震动 | 紧张、慌乱、撞击 |
| `POV` | 主观 | 角色视点 | 代入、惊吓 |
| `Roll Clockwise` / `Roll Counterclockwise` | 滚转 | 绕光轴滚 | 失控、眩晕 |

### 幅度与速度

| 维度 | 官方写法 | 用法 |
|---|---|---|
| 幅度 | `with small amplitude` / `with large amplitude` | 中幅度省略 |
| 速度 | `at slow speed` / `at fast speed` | 常速省略 |

### 写法：自然英文动作句，不要堆标签

官方原句：

```
The camera pushes in with small amplitude at slow speed toward the folded letter in her hands.
The camera pans right with large amplitude at fast speed, revealing the open doorway.
The camera holds a static shot as the runner exits the frame.
```

要点：

1. **写成句子，不写成标签列表**。官方明确要求运镜是镜头里的自然英文动作。
2. **一镜一运动**。H3 原生会规划多镜，把多个运动用 `then` / `and` 串起来会被切成多个镜头
   （官方说明 + 第三方实测：三个用 then 串起来的运动 → 三个镜头）。
3. **幅度宁小勿大**。10 秒单镜里大幅度运动容易在运动过程中丢失人物身份。
4. **运动写进镜头描述句**。本管线用独立的 `Camera movement:` 行承载，与 `Camera:` 行分工：
   `Camera:` 写景别/机位/焦段/景深（静态参数），`Camera movement:` 写这一镜的运动。

### 与 `Camera stability: stable.` 互斥

本管线现有提示词末尾固定一行 `Camera stability: stable.`（锁定机位）。
**有运镜的镜不能同时写这一行**，两者直接矛盾。

---

## 二、叙事功能 → 运镜选型表

**这一层是叙事决策，不是官方枚举。** 从上往下选，先定功能再定运动。

| 叙事功能 | 首选运镜 | 幅度 / 速度 | 为什么 | 别用 |
|---|---|---|---|---|
| 建立空间 / 开场 | `Static Shot` 或 `Pan`/`Truck` | small / slow | 先让观众认地形 | `Push In`（还没建立就逼近） |
| 跟随人物移动 | `Tracking Shot` | medium / medium | 人一直在画面里 | `Zoom`（镜头不跟，人会出画） |
| 揭示画外信息 | `Pan` / `Tilt` | small / slow→fast | 摇出「发现」的东西 | `Arc Shot`（幅度大且绕，毁掉单点揭示） |
| 对话 / 情绪特写 | `Static Shot` | — | 对话戏让表演承担画面 | 任何运动（见下方硬规则） |
| 施压 / 逼近 | `Push In` | small / slow | 缓慢逼近比快推更有压迫感 | `Push In` at fast speed（像剪辑不像情绪） |
| 情绪松脱 / 收束 | `Pull Out` | small / slow | 把人放回环境里 | `Roll` |
| 揭示空间规模 | `Truck` / `Pedestal Up` | medium / slow | 横向或升高把规模说出来 | `Zoom`（透视不变，规模出不来） |
| 喜剧突然转折 | `Static Shot`（靠反差） | — | 喜剧靠「不动」和表演的反差 | 大幅度运动（抢戏） |
| 混乱 / 失控 | `Shake Slightly` / `POV` | small | 轻微就够 | `Shake Strongly`（10 秒全程强抖既晕又暴露模型缺陷） |
| 结尾定场 | `Pull Out` / `Static Shot` | small / slow | 收束 | — |

### 本项目的硬规则（来自真实事故）

**多角色同框镜（refs 含 ≥2 个角色）默认 `Static Shot`。**

依据：incidents 1.2（漂浮头部）和 1.3（人物被复制成两个）都发生在**多角色同框**的镜上。
运动会让模型在运动过程中重新组织画面，拓扑风险只会更高。
需要运动的镜 → 优先选**单角色**或**人物运动方向明确**的镜。

---

## 三、光线

### 3.1 硬约束：光线不能和场景参考图打架

`Reference binding` 那一行已经写死了：

```
<Picture N> is the scene reference; the environment and the lighting follow <Picture N>
```

也就是说**场景图里的光就是成片的光**。场景图是暖黄厨房夜灯，你在提示词里写
`cool blue moonlight` 就是和参考图直接矛盾——模型要么忽略场景图，要么渲出两个光源。

**所以：光线描述只能「强化场景图已有的光」，不能「换光」。**

允许的三种写法：

1. 写场景图里**已有**的光，补上方向 / 质感 / 落点
2. 写**人物身上**的光（比场景光更亮或更暗），形成层次
3. 写**有动机的光**（手机屏幕、灶火、霓虹、车灯）——光源在画面里有出处

唯一禁止：

- ❌ 改变场景的整体色温或光源种类

### 3.2 场景类型 → 光线词库

> 行业通用词库，**非 H3 官方枚举**。H3 官方只要求镜头描述里写清 environment and lighting。

**室内 · 夜晚**
```
one warm under-cabinet strip light pooling on the counter, the rest of the kitchen falling into soft shadow
a single warm ceiling lamp casting a soft pool of light
cold refrigerator light rimming his cheek against the warm counter light behind him
deep shadows with a gentle falloff, low overall level
```

**室内 · 白天**
```
soft daylight through a window from the left, gentle and even
bright and even, no harsh shadows
warm afternoon sunlight falling across the table
```

**清晨 / 黄昏**
```
soft golden sunrise light breaking through light morning mist
warm golden hour light with long soft shadows
the amber glow of dusk fading into blue
```

**阴天 / 户外**
```
flat overcast daylight, soft shadows, cool and even
dappled sunlight through leafy branches
clear blue sky bounce light
```

**舞台 / 演出**
```
a single warm follow spotlight pooling on the stage
deep shadows and rich contrast in a darkened auditorium
a cool frontal wash with a warm backlight rim
```

**教室 / 办公**
```
bright and even classroom lighting from tall windows
cool fluorescent ceiling light, slightly green
soft daylight and clean neutral white balance
```

**公园 / 街道**
```
early morning mist with soft golden light
street lamp glow at night with wet asphalt reflections
dappled morning light through the trees
```

### 3.3 写法规则

1. **写「光源 + 方向 + 质感 + 落点」**，不是写形容词堆
   - ❌ `beautiful lighting`
   - ✅ `one warm under-cabinet strip light pooling on the counter, the rest of the kitchen falling into soft shadow`
2. **一镜最多两个主光 + 一个动机光**
3. **不与 `Style:` 行重复**。`Style:` 已经锚了整体色调与照明基调（`soft warm lighting`），
   `Lighting:` 写的是**这一镜的具体光**。全局 vs 局部，不冲突但别抄。
4. **强光 / 逆光 / 剪影默认不用**：会吃掉面部细节，人物一致性更难判，也更难复核。

---

## 四、每镜选型工作流（五步）

1. **读戏**：这一镜在故事里干什么？（建立 / 推进 / 揭示 / 情绪 / 笑点 / 收束）
2. **数人**：refs 里有几个角色？≥2 → `Static Shot`
3. **定运动**：从上表选 1 个运动类型；幅度和速度只在有意义时补
4. **定光**：从词库选 1 个主光 + 落点；**回头核对场景图，确认不冲突**
5. **写进数据**：SHOTS 里加 `move` / `light` 两个字段，builder 自动生成两行

---

## 五、接入 builder（向后兼容）

### 数据侧：`episodes/epNN-data.mjs` 的 SHOTS

```js
{
  n: 3, mod: '第三段', refs: [D, K, NOODLES], note: '...',
  amb: '...', act: '...', d: [],
  cam: 'Medium shot, eye level, 65mm lens, shallow depth of field.',   // 静态参数
  move: 'The camera pushes in with small amplitude at slow speed toward the bowl',  // ← 新增
  light: 'one warm under-cabinet strip light pooling on the counter, the rest of the kitchen falling into soft shadow', // ← 新增
  frame: 'medium', focus: '...', eye: '...',
}
```

### builder 侧：`build-wjm.mjs` 的 `buildPrompt()`

```js
  return [
    binding(s.refs),
    STYLE,
    `Ambience: ${s.amb}`,
    `${s.act}${dlg ? '; ' + dlg : ''}.`,
    LAYOUT,
    cast,
    `Camera: ${s.cam}`,
    s.move ? `Camera movement: ${s.move}.` : '',     // ← 新增
    s.light ? `Lighting: ${s.light}.` : '',          // ← 新增
    `Framing: ${s.frame}.`,
    `Focus: ${s.focus}.`,
    `Eyeline: ${s.eye}.`,
    s.move ? '' : 'Camera stability: stable.',       // ← 与运镜互斥
  ].filter(Boolean).join('\n');
```

**向后兼容保证**：字段缺失 → 两行不生成 → 老镜的提示词**逐字不变**。
这条很重要：改 builder 不会让已经排进 ComfyUI 队列的镜发生变化（队列里的提示词是提交时固化的，
见 incidents 5.3）。

---

## 六、红线

1. **一镜一运动**。不要用 `then` / `and` 串多个运动——H3 会自己切成多镜。
2. **多角色同框镜默认不运动**。
3. **光线不得改变场景图的光**。
4. `Camera stability: stable.` 与运镜行互斥。
5. **幅度宁小勿大**——本项目刚花了三镜（E01-04/05/07）把人物身份修回来，不要在运动中再丢一次。
6. **运动句写英文**；中文只允许出现在 `<d>` 内（台词零改动红线）。

---

## 七、实战选型样例（《我们家超吵》第01集 9 镜）

真实剧本、真实 refs、真实场景图，跑一遍上面的五步工作流。**注意结果：9 镜里只有 3 镜给了运动**——
这很诚实：短剧大部分时间是对话和表演，镜头一动就抢戏。

| 镜 | 叙事功能 | refs 角色数 | 选型 | 运镜行 | 光线行 |
|---|---|---|---|---|---|
| 01 | 建立空间 + 潜行铺垫 | 1 | 跟人 | `The camera tracks alongside him with small amplitude at slow speed` | `the cold refrigerator light rimming his cheek against the warm counter light` |
| 02 | 揭示道具（泡面） | 1 | 聚焦 | `The camera pushes in with small amplitude at slow speed toward the hidden bowl` | `the cold white glow of the open refrigerator door lighting his hands, the rest of the kitchen in deep shadow` |
| 03 | 悬念累积（等待） | 1 | 让表演承担 | `The camera holds a static shot` | `warm light from the overhead lamp catching the steam, the rest of the kitchen falling away into shadow` |
| 04 | 转折（灯亮、妈妈出现） | 2 | **Static（硬规则）** | `The camera holds a static shot` | `a sudden flood of bright warm light from the ceiling flattening the previously shadowed kitchen` |
| 05 | 情绪特写（爸爸僵住） | 2 | **Static（硬规则）** | `The camera holds a static shot` | `harsh overhead light picking out the sweat on his temple against the shadowed doorway` |
| 06 | 喜剧节拍（儿子探头） | 2 | **Static（硬规则）** | `The camera holds a static shot` | `the boy's phone screen casting a cool glow upward onto his face against the warm kitchen light` |
| 07 | 三人同框（曾出人物复制事故） | 3 | **Static（硬规则）** | `The camera holds a static shot` | `warm kitchen light behind the three of them in the doorway` |
| 08 | 换场 + 建立规模 | 1 | 跟跑 | `The camera tracks alongside him with small amplitude at slow speed` | `the low golden sun backlighting the morning mist behind the trees` |
| 09 | 收束 + 喜剧落点 | 2 | **Static（硬规则）** | `The camera holds a static shot` | `morning golden light washing over the whole path` |

从这张表能读出三件事：

1. **5 个镜是 static**，全因为 refs 里有 ≥2 个角色（硬规则）。
2. **运动镜只有 2 个跟拍 + 1 个推近**，都在单人镜、且人物运动方向明确。
3. **光线行写的是 `act` 里没写的部分**——`act` 已经说了「灶台下一条暖光」，
   `Lighting:` 就只补「冰箱冷光勾他的脸」和「其余落进暗部」，不重复、不改光。

> 这张表是**选型示范**，不是"必须这么拍"。换一部戏，选型会完全不同。

---

## 八、验证状态

| 规则 | 依据 | 状态 |
|---|---|---|
| 运镜三维度、13 类运动类型、幅度/速度写法 | MiniMax 官方 `base-en.txt` §4.3 | **官方枚举**，逐字沿用 |
| 一镜一运动；`then` 串会被切成多镜 | MiniMax 官方「原生多镜规划」+ 第三方实测 | 官方行为 + 第三方实测 |
| 运镜写成自然英文句、不堆标签 | MiniMax 官方 `base-en.txt` §4.3 | 官方要求 |
| 多角色同框不运动 | 本项目 incidents 1.2 / 1.3 | 本机事故推导；**「运动 + 多角色」的实际表现未在本机验证** |
| 光线不得与场景图冲突 | 本项目 Reference binding 规则 | 本机规则 |
| 叙事功能 → 运镜决策表 | 本 skill 整理 | **叙事决策层，非官方内容**；需在样片阶段验证 |
| 光线词库 | 电影摄影通用词汇 | **通用词库，非 H3 官方枚举** |
| 幅度宁小勿大 | 经验推导 | 未验证 |

新增任何运镜或光线写法，都要先按 `SKILL.md` 步骤 0 渲一镜样片、逐帧看过再批量提交。
