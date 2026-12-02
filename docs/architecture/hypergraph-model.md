# 超图数据模型：队伍长什么样

**简体中文（权威）** | [English](hypergraph-model.en.md)

> 正式版 · Daedalus · 2026-11-30 · 基于 DeepSeek Harness 0.2.2-rc.5
> 方向问题已全部拍板（docs/product/05）。本文是定稿，不再是“按暂定”。
> 配套：[negotiation-runtime.md](negotiation-runtime.md)（怎么跑）· [contracts.md](contracts.md)（前后端怎么说话）；`persistence-versioning.md` 和 `validate-pantheon.md` 尚在旧工作区，未迁入本仓库。

## 人话摘要（给不懂代码的你）

- **队伍有真相，图纸是它的画法。** 一支队伍是谁、谁把活交给谁、谁在哪个圈里——这些是真相，存在一个地方。图纸只是把真相画出来。你挪一下卡片，队伍不变；你把卡片拖出框，队伍就变了。
- **队伍里有六样东西。** 队员（一位只管一件事的 AI 帮手）；圈（一块地盘，站在里面自动多出一样本事）；圈主（管一个圈的那位）；连线（“把活交给它”，有接着、断开两种状态）；队长（每支队伍一位，包住全队的大框）；批注（钉在队员、线、圈或队长身上的一句话，有“待看 / 在改 / 改好了”）。
- **圈有两种画法，分工是定下来的。** **框**：一个人只在一个框里，那是他所在的组。**环绕圈**：想再加一样本事，就围着画一圈，想加几个加几个。你拖一个框去框住已经有框的人，系统不报错，自动变成环绕圈，还会说一句为什么。从母体继承来的圈是第三种样子：实线加锁，“只能调，不能拆”。
- **角色和队员是两层。** “管项目资料的”是一个角色；A 项目一位、B 项目一位，是两位队员。角色有一份出生模板，队员按模板一位一位生。
- **每根线上写着约定。** “交过去时写明一共几人。”约定会商量着变，每变一次留一份。
- **每位队员身上有“它现在的理解”。** 领导有了新想法，队长把新的理解发给相关的人，每个人自己改自己的，改了什么你看得见。
- **母体是一张只有定义、没有队员的图纸。** 里面放着三样东西：通用能力（会想、画布、工具箱）、收下的教训、共用的 skill。每张项目图纸从母体**继承**：图上的圈记着“我是母体那个圈的实例”。母体改了定义，所有图纸跟着变。项目能调“给谁、给多少”，不能把本事拆掉。
- **画册集是一本册子，一张图纸就是一支队伍。** 图纸之间不直接相连。项目踩的坑，去掉细节回母体；别的项目再从母体继承。

---

## 0. 三条顶层决定

全部细节从这三条来。理由见 `adr/`。

1. **真相在超图，图纸是投影。** 超图是唯一的事实；图纸上的方块、线、框是画法（位置、大小、形状）。画布引擎只管“画得动”。（ADR-003）
2. **队员的话进会话日志，队伍的事进超图。** 队员说了什么、照办了什么，记在工作台的会话日志里（工作台的规矩：日志是唯一事实来源）。队伍怎么组、哪根线断了、商量了几轮——记在超图。两边用编号互相指。（ADR-012）
3. **所有改动走同一条命令流。** 用户批注、队长派活、商量回写、母体推送，都是一条命令，产生一条改动，带版本号。（ADR-007）

---

## 1. 四个层次

```
母体（万神殿）          一张只有定义、没有队员的图纸
   │ 继承 ↓   回流 ↑
画册集                  一本册子，列出所有图纸
   │ 翻到哪张
图纸（一支队伍）         队长 + 队员 + 连线 + 圈 + 批注
   │ 画法
画布上的方块和线         位置、大小、形状。只有这些归画布引擎管
```

| 层 | 它是什么 | 存在哪 |
|---|---|---|
| 母体 | `id = 'mother'` 的图纸。只有定义：通用圈、教训、skill、规矩 | 超图 `sheets` + `lessons` + `skills` |
| 画册集 | 所有图纸的目录和状态摘要。不单独存，从 `sheets` 派生 | — |
| 图纸 | 一支队伍：队长、队员、连线、圈、批注、约定 | 超图 |
| 画法 | 每个元素在画布上的位置、尺寸、形状 | 超图各元素的 `layout` 字段 |

**画法为什么也存进超图**：把队员拖出框是队伍变了（出圈，大改）；把卡片挪一挪是画变了（小改）。两者都走命令流，只有前者让图纸版本升号。

---

## 2. 元素

给 Atlas 的。类型用 TypeScript 的样子写，zod 校验照此声明。

### 2.1 图纸 `Sheet`

```ts
type SheetId = string   // 'mother' 母体；'pantheon' 万神殿团队自己那张；其余随机
type Sheet = {
  id: SheetId
  name: string                  // 「做 PPT」
  purpose: string               // 一句话在干什么
  createdAt: string; updatedAt: string
  version: number               // 每次“大改”+1
  status: 'idle' | 'working' | 'negotiating' | 'needs-you' | 'paused' | 'done' | 'assembling'
  //   assembling：队长空壳期，正在组队
  summary: { working: number; negotiating: number; needsYou: number; freshLessons: number
           ; members: number; domains: number; inherited: number }
  openedAt?: string             // 最近一次打开
  order: number                 // 在册子里的顺序（用户可拖动排）
}
```

| 字段 | 人话 |
|---|---|
| `status` | 这支队伍整体在干什么。底部状态栏那句话从它来 |
| `summary` | 总目录卡片上的几个状态标：几位在干活、几件在商量、要不要你出手、母体有没有新经验、几位队员、几个圈、继承了几个 |

### 2.2 角色 `Role` 与队员 `Node`

**两层。** 角色是模板，队员是实例。

```ts
type Role = {
  id: string; sheetId: SheetId
  name: string                  // 角色名：「管项目资料的」
  duty: string                  // 负责什么，一句话（可带占位：<项目名>）
  charter: string               // 给它的要求：你为什么在、信什么、管什么、不管什么
  bounds: string                // 不做什么
  tools: string[]               // 逻辑工具名白名单
  modelRequest?: ModelRequest
  instances: NodeId[]           // 从这个角色生出来的队员
}
type Node = {
  id: NodeId; sheetId: SheetId
  kind: 'worker' | 'captain' | 'owner'
  roleId?: string               // 从哪个角色生的。队长和圈主没有
  name: string                  // 队员名：「管 A 项目资料的」。2～5 个字为宜（Athena）
  duty: string; charter: string; bounds: string
  requirements: Requirement[]    // 用户跟它说过、它记住的要求（「给它的要求」页签）
  tools: string[]               // 会用的工具（逻辑名）
  modelRequest?: ModelRequest   // 想要哪一档 AI；圈主来定
  sessionId?: string            // 在工作台里的会话编号。没出生时为空
  cwd?: string                  // 工作目录；没写就跟队长的一样
  live: boolean                 // 现在是不是活的
  state: NodeState              // 派生，不由命令直接写
  stateNote: string             // 跟在角标后面那句
  cognition: CognitionEntry[]   // 它现在的理解
  departedAt?: string           // 被请走的时间。30 天内可撤销
  assembling?: boolean          // 队长空壳期：活着但不管人
}
type NodeState = 'idle' | 'working' | 'negotiating' | 'needs-you' | 'fixing' | 'done' | 'paused' | 'queued' | 'waiting-lock'
//   waiting-lock（2026-12-01 加）：这位队员有一件活在排队等锁。和 queued（上游的线断着、活攒着）不是一回事
type Requirement = { text: string; at: string; by: 'user' | 'captain' | 'node'; changeId: string; fresh?: boolean }
type ModelRequest = { tier: 'smart' | 'smarter' | 'fast'; reason: string }   // 「聪明款」「更聪明的」「快款」
```

**`kind` 三种**：

- `worker` 队员；`captain` 队长（一张图纸恰好一位，也是包住全队的那个圈）；`owner` 圈主。
- 队长的圈（`Domain{ id: sheetId + '/captain' }`）和队长节点是一体的：队长“合上”时，这个圈的成员才填满。

**`state` 是派生的**：从这位队员在工作台里的状态、它参与的商量、钉在它身上的批注推出来（见 negotiation-runtime 5.1）。命令不能直接改它，所以图上的角标永远是真相。

**角色 → 队员**：`Role.instances` 列出从它生的队员。孵化时队长按角色派队员，名字用“<角色名>·<实例名>”（W5 定的「Clio·A」）。同一个角色的队员共用一份 `charter`；某位队员的要求多了几句，存在它自己的 `requirements` 里，不改角色。

### 2.3 连线 `Edge`

```ts
type Edge = {
  id: EdgeId; sheetId: SheetId
  from: NodeId; to: NodeId
  state: 'connected' | 'disconnected' | 'cut'
  //   connected     接着：活从这头流到那头
  //   disconnected  先断开：线还在，上游做完的活攒着不丢
  //   cut           一头的人被请走了，线断在原地，等人来接
  contract: ContractVersion
  hoarded: Thing[]              // 先断开时攒着的活（完整内容，不是引用）
  annotations: AnnotationId[]
}
type ContractVersion = {
  what: string                  // 交什么：「整理好的资料」
  terms: string[]               // 交的时候约定：「写明一共几人」「每条带出处」
  version: number
  changedBy: 'user' | 'captain' | 'negotiation' | 'mother'
  changeId: string              // 指回命令流
}
type Thing = { key: string; what: string; detail?: string; from: NodeId; at: string }
```

| 状态 | 人话 | 图上 |
|---|---|---|
| `connected` | 接着 | 线 + 箭头；跑的时候有小圆点流 |
| `disconnected` | 先断开 | 线在，中间留缺口，小标签“先断开了 · 点这里接回”；上游卡片下“攒着 N 件活” |
| `cut` | 一头的人不在了 | 线断在原地，标“出图的 不在了 · 换个人接” |

**“拆掉这根线”** 是删整条 `Edge`（可撤销），和 `disconnected` 不是一回事。用词表里“拆掉”和“先断开”分得很清。

### 2.4 圈 `Domain`、圈主（成员关系在 `Domain.members`）

```ts
type Domain = {
  id: DomainId; sheetId: SheetId
  name: string                  // 「会思考」「会调研」；圈叫“会……/能……/记得住”
  gives: string                 // 圈里的队员多出什么本事（人话）：「会动脑想事情」
  ownerId?: NodeId              // 圈主。没有就是“只配工具，没人分”
  members: Member[]             // 成员关系存在圈里（一次写一张表）；队员那一侧不存，反查靠内存索引
  origin:
    | { kind: 'own' }                                  // 项目自己的圈
    | { kind: 'inherited'; from: MotherDomainId }       // 母体通用圈的实例（整圈继承）
    | { kind: 'derived'; from: MotherDomainId }         // 从母体某个圈长出来，再加自己的部分
  settings: Settings             // 本圈可调的（见 2.8 的范围）
  locked: boolean                // 继承来的：只能调，不能拆
  shape: 'frame' | 'loop'         // 画法：框 / 环绕圈
}
type Member = { nodeId: NodeId; since: string; changeId: string }
```

**画法分工（已定，来自 Athena 的设计语言，我同意）**：

| 画法 | 意思 | 规则 |
|---|---|---|
| **框** `frame` | 一个人只在一个框里——他所在的组 | 每位队员最多在一个 `shape: 'frame'` 的圈里 |
| **环绕圈** `loop` | 再加一样本事，想加几个加几个 | 不限。超过 3 个时只画最近的，其余收进卡片左下角的小彩点（Athena） |
| **继承的圈** | 来自母体 | 实线 + 锁 + 极淡底色。画在最底层。形状按它是框还是环绕圈 |

**用户再拖一个框去框住已经有框的人**：内核不报错，自动把它变成环绕圈（`shape: 'loop'`），并在改动的人话里说明：“「出图的」已经在「做 PPT 队」这个框里了，所以这个新圈画成了环绕圈。”（Athena：“用户永远碰不到‘不允许’”。）这对应命令 `domain.create` 的一条规则。

**圈是超图的超边**：`Domain.members` 是多对多（成员列表在圈里，一位队员可以出现在几个圈的列表里）。画布引擎的父子组只用来画“框”这一种。

**队长是一个圈**：`Domain{ id: '<sheetId>/captain', origin: { kind: 'derived', from: 'mother/lead' } }`，全体队员都是它的成员。它是一个框，而且是这张图纸里**最大的框**——每位队员的“所在的组”首先就是它。项目自己的框画在它里面。这对应宪章“项目管理 agent 同时是一个域，圈住项目的所有成员”。

**三种来历**：`own` 项目自己的；`inherited` 母体通用圈的实例，`from` 指向母体那个；`derived` 在母体某个圈之上长出自己的。本事本身（`gives`、可调项清单）由母体定；`settings` 是本图纸的调法。

### 2.5 批注 `Annotation`（含坑）

```ts
type Anchor =
  | { kind: 'node'; id: NodeId } | { kind: 'edge'; id: EdgeId }
  | { kind: 'domain'; id: DomainId } | { kind: 'captain' }
type Annotation = {
  id: AnnotationId; sheetId: SheetId
  kind: 'note' | 'pit'           // 批注 / 坑
  anchor: Anchor
  text: string                   // 你写的
  pit?: string; fix?: string     // kind: 'pit' 时：踩了什么 / 怎么填的
  author: 'user'; createdAt: string
  status: 'pending' | 'fixing' | 'done' | 'cancelled'         // 批注
        | 'open' | 'filled' | 'returned'                        // 坑
  replies: Reply[]
  changes: ChangeId[]            // 照着这条批注做了哪些改动（看前后、撤销）
  lessonId?: string              // 坑交回母体后对应的 Lesson
}
type Reply = { by: NodeId | 'captain'; at: string; text: string; messageId?: string }
```

| 状态 | 界面上说 |
|---|---|
| `pending` / `fixing` / `done` / `cancelled` | 待看 / 在改 / 改好了 / 算了 |
| `open` / `filled` / `returned` | 踩了 / 填好了 / 已交回母体 |

贴在连线上的批注，两头的人都看到；贴在圈上的，圈主和圈里全体看到；贴在队长上的，队长翻译后发给相关的人。

### 2.6 约定 `Contract`

就是 2.3 的 `contract`。每次变留旧版（旧版在命令流的 `changes` 里）。商量好了，约定的变化是：

```
原：{ what: '资料', terms: [] }
新：{ what: '资料 + 新补的 3 张图', terms: ['交之前先写一页纸：最值得汇报的 3 件事，附原文在哪'] }
```

### 2.7 认知 `CognitionEntry`（“它现在的理解”）

```ts
type CognitionEntry = {
  at: string; because: string     // 「领导更关心 B 的风险」
  changed: string                 // 「风险是第一位的」——队员自己的话
  changeId: string
  scope: 'long-term' | 'this-run'
  undone?: boolean
}
```

队长只发更新单，队员**自己**改自己的理解（它调 `cognition_ack` 时 `changed` 是它自己的话），然后回报。

### 2.8 母体 `Mother`

母体是 `id = 'mother'` 的图纸，**没有队员，不干活**，也不做页面、不进总目录：打开画册第 01 张看到的是万神殿队伍自己那张图纸（编号 `pantheon`），三个圈就画在那一页上，只是投给界面时不写「继承」（ADR-017）。里面只有定义：

```ts
type MotherDomain = {             // 通用能力的定义
  id: string                      // 'mother/llm' 'mother/canvas' 'mother/toolbox' 'mother/lead'
  name: string; gives: string
  adjustable: SettingSpec[]       // 继承后可调的参数，范围由这里定
  lockedGives: string             // 不可动的本事（人话）：「会想」「活在图纸上」
  version: number
}
type SettingSpec = {
  key: string; label: string      // 人话：「这个月的花费上限」「最多商量几轮」
  kind: 'number' | 'choice'
  unit?: string                   // 「元」「轮」
  min?: number; max?: number      // 范围（母体定的上限）
  choices?: { value: string; label: string }[]   // 「聪明款」「更聪明的」
  scope: 'sheet' | 'node'         // 这一项调到整张图纸，还是调到每位队员
}
type Lesson = {                   // 收下的坑和经验
  id: string; pit: string; fix: string
  fromSheet: SheetId              // 最初来自哪支队伍（只是标注）
  adoptedAt: string; version: number
  usedBy: { sheetId: SheetId; how: string }[]
  deprecated?: boolean
}
type Skill = {                    // 母体共用的 skill
  id: string; name: string; description: string
  source: 'host' | 'mother'       // 工作台自带的 / 母体自己的
  version: string
}
type Rule = { id: string; text: string; version: number }   // 规矩：5 轮上限、人话第一……
```

**母体的通用圈（A10 已定）**：

| 圈 | 给什么本事 | 可调的（`adjustable`） | 不可动的 |
|---|---|---|---|
| **大模型管理** `mother/llm` | 会想：用哪个 AI、用多聪明、最多商量几轮、花了多少记账 | 每位队员的 AI 档位（`node` 级）；每件活的商量轮数（`node` 级，上限母体定）；花费上限（`sheet` 级） | 有没有 AI；记账；轮数由内核数 |
| **画布** `mother/canvas` | 活在图纸上：被看见、被点到、接批注、可撤销 | （无可调项） | 在不在图纸上 |
| **工具箱** `mother/toolbox` | 会动手：读文件、写文件、上网查、读网页、用工作台自带的 skill、交出一份文件 | 哪位队员用哪些工具（`node` 级，从母体的工具清单里挑） | 工具清单本身；安全隔离 |

**工具箱第一版的清单（写死）**：

| 本事 | 逻辑名 | 默认给谁 | 对应宿主的什么 |
|---|---|---|---|
| 读文件 | `fs.read` | 全体队员 | `dsh-tool-fs` 的 read |
| 写文件 | `fs.write` | 全体队员（队伍的工作目录内） | `dsh-tool-fs` 的 write / edit |
| 上网查 | `web.search` | 队长开了才给 | `dsh-tool-web` 的 web_search |
| 读网页 | `web.fetch` | 同上 | `dsh-tool-web` 的 web_fetch |
| 用工作台自带的 skill | `skill.use` | 全体队员 | `dsh-tool-skill` |
| 交出一份文件 | `file.deliver` | 终点队员 | `dsh-tool-present` |

**故意不放第一版**：运行命令（bash / pwsh）——队员替不懂代码的人干活，不该在他电脑上跑任意命令；发消息到别的服务（A7）；生成图片（A10 候选，哪个项目要自己加圈）。“逻辑名 → 宿主实际工具名”的表由内核维护；宿主没有的，标“缺”，不报错（hypergraph §5 第一条）。
| **领袖** `mother/lead` | 带队伍：翻译意图、分派、守上限、仲裁 | 项目队长特化出自己的部分 | “商量有上限、超了要升级”这条规则 |

**继承后可调的范围**（A10 已定：“给谁、给多少”可调，“本事本身”不可关）：

- 能调：`SettingSpec` 里列出的项，且在母体给的 `min`–`max` / `choices` 内。
- 不能调：圈在不在、`gives`、`lockedGives`、超出范围的值。
- 命令 `domain.setSetting` 校验不过时回 `error: 'locked'`，人话：“这是母体定的，调不了。想改，跟万神殿说。”

### 2.9 商量 `Negotiation`（数据；怎么转见 negotiation-runtime）

```ts
type Negotiation = {
  id: NegotiationId; sheetId: SheetId
  about: { kind: 'edge' | 'node' | 'annotation'; id: string; label: string }
  parties: [NodeId, NodeId]; openedBy: NodeId
  topic: string
  rounds: Round[]; budget: number
  status: 'open' | 'agreed' | 'escalated' | 'decided' | 'cancelled' | 'suspended'
  outcome?: { kind: 'contract-change' | 'cognition-update' | 'external-question'; changeId?: string; questionId?: string }
}
type Round = { n: number; turns: Turn[]; at: string }
type Turn = { by: NodeId; text: string; messageId: string; at: string }
```

### 2.10 任务与锁 `Task` / `Lease`（2026-12-01 加，W87 第 1 条）

**人话**：队长派一件活，内核先记下这件活要占什么——占哪位队员、占图上哪一样、占不占大家共用的文件夹、占不占在场名额。占齐了才送去；占不到就排在前面那件后面，图上写明“在等谁、排第几”。平时各人写各人自己的文件夹，几十位同时干也不撞。锁是内核记的、内核放的，不靠队员自觉——和“轮数由内核数”是同一条规矩。

```ts
type TaskId = string
type Task = {
  id: TaskId; sheetId: SheetId
  by: NodeId                     // 谁派的：队长，或用户直接派
  assignee: NodeId               // 干这件活的队员
  title: string                  // 人话：「重排第 3 页」
  edgeId?: EdgeId                // 做好了沿哪根线交回去
  writeScope: {                  // 这件活要占什么。派活时声明，之后不改
    facts: Anchor[]              //   图上要改的东西：某根线的约定、某条批注……
    workspace: 'own' | 'shared'  //   own = 只写自己的文件夹；shared = 要写队伍共用的那棵树
  }
  delivery: 'waiting-lock' | 'delivered' | 'running' | 'done' | 'shelved'
  //   waiting-lock 在等锁（还没送去）· delivered 已投递（锁已占、已送达，人还没动手）
  //   running 在干 · done 已完成（看 outcome）· shelved 先放着（用户让它先干别的）
  outcome?: 'handed-over' | 'stopped' | 'failed'   // 只有 done 时有
  waitingFor?: { kind: Lease['kind']; holderName: string; position: number; since: string }
  leases: Lease[]                // 此刻占着的锁。waiting-lock 时为空
  since: string; updatedAt: string
}
type Lease = {                   // 一把锁 = 一样东西被一件活占着
  kind: 'teammate' | 'fact' | 'workspace' | 'capacity'
  //   teammate  这位队员的会话——一位队员一次只干一件
  //   fact      图上的一样东西（Anchor）——两件活不同时改同一样
  //   workspace 队伍共用的那棵树——一张图纸同时只有一件活在上面写
  //   capacity  在场名额——宿主一棵树里同时活着的队员有上限。上限是几，内核不知道（那是宿主的用户设置，见规则 5）
  target: string                 // 不透明：会话编号 / Anchor 的 JSON / 'shared' / 'capacity'
  taskId: TaskId; since: string
}
type TaskQueue = { waiting: TaskId[] }   // 每把锁一条队，先来先排。内存里；重启从 changes 重建
```

**规则（能落地的七条）**：

1. **两样东西，两种锁，不混。** 图上的事实（队员、线、圈、批注、约定）存在超图里，**只有一个写者：内核**——每张图纸一条队，一条命令一条改动（ADR-007、persistence §8）。这一层不按事实拆锁：拆了，两件活就能同时改一根线和它攒的活，真相分叉。队员们做出来的**文件**不在超图里，在各人的工作目录；会撞的是这一层，锁加在这一层。锁的对象是**任务**，不是内核的写入。
2. **一件活要占什么，派活时声明；内核记账、内核拿锁。** `task_assign` 带 `writeScope`；没声明的默认 `facts: []`、`workspace: 'own'`。声明了 `facts` 或 `shared` 的活，内核**先拿锁、拿齐了再送**：拿不齐就 `waiting-lock`，排到对应那把锁的队尾。队员永远不会拿到一件开了工才发现被挡住的活；万神殿自己昨晚踩的“悄悄跳过、人显示空闲”，在这里不会发生——内核不让它走到那一步。
3. **一把锁一条队，先来先排，队看得见。** `waiting-lock` 的活带 `waitingFor`：在等哪把锁、谁占着、排第几、等了多久。图上写“「出图的」在等「会调研」改完那根线，排第 2”。用户能做三件事：叫停、换人、让它先干别的（contracts §3.9）。
4. **默认各写各的；共用只有一个写者。** 每位队员的 `cwd` 是自己的文件夹（`<项目>/members/<nodeId>/`）。`workspace: 'own'` 的活互不排队。要写共用那棵树的活，一张图纸同时只放一件（`workspace` 锁），由它把别人交来的东西合进去；谁干由队长派，不按人写死。这就是万神殿自己昨晚的解法（每人一个工作树，汇总走合并），现在写进内核。
5. **在场名额也是一把锁——但内核不数名额。** 宿主的名额满了是**拒绝、不排队**（`ACTIVATION_LIMIT_REACHED`）。这个上限是宿主的用户设置（默认 8，用户在工作台上随时能改，改了立刻生效），宿主没有公开它的读法。所以内核**不记“名额是几”，也不猜**，只认宿主的拒绝：唤醒一位冷队员（或出生一位新队员）被宿主拒了，这件活才转 `waiting-lock`（`capacity` 锁），图上写“宿主的名额满了，等有人收起来”；同一棵树里有队员收起（宿主报 `subagent/end`）就再试，先来先排。适配层哪天读得到名额了，可以提前排队，但拒绝仍然是最后的裁判。名额按此刻活着的队员算，做完被收起的冷队员不占；再派活给它是冷恢复，重新占名额。（2026-12-01 改，W119。原来写“我们配 16”“名额满时内核自己排”：16 是目标值，不是运行时的事实；内核读不到名额，提前排不了。见 ADR-015 演进说明）
6. **锁是改动流里的事实。** 拿锁、放锁、换人都记一条 `task.*` 改动（流，不可撤销，进过程记录）。重启后内核从 `changes` 重建每把锁的持有人和队；拿着锁却没标完的活，按 persistence §5.2 补齐或标 `unknown`，图上如实显示，不猜。
7. **放锁只有四种时候，都是内核做。** 完工（`hand_over` / `resolve_annotation` / 队员报完成）、叫停、换人（原队员的锁放掉，新队员重新排队）、宿主报告这位队员出错或被请走。队员不自己放锁，同“队员不自己数轮”。

**锁不跨图纸。** 图纸之间零直连，锁也是：共用那棵树是每张图纸自己的。母体只有定义表，没有工作目录，没有锁。

**这条规则由内核自己立、自己守。** 万神殿昨晚撞的“一个目录一个写者”是工作台（DS Bot）的规则；产品内核不依赖 DS Bot（ADR-002），宿主不会替我们挡，所以内核必须自己拿锁。它也不靠宿主的会话锁：同一位队员的第二件活由 `teammate` 锁排在内核里，不送到宿主那边等。

---

## 3. 关系一览

```
Sheet 1──n Node            Sheet 1──1 captain        Sheet 1──n Edge
Sheet 1──n Role            Role 1──n Node（instances）
Sheet 1──n Domain          Domain n──n Node（成员列表在 Domain.members；frame 类每位队员最多 1 个）
Sheet 1──n Annotation      Annotation n──1 Anchor
Sheet 1──n Negotiation     Sheet 1──n Pit（= Annotation kind: pit）
Sheet 1──n Task             Task 1──n Lease（同一把锁同一时刻只有一件活持有）
Mother 1──n MotherDomain   Sheet(inherited/derived) n──1 MotherDomain
Mother 1──n Lesson         Mother 1──n Skill
Sheet ×──× Sheet           图纸之间没有任何直连（校验保证）
```

最后一条是硬约束：任何图纸的任何字段不得指向另一张（非母体的）图纸。

---

## 4. 它怎么落到 DSH 上（逐处注明用的哪个现成件）

| 超图里的东西 | DSH 现成件 | 怎么对上 |
|---|---|---|
| 队员 `Node` | `dsh-agent`：一个 Agent，一个持久会话 | `node.sessionId = agent.id` |
| 一支队伍的树 | `dsh-subagent` + `dsh-subagent-spawn-in-process` | 队长是根 `lead`；`ctx.subagents.startActivation({ provider: 'spawn', parent, name, prompt })` 派队员 |
| 圈的本事 | `dsh-agent` 的 `agent.ctx` + `dsh-tools` | 监听 `agent/created`，按 `Domain.members` 给 `agent.ctx` 注册：`tools.restrict`、`systemPrompt.section` |
| 会想 | `dsh-agent` 的 `agent.model.select` | 圈主定档位后调 |
| 队员说的话 | DSH 会话日志（原生） | `ctx.subagents.sendMessage(sender, targetId, content)` |
| 批注 → 队员 | DSH 的 `UserMessage` | `agent.followup(msg)`，文本开头带 `[批注 #A]` |
| 需要你 | `dsh-user-questions` | `ctx.userQuestions.ask()`，只从队长（树根）发 |
| 花了多少 | `dsh-token-meter` | 从会话日志回放算 token |
| 工具箱圈的 skill | `dsh-skill` / `dsh-tool-skill` | 母体的 `Skill.source: 'host'` 就是工作台自带的 |
| 文件 | `dsh-client-file-upload` / `dsh-attachment-local` | 用户把资料交给队员，走工作台的附件 |
| 队员的工作目录 | `dsh-subagent` 的 `startActivation({ cwd })` | 每位队员出生时 `cwd` 指到自己的文件夹；派共用树的活不改 `cwd`，由 `workspace` 锁保证同时只有一件 |
| 队员的收件箱 | `dsh-agent` 的 `agent/inbox/inserted` / `claimed` 事件 | 内核据此算“队长有几条回报没读”（§2.10 之后的母体督察用，见 negotiation-runtime 3.9） |

---

## 5. DSH 给的硬约束（读源码得到的）

| 约束 | 来源 | 怎么绕 |
|---|---|---|
| `tools.restrict` 的 allow 名单含未知工具名 → 整个抛错 | `dsh-tools/src/index.ts:179` | 逻辑工具名 → 实际名映射；缺的不报错，标“这个宿主没有这项本事” |
| `startActivation` 要活的 parent | `dsh-subagent/src/index.ts:275` | 队长先出生为空壳（ADR-010） |
| 子代理不能问用户 | `dsh-user-questions/README.md` | 所有 `ask_user` 从队长发（ADR-009） |
| 子代理审批钉为 `never`，权限出生时固定 | `dsh-subagent/src/child-agent.ts` | 队员工具白名单只给安全的 |
| `sendMessage` 只在同树 | `dsh-subagent/src/index.ts:368` | 图纸之间不走消息，走母体数据 |
| 不往会话日志追加自定义事件 | `practices.md` Stability 6 | 所有给队员的都是标准 `UserMessage` |
| 深度默认 1、在场名额默认 8；**都是宿主的用户设置**（`.volatile()`）：用户在工作台上随时能改，用户改的盖过 bundle 配的。宿主每次新派或冷恢复前现读名额。名额没有公开读法；深度有（`resolveMaxDepth()`） | `dsh-subagent/src/index.ts:186–198、239`、`manager.ts:337`；README“Delegation settings”“Activation capacity” | **bundle 两项都不配，用宿主默认**（深度 1、每棵树 8 个在场名额；Hestia 定，2026-12-01）：内核只用到深度 1——队长是树根、队员是它的直接孩子，而且内核直接调服务、不传请求深度，这项设置管的是宿主“派子代理的工具”，管不到内核（`manager.ts:337`）。名额内核不记，只认宿主的拒绝（下一行）；队员多于名额时活排队，想放宽由用户在宿主“插件 → 子智能体”页自己调。理由见 ADR-015 演进说明 |
| 在场名额满了**拒绝、不排队**（`ACTIVATION_LIMIT_REACHED`） | `dsh-subagent/README.md`“Activation capacity” | 内核不提前挡，也挡不了：被宿主拒了才把这件活排进 `capacity` 锁的队（§2.10 第 5 条），名额空出来再送 |
| 一个目录同时只能有一个写任务，后来的被跳过、显示空闲 | 工作台 DS Bot `coordination-db.js`（`hasWorkspaceWriteConflict`）、`dsh-adapter.js:822`；**不是 DSH 核心的规则** | 内核不依赖 DS Bot，自己立规则：队员各用各的 `cwd`；共用树同时只有一件 `shared` 活（§2.10） |

---

## 6. 第一版不做、但留了位置的

| 不做（已定） | 留的位置 |
|---|---|
| 用户自己画圈（A6） | `Domain.origin.kind: 'own'` 和命令 `domain.create` 已定义；界面第一版不出“画圈”按钮 |
| 连别的服务（A7） | `Domain` 可再长一个“能发消息 / 能取资料”圈，`origin: inherited` |
| 不用装的版本（A2） | 超图不依赖“在哪跑”；换外壳只换通道实现 |
| 定时干活 | `Sheet` 没有定时字段；日后加 `triggers`，走同一条命令流 |
| 多人一起改 | `Annotation.author` 现在只有 `'user'`；日后扩成 `{ kind: 'user', id }` |
| 图册搜索 / 文件夹 | 第一版几张到几十张，搜索在界面做；`Sheet.order` 已有 |

---

## 7. 给 Atlas 的检查清单

- [ ] 所有 schema 用 zod；`state`、`summary`、`live` 这类派生字段标清“读时算”
- [ ] 母体首次启动时创建：`sheets['mother']` + 四个 `MotherDomain` + 空 `lessons` + 从宿主扫一遍 `skills`
- [ ] 校验：所有引用指向同一张图纸内的元素；母体除外；图纸之间零直连
- [ ] 校验：每位队员最多在一个 `shape: 'frame'` 的圈里（队长的框算一个——所以项目自己的框画在队长的框**里面**，队员的“所在的组”是项目框，队长的框是套在外面的）
- [ ] `domain.create`：若新框框住了已有框的队员 → 自动 `shape: 'loop'`，改动的人话里说明
- [ ] `domain.setSetting`：校验 key 在 `adjustable` 内、值在范围内；继承的圈 `locked: true`
- [ ] `Node.state` 只由投影写
- [ ] `task_assign` 校验 `writeScope`：`facts` 都在本图纸内；`shared` 只在这张图纸有共用目录时允许
- [ ] 先拿锁再送活：拿不齐 → `waiting-lock`，不送到宿主
- [ ] 同一把锁同一时刻只有一个持有者；放锁只在完工、叫停、换人、出错四种时候，由内核做
- [ ] 重启后从 `changes` 重建锁和队；分不清的标 `unknown`，不猜
- [ ] 队员出生时 `cwd` = 自己的文件夹；`workspace: 'own'` 的活互不排队
