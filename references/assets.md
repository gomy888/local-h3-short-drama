# 资产图规范：角色卡 / 场景图 / 道具图

三类资产底子完全不同，出图规格也不同。本文件是三个项目实测出来的写法，
新项目直接照抄模板，只改内容。

配套：`references/consistency.md`（资产 ↔ 渲染 ↔ 跨镜的一致性复核）。

## 资产表 schema

`assets-plan.json` 的结构（`pipeline.md` 阶段一）：

```json
{
  "style": "<整部剧统一的画风串>",
  "assets": [
    { "kind": "character|scene|prop",
      "id": "char_王大力",
      "name": "王大力（爸爸）",
      "out": "王大力",
      "positive": "<出图提示词>",
      "neg": "<可选，负面词>" }
  ]
}
```

| 字段 | 作用 | 必填 |
|---|---|---|
| `kind` | `character` / `scene` / `prop`，决定回收目录与 refs 配额 | ✅ |
| `id` | 资产唯一 id，**分镜 `refs` 里引用的就是这个** | ✅ |
| `name` | 人读名（带括号标注关系，如「王大力（爸爸）」） | ✅ |
| `out` | 出图文件名主干，**场景必须是 `<场景id>_xxx`** | ✅ |
| `positive` | 出图提示词 | ✅ |
| `neg` | 负面词。**只在出了事故之后定向加**，不做预防性清单 | 条件 |
| `style`（顶层） | 全剧统一画风串，注入每条 `positive` 末尾 | 推荐 |

> **顶层 `style` 优于每条内联**。小满把画风串逐条内联进 26 条 `positive`，
> 改画风要改 26 处，漏一处就出一张画风不同的图；超吵用顶层 `style` 统一注入，改一处即可。

## 三类资产的底子不一样（别搞混）

| 资产 | 尺寸 | 底 | 构图 |
|---|---|---|---|
| 角色卡 | 1344×768 | **纯白底** | 单人，白底设定图版式 |
| 场景图 | 1344×768 | **完整场景，不是白底** | 广角环境，一镜一空间 |
| 道具图 | 1344×768 | 浅灰 / 浅色底 | 单物，产品式渲染 |

> ⚠️ 旧版文档写「三类都是纯白底」，**这是错的**。
> 场景图必须是一张完整的环境照（厨房就是厨房），白底场景图会让 H3 渲出空背景。
> 白底只用于角色卡；道具图用浅色底即可。

角色卡实测样张：白底 + 左侧半身立绘 + 右侧并排侧脸 / 四分之三侧脸 / 正脸。
**这正是 H3 复刻拼版的诱因**（见 `incidents.md` 1.1）。

## 角色卡出图规范

### 字段顺序（按这个顺序写，漏一项模型就会自己编）

1. 年龄 + 性别 + 族裔：`a 42-year-old Chinese man`
2. 脸型 / 头型：`a slightly plump round face`
3. 眉眼 / 神态：`thick expressive eyebrows`
4. 发型 + 发色：`short black buzz-cut hair`
5. 上装（**颜色 + 花纹 + 款式 + 袖长**）：`a green-and-white checkered short-sleeve button shirt`
6. 下装 + 鞋：`tucked into dark grey casual trousers with a brown belt`
7. 配饰（可选）
8. 体态：`upright spry posture with squared shoulders`
9. 表情：`a broad cheerful toothy smile`
10. 角色定位一句话：`a lovable bumbling father`
11. 版式行（见下）
12. 画风串（顶层 `style` 注入）

### 模板

```
Character design sheet of a {年龄}-year-old Chinese {性别}, {脸型} with {眉眼}, {发型发色}, wearing {上装}, {下装} with {鞋}, {配饰}, {体态}, {表情}, {角色定位}. Front view plus side profile plus three expression studies. Character turnaround on plain white background, 16:9 layout. {style}
```

### 负面词：只在事故之后加

超吵 5 张角色卡**全部不带 `neg`**；小满只有林小满一张带：

```json
"neg": "bare legs, shorts, mini skirt, short skirt, exposed thigh, hot pants, cropped top"
```

原因：小满的林小满下装一度被渲成露腿短裤。**先渲出来看，漏画/走偏了再定向补**，
不要预防性地堆一长串负面词——那会挤掉描述预算，还容易误伤。

### 多视图 vs 单幅：实测事实

| 事实 | 数据 |
|---|---|
| 三个项目的角色卡**全是多视图版式** | 大雍 44 张、小满 5 张、超吵 5 张都是 `Front view plus side profile plus three expression studies` |
| 大雍 909 镜命中拼版 | **7 镜**（当时没有 `Layout:` 行） |
| 超吵 81 镜命中拼版 | **0 镜**（每镜都有 `Layout:` 行） |
| 小满 280 镜（47 镜含 ≥2 角色）命中拼版 | **1 镜**（孤立事件） |

结论：**多视图版式是诱因但不是充分条件，`Layout:` 才是实际防线。**
单幅角色卡（`single figure only, no character sheet, no multi-view`）方向更彻底，
但**本机没有验证过**——两个已跑通项目用的都是多视图 + `Layout:` 双保险。

新项目两条路都行：
- 保守（已验证）：沿用多视图版式 + **每镜必带 `Layout:` 行**
- 彻底（未验证）：改单幅卡片，但 `Layout:` 行照样要带

### ★★ 多视图角色卡还会导致「人物被复制」（2026-12-05 新增，超吵 E04-09 实测）

`Layout:` 行能挡住「画面被复刻成设定表」，但**挡不住「同一个人被画成两个」**：
参考图里同一个角色出现 4—5 次，H3 会照着参考图的数量把人放进画面。

| 镜 | 现象 | 参考图 |
|---|---|---|
| 超吵 E04-09 v4 | **两个一模一样的男孩**（左右各一个）夹着妈妈，Cast 写 2 人 | `char_王一鸣.png` 里男孩出现 5 次 |
| 超吵 E01-07 | 李芸被复制一份 | `char_李芸.png` 里出现 5 次 |
| 超吵 E01-05 | 画面左侧悬着一个「只有头、没有身体」的爸爸后脑勺 | `char_王大力.png` 里出现 4 次 |
| 超吵 E03-07 v2 | 三个人的镜渲出第四个人 | 三张卡合计 14 个人影 |

- **处置（零 GPU 成本，强烈推荐）**：渲前参考图用**单视图**——
  从同一张多视图卡里裁出**中间那个正面全身**视图（同一套美术，不是重新生成，身份不会漂）。
  超吵的做法：`_work\make-singleview-cards.py` 裁出 `资产图\角色卡_单视图\char_*.png`，
  提交脚本优先用单视图目录；ComfyUI `input\` 里已暂存的文件也要一并替换
  （`LoadImage` 在**执行时**读文件，所以已排队的任务也会用上新图，不用重排队列）。
- 多视图版式保留在 `资产图\角色卡\`（它是给人和 identity-grid 用的资产）。
- 单视图的代价：参考图少了侧脸/背面信息，侧脸的还原度可能略降；用正面全身视图可基本抵消。

### 角色短称（`Cast:` 行 / `act` 点名用）

短称 = **服装 + 身份**，**不含名字**：

| id | 短称 |
|---|---|
| char_王大力 | the father in the green-and-white checkered shirt |
| char_李芸 | the mother in the beige home-wear and white apron |
| char_王一鸣 | the schoolboy with the red scarf |
| char_王秀兰 | the grandmother in the bright red track jacket |
| char_王老师 | the teacher in the pink blouse and grey cardigan |

规则：

- **必须含识别性最强的服装特征**：绿白格子衫 ✅，绿衫 ❌（E01-04 的父亲就是被渲成「绿衫白围裙」的陌生男人）。
- **不能是裸指代**：`the man` / `the woman` / `the boy` ❌——裸指代会诱发 H3 复制角色（`incidents.md` 1.3）。
- **不能带画外信息**：短称描述的是画面里那个人的可见特征。

### 一个角色多套衣服 / 多年龄段

拆成**多张角色卡**（`char_王大力_家居` / `char_王大力_西装`），各出一张图，refs 按镜选。
短称必须能区分：`the father in the green-and-white checkered shirt` vs `the father in the navy suit`。

不拆卡、只在提示词里改服装 → H3 会漂回角色卡那一套：
**绑了卡，模型倾向照卡走；不绑卡，模型只能凭空编。**两头都不对，拆卡是正解。

## 场景图出图规范

### 场景按「空间」出，不按「镜」出

超吵 9 集 81 镜只用了 **5 张**场景图（客厅 / 厨房 / 公园 / 教室 / 卧室）。
一个空间一张图，几十集复用同一张，是这套管线省时间的关键。

### 变体拆分判据

| 情况 | 拆不拆 |
|---|---|
| 同一空间、不同时间段（客厅白天 vs 客厅夜晚） | **拆**，光线变了模型会继承 |
| 同一空间、只换了陈设位置 | 不拆 |
| 同一空间、换了一个房间（厨房 vs 卧室） | 拆，这本来就是另一个场景 |

### 模板

```
{空间类型} + {整体氛围/时间} + {主要陈设 3-5 件，各带颜色与材质} + {光线来源与方向} + {空间纵深线索} + {风格行}
```

超吵 S02 实例：

```
A small bright modern Chinese home kitchen late at night, one warm under-cabinet strip light over a stainless steel counter, a white refrigerator with its door slightly ajar and a soft glow inside, a gas stove with a pot on it, a tiled backsplash, a window showing dark blue night outside, a kettle and a jar of snacks on the counter. Cinematic interior, {style}
```

要点：

- **主要陈设要写进提示词**，因为 H3 会忠实继承它们，甚至把它们当成主体。
  小满的场景图里画了「右下角一个打电话的男人」，成片里就真的冒出一个电话男。
- **光线要写来源和方向**（`warm golden light from a modern ceiling lamp`），
  不写方向的话模型会给一个默认平光，和后面的 gamma 标定全对不上。
- **禁拼版**：不要做「主图 + 顶部亮条 + 左下卧室格」这种格子版式，模型会跟着格子走
  （提示词写剧场观众席，模型渲出卧室）。
- **暗场景要实测**：`measure-bright.py` 量场景图本身。小满 S01 整图 mean 26.6 / 中位 18，
  渲染忠实继承 → 后期被迫加 `eq=gamma=1.8`。**场景图暗，债记在后期链上。**
- **命名必须是 `<场景id>_xxx`**：`S02_家里厨房.png`。
  `submit-video.mjs` 按 `f.startsWith(sid + '_')` 前缀匹配，改名前缀就匹配不到。

## 道具图出图规范

### 什么时候**要**单独出道具图

- 道具是镜头焦点或需要特写
- 形状 / 材质 / 颜色需要精确（观众能认出是同一个东西）
- 剧情靠它推动（手机、假发、现金、试卷）

### 什么时候**不要**

- **纯背景陈设**：厨房里的锅、水壶、零食罐已经画在场景图里了，
  再单独出一张道具图 = H3 同时拿到两张互相冲突的参考（场景图里的锅 vs 道具图里的锅），
  反而多一份不确定性。

### 模板

```
{物品} + {颜色 + 材质 + 形制细节} + {状态/摆放} + Product-style 3D render on a plain light background. {style}
```

超吵 泡面碗实例：

```
An instant noodle bowl on a kitchen counter, a red-and-white striped paper bowl with a round dried noodle cake resting on the lifted lid, a pair of wooden chopsticks lying beside it. Product-style 3D render on a plain light background. {style}
```

### 每张道具图必带负面词

超吵 16 张道具图**全部**带同一条：

```json
"neg": "hands, fingers, palm, people, characters, busy background"
```

理由：带手、带人的道具图会被 H3 复刻出画面里多出来的手或人。

### 道具在提示词里的两种写法

| 情形 | 写法 |
|---|---|
| 静置（桌上、地上、架子上） | 只绑道具图 + 提示词写清位置：`a bowl of instant noodles on the counter` |
| 手持 | 绑道具图 + **必须写清哪只手、什么动作**：`the bowl clutched to his chest`、`the phone in his right hand` |

只写道具名不管，H3 会把它糊在手上、换掉、或让道具凭空消失。

### 配额与位置

- 道具 ≤2 张 / 镜，角色 ≤4 张 / 镜，场景恰好 1 张且恒在最后，总数 ≤9（`prompt-spec.md`）。
- refs 归一化顺序恒为 **角色 → 道具 → 场景**，这样 `<Picture N>` 编号在同镜内稳定。

## 改一处，必须同步四处

角色换了衣服 / 发型，下面四个地方**全部**要改，否则同一角色在片里会有两张脸：

| # | 位置 | 改法 |
|---|---|---|
| 1 | 角色卡 `positive` | `assets-plan.json` 里改描述 |
| 2 | builder 里的**短称映射表** | 短称里的服装特征词必须跟着改 |
| 3 | `Cast:` 行 | 由 builder 按短称自动生成 —— **改完必须重跑 builder** |
| 4 | `act` 段的逐个点名 | 同一镜里点名用的是短称；`eye` / `focus` 行不能留裸指代 |

改完自查：

```bash
# 角色卡里写的服装词，和短称映射表里的是否一致
grep -n "绿白\|green-and-white" assets-plan.json build-wjm.mjs
# 该角色在所有镜里的短称出现处
grep -rn "the father in the" shots/
```

第 4 条最容易被忽略：`act` 段和 `eye` / `focus` 行里经常还留着上一版的服装描述或裸指代
（E01-07 的 `eye` 曾写 `then at the man`，而那一镜根本没有男人）。
