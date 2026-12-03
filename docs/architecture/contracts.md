# 前后端接口契约：Iris 和 Atlas 之间说什么话

**简体中文（权威）** | [English](contracts.en.md)

> 正式版 · Daedalus · 2026-11-30 · 基于 DeepSeek Harness 0.2.2-rc.5
> **Iris 和 Atlas 只读这一份就能各自开工，互不等待。** 这里面重述了界面要用到的全部类型，不用去翻另外三份。
> 输入：Athena 的 `01-设计语言.md`、`画布在宿主窗口里.html`、`原型.html` 13 个场景（a–m）、`03-界面需要后台提供什么.md`（17 处缺口与三处 ☆ 答复，已全部补进本契约；对账表见第 11 节）。
> 配套：`hypergraph-model.md` · `negotiation-runtime.md` · `persistence-versioning.md` · `validate-pantheon.md`（旧工作区的设计材料，尚未迁入本仓库）。

## 人话摘要（给不懂代码的你）

- **界面和后台之间只有三种话。** “我现在要看看队伍”（读）；“我按了一下，请你做”（写）；“队伍变了，告诉你一声”（推送）。
- **界面不自己算队伍的状态。** 谁在干活、谁在商量、要不要你出手——全是后台算好了给过来的。界面只管画。
- **每一次按一下，后台都回一句话。** 做成了：“已加进队伍：管时间线的”；做不成：“这样连不上，因为「检查的」只收文章，不收图片”。界面上那行字就是这句话，一个字不改。
- **每条推送都带“改了什么、改之前是什么”。** 所以“撤销”“看看前后”不用再问后台。
- **图纸页右边的对话面板是我们自己画的**（Athena 定的）。读消息、发消息、常用的几句话、“给它的要求”页签，都走后台接口。样子照工作台右侧栏做。
- **Iris 这边看不到任何工作台（DSH）的东西。** 后台把 DSH 的接口全包在一层里面。以后换成不用装的版本，Iris 一行不用改。
- **“派了”和“动了”分得清。** 每件活有四种样子：在等锁、已投递、在干、已完成。在等锁的，卡片上写明在等谁、排第几，有三个动作：叫停、换人、让它先干别的。“空闲”只在真的没活时才出现。（2026-12-01 加）
- **队长压垮了，总目录上看得到。** 每张图纸卡带着队长的负荷：几条回报没读、几件活没收回、静默多久。过线标“需要母体”。（2026-12-01 加）

---

## 0. 总则

| # | 规矩 | 为什么 |
|---|---|---|
| 1 | **界面只和 `PantheonClient` 说话**，不碰 DSH 的 `ctx.remote`、`ctx.sessions`、`ctx.subagents`。 | 内核与外壳分层（ADR-001）。换外壳时界面不动 |
| 2 | **所有读都是快照 + 订阅**，没有“拉一下刷新”。 | 图纸是活的 |
| 3 | **所有写都是命令**：命令 → 一条 `Change` → 推送回来。界面收到推送才改画面；命令的返回只用来报错。 | 画面永远是真相 |
| 4 | **所有给人看的字都由后台生成**（`note`、`label`、`message`），**同时带组句用的结构化字段** `parts: { who; did; what }`。界面第一版直接用整句。后台生成整句时**必须按用词表过滤一遍**：出现禁用词（节点、数据流、报错、执行……）就替换；替不了的退回 `parts`，由界面兜底组句。 | 人话第一是底线，不能只靠以后调措辞；同一条改动出现在图上、过程记录、撤销栈三处，三处组句会有三种说法；模型写的字可能带术语 |
| 5 | **通道（HTTP + 推送流）藏在 Atlas 那边。** Iris 只看到 `PantheonClient` 的方法。 | DSH 不开放官方通道，自建的封起来（ADR-011） |
| 6 | **类型是契约。** 下面每个类型 Atlas 用 zod 声明并导出，Iris 用 `import type` 拿。改类型 = 改契约 = 走 ADR。 | 原则 7 |
| 7 | **`apiVersion: 1`**，每个响应和推送都带。不兼容的改动升号，旧字段至少留一版 `deprecated`。 | 原则 7 |
| 8 | **落位已定**：图纸页占宿主 `main` 整块，**自带对话面板**（右边 300–380 宽），底部状态栏用宿主 `shell.bottom`。不用宿主右侧栏。 | Athena `画布在宿主窗口里.html` 推荐 A |
| 9 | **内核自己记的数必填；从宿主读来的数必须能说“不知道”**：类型写 `number \| null`，`null` = 此刻不知道。读不到就写 `null`，**不许写 0**——0 的意思是“没有”，那是一句假话。带 `null` 的项不参与判断（级别照常给），界面和后台的话里照实说“不知道”，不画成正常。（2026-12-01 加，W119 / W123） | 队长“没读的收件”读不到时被写成了 0，一位过载的队长显示“一切正常”。不另加一个 `xxxKnown` 开关：两个字段会被漏看，出现“不知道、却填了 0”的自相矛盾 |

---

## 1. 读模型：界面拿到的东西

这些是给画的，不是存储模型。Atlas 负责把存储模型投影成它。

```ts
type SheetView = {
  apiVersion: 1
  sheet: { id: SheetId; name: string; purpose: string; version: number; status: SheetStatus
         ; isMother: boolean; assembling: boolean }
  statusLine: string                  // 底部状态栏那句
  standingNotice?: StandingNotice     // 页头正下方那条常驻说明（2026-12-03 加，W284）。没有要常驻说的事，这一位整个不在
  //   StandingNotice = { reason: 'birth-refused' | 'node-problem'; message: string; whatYouCanDo?: string }
  //   两行都是后台给的整句，界面照抄、不拼：message 画第一行（加粗），whatYouCanDo 有才画第二行；没有关闭按钮，后台清掉它自己消失
  //   birth-refused 出生被拒：图纸档案上记着 birthRefused（§3.1），队伍出生成功时清
  //   node-problem 有队员身上刚出过错、还没好：它再动起来、说话，或者被叫活时清（只记在内存里；重启后由启动时的核查重新立）
  //   界面只认这一位有没有，不从 status、“需要你”或文案猜原因。有它时 statusLine 和第一行是同一句。多位队员同时带着时给谁，见 §14
  header: { name: string; index: number; total: number }   // 「图纸：做 PPT · 第 3 张 · 共 12 张」
  inherited: DomainView[]             // 继承自母体的圈（最底层，实线带锁）
  own: DomainView[]                   // 项目自己的圈
  captain: DomainView                 // 队长的框（最大的那个）
  nodes: NodeView[]
  edges: EdgeView[]
  annotations: AnnotationView[]       // 全部批注（含坑）
  negotiations: NegotiationView[]     // 进行中的 + 刚结束的
  undo: { available: boolean; label: string }   // 「撤销：移动「记账的」」
  canRun: boolean                     // 「试一次」亮不亮。由图纸状态推出，和 run.start 放不放行是同一个判定（§3.1）
  cantRun: RunBlocker | null          // 亮不了的原因；能跑时为 null。必填（2026-12-01 加，W119）
  //   RunBlocker = 'assembling' | 'is-mother' | 'sheet-busy' | 'sheet-paused' | 'needs-you'
  //   assembling 正在组队、队长还没出生 · is-mother 母体那张不跑“试一次”
  //   sheet-busy 上一轮还在跑，或有活没收回 · sheet-paused 你按了“先停下”，要先“继续” · needs-you 有一件事等你定
  //   亮不了时界面照 cantRun 说原因、给对应的动作（先停下 / 继续 / 去看看），不自己从 status 推
  run?: { id: RunId; startedAt: string; costSoFar: string }   // 进行中的这一轮（Athena 清单一.14：实时花费）
  deliveries: DeliveryView[]          // 做好了的结果（Athena 清单 §1）
  locks: LockView[]                   // 这张图纸此刻的锁：谁占着什么、后面排着几件（2026-12-01 加，W87）
}
type DeliveryView = { name: string; kind: 'file' | 'preview'; note: string; howToOpen: string }
//   「做好的 PPT · 一份文件 · 点开下载」。全人话。
//   头部**没有“上线”按钮**（A8：第一版结果 = 文件）。没有 publish 命令。这是“故意没有”。
type SheetStatus = 'idle' | 'working' | 'negotiating' | 'needs-you' | 'paused' | 'done' | 'assembling'

type NodeView = {
  id: NodeId; kind: 'worker' | 'captain' | 'owner'
  name: string; duty: string
  roleId?: string                     // 从哪个角色生的
  accent: 0 | 1 | 2 | 3 | 4           // 色相槽位。后台分配、存在图上；恢复、撤销、重开都不变（Athena 清单 §6）
  badge: { state: NodeState; label: string; note: string }
  domains: { id: DomainId; name: string; inFrame: boolean; gives: string }[]   // 卡片左下角的小彩点；inFrame = 是他所在的框
  layout: { x: number; y: number; w?: number; h?: number }
  departed: boolean
  hoarding?: number                   // 「攒着 2 件活，接回再交」
  hoardSummary?: string               // 「2 件：3 张图、一段进度说明」（Athena 清单一.8：数量与内容摘要）
  fixingEta?: number                  // 秒。它自己报的“两分钟”（Athena 清单一.6）
  missingTools?: string[]             // 「缺：会画图」——宿主没有这项本事
  tasks: TaskView[]                   // 这位队员身上的活（2026-12-01 加，W87）。没有活、也不在等锁才是“空闲”
  can: { talk: boolean; annotate: boolean; depart: boolean; requirements: boolean }
}
type NodeState = 'idle' | 'working' | 'negotiating' | 'needs-you' | 'fixing' | 'done' | 'paused' | 'queued' | 'waiting-lock'
//   waiting-lock（2026-12-01 加）：在等锁。永远不能画成“空闲”。要紧程度和角标怎么取见 negotiation-runtime §1.1

type TaskId = string
type TaskView = {
  id: TaskId
  title: string                       // 人话：「重排第 3 页」
  delivery: 'waiting-lock' | 'delivered' | 'running' | 'done' | 'shelved'
  //   在等锁 / 已投递 / 在干 / 已完成 / 先放着。四种真实样子，图上一眼分清（W87）
  outcome?: 'handed-over' | 'stopped' | 'failed'   // 只有 done 时有：已交出去 / 叫停了 / 没做成
  waitingFor?: { kind: 'teammate' | 'fact' | 'workspace' | 'capacity'; holderName: string; position: number; since: string; label: string }
  //   「在等「会调研」改完那根线 · 排第 2」。label 是整句人话，界面照抄
  locks: { kind: 'fact' | 'workspace'; label: string }[]   // 这件活此刻占着什么
  since: string; updatedAt: string
  can: { stop: boolean; reassign: boolean; shelve: boolean }   // 后台算，界面不自己判断
}
type LockView = { kind: 'teammate' | 'fact' | 'workspace' | 'capacity'; label: string; holderTaskId: TaskId; holderName: string; since: string; waiting: number }
//   现在每把锁在谁手里、后面排着几件。放在 SheetView.locks

type EdgeView = {
  id: EdgeId; from: NodeId; to: NodeId
  state: 'connected' | 'disconnected' | 'cut'
  label: string                       // 鼠标放线上那句：「把「管资料的」整理好的资料，交给「出图的」」
  contract: { what: string; terms: string[]; version: number }
  flow: 'none' | 'flowing' | 'negotiating'
  flowingThing?: string               // 正在交的这一件活是什么（Athena 清单一.2：小圆点对应真实的活）
  hoarded?: number
  departedName?: string               // cut 时：「出图的 不在了 · 换个人接」
  negotiationId?: NegotiationId       // 正在商量时，点气泡要知道是哪场
  can: { disconnect: boolean; reconnect: boolean; remove: boolean; annotate: boolean; retarget: boolean }
}

type DomainView = {
  id: DomainId; name: string; gives: string
  accent: 0 | 1 | 2 | 3 | 4           // 色相槽位，同 NodeView
  origin: 'own' | 'inherited' | 'derived'; fromName?: string   // 「继承自「大模型管理」」
  locked: boolean
  shape: 'frame' | 'loop'
  ownerId?: NodeId
  members: NodeId[]
  layout: Frame | LoopPath
  settings: SettingView[]
  // derived 圈（Athena 清单 §三.3 定案）：锁住的部分照 inherited 画（实线带锁），自己加的部分照 own 画（虚线淡彩）；
  // 虚线小连线从本圈名牌出发指向母圈名牌。不加第三种样式。
}
type SettingView = { key: string; label: string; value: string | number; kind: 'number' | 'choice'
                   ; unit?: string; min?: number; max?: number; choices?: { value: string; label: string }[]
                   ; scope: 'sheet' | 'node'; nodeId?: NodeId; locked: boolean }
//   全人话：「这个月的花费上限：50 元」「回答问题的 AI：聪明款 / 更聪明的」

type AnnotationView = {
  id: AnnotationId; kind: 'note' | 'pit'
  anchor: { kind: 'node' | 'edge' | 'domain' | 'captain'; id?: string; label: string }
  text: string
  pit?: string; fix?: string
  status: 'pending' | 'fixing' | 'done' | 'cancelled' | 'open' | 'filled' | 'returned'
  statusLabel: string
  replies: { byName: string; at: string; text: string }[]
  changes: { id: ChangeId; note: string }[]
}

type NegotiationView = {
  id: NegotiationId
  parties: { name: string; side: 'A' | 'B' }[]
  about: { label: string }
  state: 'open' | 'agreed' | 'escalated' | 'needs-you' | 'decided' | 'suspended'
  round: number; budget: number
  startedAt: string                   // 时刻。前端每秒自己算“已用 X 秒”（Athena 清单 §5：两轮之间几十秒没推送，elapsed 会冻住）
  elapsed: string                     // 打开面板时的初始值；之后前端按 startedAt 算
  turns: { side: 'A' | 'B'; name: string; text: string; at: string; speaking?: boolean }[]
  //   speaking: true = 这位正在说（“正在说…”的跳点）。说话开始 / 结束各一条 negotiation.turn 推送（Athena 清单三.2）
  proposal?: { a: string; b: string; aNote?: string; bNote?: string }   // aNote / bNote = 各配一句代价说明（“多花一点时间”）
  outcome?: { note: string; changeId: ChangeId }
  canGrant: boolean                   // 「让它们继续」亮不亮
}
```

**规则**：所有 `label` / `note` / `statusLine` 是后台生成的人话，Iris 不拼字符串（数字格式化除外）。所有 `can` 是后台算的，Iris 不自己判断。

---

## 2. 读：界面开口要

```ts
interface PantheonClient {
  // —— 画册集 ——
  listSheets(): Promise<SheetSummary[]>
  //   SheetSummary = { id; name: string; purpose: string; status; statusLabel
  //                  ; counts: { working; negotiating; needsYou; freshLessons; pendingPits }
  //                  ; members: { name: string; duty: string }[]   // 名单（不大）。搜索“它做的事”要靠它（Athena 清单 §9）
  //                  ; domains: number; inherited: number; openedAt: string; isMother: boolean
  //                  ; captain: CaptainLoad }   // 2026-12-01 加，W87：这位队长的负荷
  //   CaptainLoad = { unreadReports: number | null; openDelegations: number; silenceSeconds: number | null
  //                 ; level: 'ok' | 'watch' | 'over' }
  //   null = 内核此刻不知道这个数（总则 9）。unreadReports 读的是宿主的收件箱，宿主不报时为 null；
  //   silenceSeconds = 现在 − 内核最后一次看见这位队长干完一轮，内核重启后还没见过时为 null。都不写 0。
  //   openDelegations 是内核自己的账，永远是数。三个数每次读的时候现算，不另存（negotiation-runtime §3.9）。
  //   带 null 的项不参与判级：级别照常给，但卡片上要照实说“不知道它压着几条”，不能画成正常。
  //   level 'over' 时总目录卡片标“需要母体”；'watch' 标“队长有点忙”
  //   （2026-12-01 改，W119 / W123：原来三项都是 number，读不到时被写成了 0）
  //   pendingPits = 这支队伍自己还没填完的坑（场景 k 的“有新坑 3”）。和 freshLessons（母体新经验）是两回事（Athena 清单 §8）。
  //   总目录卡片 + 左右“耳朵”的预览都从这来（场景 j/k）。耳朵预览只给文字摘要，不给缩略图（Athena 定案）。

  // —— 一张图纸 ——
  getSheet(id: SheetId): Promise<SheetView>

  // —— 结果 ——
  listDeliveries(sheetId: SheetId, runId?: RunId): Promise<DeliveryView[]>
  //   做好了的结果。「试一次”做完时推送“结果好了：做好的 PPT”（走 sheet.changed 的 changes）。

  // —— 对话面板（图纸页右边，我们自己画）——
  getConversation(sheetId: SheetId, target: ConversationTarget, beforeMessageId?: string): Promise<Conversation>
  //   ConversationTarget = { kind: 'node'; id } | { kind: 'captain' } | { kind: 'domain'; id }
  //   Conversation = { title: string; subtitle: string          // 「出图的」「这个项目的总管，帮你张罗全队」
  //                  ; status?: { state: NodeState; note: string }   // 顶部一行：「正在工作：正在画第 5 页，画好一半了」
  //                  ; messages: Message[]; more: boolean          // 只给最近 50 条；more 为 true 时用 beforeMessageId 取上一批
  //                  ; requirements?: RequirementView[]; quickReplies: string[]; canSend: boolean }
  //   Message = { id; by: 'user' | 'node' | 'system'; text: string; at: string
  //             ; change?: { id: ChangeId; note: string } }   // 「已改：给它的要求里加了一条」那条灰记录
  //   RequirementView = { text: string; at: string; fresh: boolean }
  //   面板关着时推送照发、界面丢弃；重开面板重拉 getConversation。Atlas 不用为关着的面板缓存推送。（Athena 清单 §4）
  //   **商量面板不在这里**：按 NegotiationView 画（见 getNegotiation）。ConversationTarget 不再有 'negotiation'。

  // —— 交文件（Athena 清单 §2）——
  uploadFile(sheetId: SheetId, file: FileHandle): Promise<FileRef>
  //   界面不碰 DSH，上传走这里；后台转手 DSH 的 attachment。拖文件到卡片 = 先 upload、再 node.talk。
  //   上传中 / 有一份没交上，走 error / toast 推送：「6 份文件正在交给他…」「有一份没交上，点一下再试」。

  // —— 队员面板用的附加信息 ——
  getNode(sheetId: SheetId, nodeId: NodeId): Promise<NodeDetail>
  //   NodeDetail = { view: NodeView; cognition: { at; because; changed; undone?: boolean }[]; tools: { name: string; present: boolean }[] }

  // —— 商量面板（唯一来源）——
  getNegotiation(id: NegotiationId): Promise<NegotiationView>

  // —— 过程记录 ——
  getLog(sheetId: SheetId, fromSeq?: number): Promise<LogEntry[]>
  //   LogEntry = { at: string; text: string; kind: 'busy' | 'ok' | 'talk' | 'need'; runId?: RunId }
  //   runId：点“试一次”到做完那几条带上，界面按它分组；标题“这一次试运行 · 10:31–10:33”（Athena 清单 §10）

  // —— 批注 ——
  getAnnotations(sheetId: SheetId): Promise<AnnotationView[]>

  // —— 母体 ——
  getMother(): Promise<MotherView>
  //   MotherView = { domains: { id; name; gives; settings: SettingView[] }[]
  //               ; lessons: LessonView[]; newLessonCount: number; skills: { id; name; description; source }[]
  //               ; captains: (CaptainLoad & { sheetId: SheetId; name: string })[] }   // 2026-12-01 加，W87：母体督察各队长的全貌
  //   LessonView = { id; pit; fix; fromSheetName; usedBy: { sheetName; how }[]; version; deprecated?: boolean }

  // —— 先问后果 ——
  previewDepart(sheetId: SheetId, nodeId: NodeId): Promise<DepartPreview>
  //   DepartPreview = { pendingTasks: number; edgesAffected: number; keepDays: 30; handOverOptions: { id; name }[] }
  previewChange(sheetId: SheetId, changeId: ChangeId): Promise<{ beforeText: string; afterText: string; note: string }>
  //   人话两行：「改前：第 3 页 12 行字 · 改后：6 行字」。不再是 unknown（Athena 清单 §11）
  //   第一版“看看前后”只给文字摘要，不给产物版本对比（Athena 清单四，后置）。

  // —— 常用的话 ——
  getPhraseBook(context: 'annotate' | 'talk' | 'negotiate'): Promise<string[]>

  // —— 恢复到这一刻：有哪些刻 ——
  listVersions(sheetId: SheetId): Promise<{ version: number; at: string; note: string }[]>
}
```

---

## 3. 写：界面按一下，后台做什么

每条命令 `{ commandId, sheetId, type, payload }`。返回：

```ts
type CommandReceipt =
  | { ok: true; changeId: ChangeId; note: string; echo?: Message; confirmAllSheets?: boolean }
  //   echo：用户刚发的那句话（node.talk / annotation.create / annotation.reply / negotiation.talk 带回）。
  //        界面先插进面板，后到的 conversation 推送按 Message.id 去重——说话跟手（Athena 清单 §3）。
  //   confirmAllSheets: true：这条改动会影响所有图纸（改母体定义），界面先确认再发第二条（Athena 清单一.11）。
  | { ok: false; error: { code: ErrorCode; message: string; whatYouCanDo?: string } }
type ErrorCode = 'not-connected' | 'edge-missing' | 'node-busy' | 'budget-exhausted' | 'needs-you'
              | 'locked' | 'conflict' | 'assembling' | 'unknown'
```

### 3.1 图纸

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `sheet.open` | `{ id }` | j/k | 记 `sheet.opened`；返回 `SheetView` |
| `sheet.rename` | `{ id, name }` | — | 小改 |
| `sheet.reorder` | `{ id, toIndex }` | — | 小改 |
| `sheet.create` | `{ brief }` | **第二步实现**。新建 `Sheet{ status: 'assembling' }`，交母体队长问清需求、定队伍 |
| `run.start` | `{ id, input? }` | b5, e1 | 和 `canRun` 同一个判定（negotiation-runtime 2.1）：能跑才给队长发「开始一轮」、记 `run.started`（话送到了才算开始）。不能跑就拒，`cantRun` → `error.code`：`sheet-busy` → `sheet-busy`、`sheet-paused` → `sheet-paused`、`needs-you` → `needs-you`、`assembling` → `assembling`、`is-mother` → `locked`。话见 §7。不替队长派活 |
| `run.pause` / `run.resume` | `{ id }` | e4 | negotiation-runtime 2.5、3.7。`run.pause`：记 `run.paused`，图纸 `paused`，进行中的商量挂起，活不再沿线下交（交来的先攒着，不丢）；你对队员说话不受影响。`run.resume`：记 `run.resumed`，图纸回到按队员和商量推出的状态，挂起的商量接着来，攒着的活接着交。图纸没在跑时按“先停下”、没停着时按“继续”，都回 `conflict` |

### 3.2 队员

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `node.add` | `{ name, duty, at: { x, y }, fromRole?: roleId }` | a | 新建队员；`node.born`；推送带 `say`（自我介绍） |
| `node.talk` | `{ nodeId, text, attachments?: FileRef[] }` | d | 给队员发 `UserMessage`（`source: user`）；附件走 DSH 的 attachment |
| `node.setRequirements` | `{ nodeId, texts, mode: 'append' \| 'replace' \| 'remove' }` | d5 | `node.requirements-changed` |
| `node.rename` / `node.move` | | a5 | 小改 |
| `node.depart` | `{ nodeId, handOverTo }` | g | 先 `previewDepart`；确认后 `node.departed`，连着的线 `cut` |
| `node.restore` | `{ nodeId }` | g4 | 30 天内恢复 |
| `node.enterDomain` / `node.leaveDomain` | `{ nodeId, domainId }` | c7 | `domain.member-joined/left`；离开时推送带“失去了什么本事” |

### 3.3 连线

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `edge.connect` | `{ from, to, what }` | b3–4 | 建线 + 约定第 1 版；校验：不连自己、不成环、同图纸 |
| `edge.disconnect` | `{ edgeId }` | h2–3 | `disconnected`；之后的东西进 `hoarded` |
| `edge.reconnect` | `{ edgeId }` | h4 | `connected`；投递 hoarded；推送带“攒着的 N 件活交过去了” |
| `edge.remove` | `{ edgeId }` | b6 | `removed`（可撤销） |
| `edge.retarget` | `{ edgeId, to }` | g3, h4 | `retargeted` |
| `edge.setContract` | `{ edgeId, what, terms }` | b3 | `contract-changed`，`by: user` |

### 3.4 圈

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `domain.setShape` | `{ domainId, shape }` | c | 小改 |
| `domain.rename` | `{ domainId, name }` | c7 | 小改 |
| `domain.setSetting` | `{ domainId, key, value, nodeId? }` | l2 | 校验 key 在 `adjustable` 内、值在范围内；继承的圈超出回 `locked`。**作用于母体定义时（所有图纸生效），回执带 `confirmAllSheets: true`，界面先确认再发第二条**（Athena 清单一.11） |
| `domain.talk` | `{ domainId, text }` | c4, l2 | 转给圈主（第一版由母体队长代答） |
| `domain.create` | `{ name, gives, shape, members }` | c1–c6 | **第一版界面不出按钮**（A6）。规则：若 `shape: 'frame'` 且框住了已有框的队员 → **后台自动改 `loop` 并照常建成**，回执 `{ ok: true, note: '「出图的」已经在「会思考」框里了，所以这个圈画成了环绕圈。' }`。**这句说明以 toast 推送出现在图上，带“撤销”**——系统替用户改了东西，必须看得见、能反悔（Athena，W28 第 1 轮定）。界面不用再发第二条。 |
| `domain.enterByDrag` | `{ nodeId, domainId }` | c7 | = `node.enterDomain`；拖进去用这个名 |

### 3.5 批注

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `annotation.create` | `{ anchor, text }` | f2–3 | `created`；立刻给被钉的那位发消息 |
| `annotation.cancel` | `{ annotationId }` | — | `cancelled`；通知那位“算了” |
| `annotation.reply` | `{ annotationId, text }` | f | 追加用户的话，转给那位 |

### 3.6 商量

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `negotiation.decide` | `{ id, choice: 'a' \| 'b' \| { text } }` | e7 | `decided`，`by: user` |
| `negotiation.grant` | `{ id, rounds }` | e7 | `budget-granted`；恢复转发 |
| `negotiation.talk` | `{ id, text }` | e4 | 插一句，两位都收到，不算一轮 |
| `negotiation.pause` | `{ id }` | e4 | 挂起这场 |

### 3.7 认知与回流

| 命令 | payload | 场景 | 后台做什么 |
|---|---|---|---|
| `pit.return` | `{ pitId }` | m2 | 用户点头 → 母体 `Lesson` + `pit.returned` + 通知其他图纸 |
| `pit.keepLocal` | `{ pitId }` | m1 | 关掉那个按钮 |
| `lesson.apply` | `{ lessonId, how }` | m3 | `lesson.applied`；图上“继承的经验”虚线记号 |

### 3.8 撤销与恢复

| 命令 | payload | 后台做什么 |
|---|---|---|
| `undo` | `{ changeId?: ChangeId }` | 不带 id：撤销最近一条可撤销的；带 id：撤那一条（它之后若已有别的大改，回 `conflict`，人话“后来又改过了，撤不了这一条”） |
| `redo` | `{}` | 重做最近一条被撤销的 |
| `restoreTo` | `{ version }` | persistence 4.2：快照 + 重放 |

**撤销粒度 = 界面上一个 toast。** 所有可撤销动作共用一个撤销栈（跨加人 / 连线 / 商量改动）。`Push.toast` 带 `changeId`，每条提示上的“撤销”撤它自己那条（Athena 清单 §7）。

### 3.9 任务与锁：在等锁时能做什么（2026-12-01 加，W87）

活怎么走、锁怎么拿见 negotiation-runtime §2.5 和 hypergraph-model §2.10。这里只定用户按的那三下。**活的四种样子（在等锁 / 已投递 / 在干 / 已完成）走 `SheetView.nodes[].tasks`，随 `sheet.changed` 整份推过来**——图纸小，不另开一种推送；每一步都是改动流里的一条 `task.*`，所以过程记录里也有。界面不自己算“在等锁”，只画后台给的 `delivery` 和 `waitingFor.label`。

| 命令 | payload | 后台做什么 | 回执 |
|---|---|---|---|
| `task.stop` | `{ taskId }` | 叫停。任何未完成的活都能叫停：`delivery → done`、`outcome: 'stopped'`；已送出的给队员发“这件不用做了”；放锁，队首接上；告诉队长 | `note`：“已叫停：重排第 3 页” |
| `task.reassign` | `{ taskId, to }` | 换人。任务留着，换到 `to` 名下重新排队；原队员若已在干，收到“这件交给别人了”，它的锁放掉；告诉队长 | `note`：“「重排第 3 页」改交给「排版的」了” |
| `task.shelve` | `{ taskId }` | 让它先干别的。**只对 `waiting-lock` 的活有效**；离开队列，`delivery → shelved`，这位队员空出来；告诉队长，队长可 `task.resume` 重新排队 | `note`：“「重排第 3 页」先放着，「出图的」去干别的了” |
| `task.resume` | `{ taskId }` | 把一件先放着的活重新排队（用户也能点） | `note`：“「重排第 3 页」重新排队了” |

- 对一件 `shelved` 的活点叫停、对一件已送出的活点“先放着”、换到一位不在了或没出生的队员：回 `conflict` 或 `assembling`，人话照第 7 节。不悄悄改成别的动作。
- 这四条都是流改动（不可撤销——“叫停”不能靠“撤销”变成“没叫停过”），但都进过程记录，也都能用 `task.resume` / 重派再来一次。
- 换人后，新队员身上若已有活，这件排在它后面（`teammate` 锁）；界面照常显示 `waitingFor`，不假装已经在干。

---

## 4. 推送：后台变了，告诉界面

```ts
type Push =
  | { kind: 'sheet.changed'; sheetId; view: SheetView; changes: { id; note; undoable }[]; say?: string; lost?: string }
  //   整份新 SheetView（图纸小，整份比算 diff 省事且不会错）
  //   say：队员自我介绍气泡「管时间线的：你好，我负责管这个项目的时间线和进度。」
  //   lost：「离开了「会调研」，不再会上网找资料」
  | { kind: 'toast'; sheetId; changeId?: ChangeId; text: string; undoable: boolean }
  //   右下角提示。独立成一种，每条带自己的 changeId，它上面的“撤销”撤它自己那条（Athena 清单 §7）
  | { kind: 'sheet.status'; sheetId; status; statusLine }
  | { kind: 'sheet.list'; sheets: SheetSummary[] }
  | { kind: 'conversation'; sheetId; target: ConversationTarget; messages: Message[]; requirements?: RequirementView[]; status?: NodeState }
  //   对话面板多了消息 / 要求页签变了 / 顶部状态变了。按 Message.id 去重（回显先到、推送后到）
  | { kind: 'negotiation.turn'; id; view: NegotiationView; speaking?: 'A' | 'B' | null }
  //   一句话一条推送：带说话人、轮次、原文（Athena 清单三.2 硬要求）。
  //   speaking = 谁正在说（“正在说…”的跳点）；说完再推一条 speaking: null
  | { kind: 'question'; sheetId; question: QuestionView }
  //   QuestionView = { id; negotiationId?; title; text; options: { id; label; note? }[]; suggestedId?
  //                  ; allowCustom: true; allowGrant: boolean; confirmation?: boolean }
  //   confirmation: true = 组队期队长的“我理解你要的是……对吗？”（对 / 不对，改一改），显示在队长的对话面板里（Athena 清单 §12）
  | { kind: 'mother.changed'; view: MotherView }
  | { kind: 'log'; sheetId; entries: LogEntry[] }
  | { kind: 'error'; sheetId?; error: { code; message; whatYouCanDo? } }

interface PantheonClient {
  subscribe(handler: (push: Push) => void): () => void
}
```

**Iris 的用法**：`sheet.changed` 整份替换画布数据（React Flow 的 `nodes`/`edges` 从 `SheetView` 投影）；`conversation` 只更新对话面板；`question` 开“需要你”面板（组队期的确认走同一个，显示在队长面板）；`toast` / `say` / `lost` 是一次性提示。订阅在图纸打开时建，关掉时退；总目录页只订 `sheet.list` 和 `mother.changed`。

**组队期（`assembling`）界面画什么**（Athena 清单 §12）：不给“2/5”进度数字。每位出生一条 `say`，`statusLine` 跟着走；队长的问题和确认走 `question`；总目录卡片显示“正在组队”。

---

## 5. 通道（Atlas 的事，Iris 不用看）

```
Iris (Client)                              Atlas (Host)
PantheonClient ──POST /api/pantheon/command────▶ 串行队列 → 内核 → 储物柜
              ◀──GET  /api/pantheon/events (SSE)── 推送流（按订阅的 sheetId 过滤）
              ──GET  /api/pantheon/…──────────────▶ 读快照
```

- 注册路由：`ctx.inject(['webServer'], …)` → `webServer.register(...)`。先例：`@linxin666/dsh-client-ui-git-graph`（`/git/*` + `/git/events`）、ds-bot（`/api/bot`）。
- 推送 SSE（`text/event-stream`），先例 ds-bot `src/host/feed.js`。
- **桌面版的 fetch 走 IPC 桥**。Atlas 第一周必须验证 SSE 在桌面版能不能通；不通退到轮询 `GET /changes?since=`。
- 认证：用 DSH 自己的信任边界（loopback 即主人）；非主人 Peer 一律拒。
- `PantheonClient` 的类型和实现分两个文件：类型是契约（共用），实现 Atlas 独占。
- **队员在工作台里的状态**（`running` / `idle`）：内核从 DSH 的 `agent/status` 事件读，折进 `NodeView.badge`，走我们的推送。Iris 不直接订阅 DSH。

---

## 6. 对照 Athena 原型：每个场景要什么

逐场景核对过（`原型.html` SCENES a–m + `01-设计语言.md` + `画布在宿主窗口里.html`）。

| 场景 | 原型里的动作 | 契约里 |
|---|---|---|
| a 加一个队员 | 第一屏是一个问题，说一句话队长搭队伍；双击也能加；落卡 + 自我介绍 + 撤销；“…”菜单 | ✓ `node.add`；`Push.say`；`Push.toast`；`NodeView.can`。第一屏入口 = `sheet.create`（**第二步实现**；第一版先打开万神殿自己那张） |
| b 连线 | 按“交给…”拖；能接的亮；松手问“交的是什么”；小箭头；试一次小圆点流；拆线 | ✓ `edge.connect`（`can.retarget` 告诉它谁亮）；`EdgeView.label`；`flow: 'flowing'`；`edge.remove` |
| c 画圈 | 框 / 环绕圈分工明确；起名 + 选本事；小彩点 + 悬停；拖出圈 | ✓ `DomainView.shape`；`NodeView.domains[].inFrame / gives`；`node.leaveDomain` + `Push.lost`。**画圈按钮第一版不出**（A6） |
| d 跟队员说话 | 图纸页右边自带对话面板；顶部“正在工作：…”；三句常用；打字；它回“已改…撤销”；“给它的要求”页签 fresh 标；关窗不打断 | ✓ `getConversation`；`Message.change`；`RequirementView.fresh`；`Push.kind: 'conversation'`；`quickReplies` |
| e 看它们商量 | 琥珀气泡；面板“第 2 轮 · 最多 5 轮 · 已用 40 秒”；三选择；谈成“改了图上的一处…撤销”；过程记录 + 用时花费；5 轮两个主意 | ✓ `NegotiationView`；`EdgeView.negotiationId`（点气泡知道哪场）；`getLog`；`negotiation.*` |
| f 写批注 | 三动作；写一句 + 常用话；钉上“在改”+ 边框发亮；改好变绿 + “已改 1 处 · 看看前后”；贴线上两头看；所有批注面板 | ✓ `AnnotationView`；`badge.state: 'fixing'`；`getPhraseBook('annotate')`；`previewChange`；`getAnnotations` |
| g 加一位请走一位 | 请走前说清后果；走后线断原地“不在了 · 换个人接”；撤销人线一起回 | ✓ `previewDepart`；`EdgeView.state: 'cut'` + `departedName`；`node.restore` |
| h 先断开 | 两个选择分得清；缺口 + 标签；上游“攒着 N 件活”；接回自动交 | ✓ `edge.disconnect/reconnect`；`EdgeView.hoarded`；`NodeView.hoarding` |
| i 总览循环 | 四步；中途加人请走断线 | ✓ |
| j 图册怎么翻 | “耳朵”露邻页 + 预览；搜索；“第 3 张 · 共 12 张” | ✓ `listSheets`；`SheetView.header`。搜索在界面做 |
| k 总目录页 | 卡片 + 状态标；筛“需要我”；母体只出现一次 | ✓ `SheetSummary.counts`；`getMother` |
| l 继承的圈 | 实线锁 vs 虚线；只有“调一调”“跟圈主说话”；调的是人话；自己的圈从母体长出来（虚线小连线）；总目录母体一条 | ✓ `DomainView.locked/origin/fromName`；`SettingView` 全人话；`domain.setSetting` → `locked` |
| m 坑回母体 | 记号 → 填好绿 → “交回母体” → “经验 +1” → 别的图纸虚线记号 → 进母体那条 → “用到这张图纸” | ✓ `AnnotationView.kind: 'pit'`；`pit.return/keepLocal`；`LessonView`；`lesson.apply` |
| 宿主窗口 | 宽 1440 / 窄 1024 / 右边 300–380 对话面板 / 底部状态栏 | ✓ 落位见总则 8 |

**三处 ☆ 已和 Athena 对齐**（她的答复在 `docs/design/03-界面需要后台提供什么.md` 第三节）：

1. 图册搜索 / 筛选在界面做——**定**。条件：`SheetSummary.members` 给名单（已加）。
2. “耳朵”预览只给文字摘要 + 状态标，不要缩略图——**定**。缩略图要每张图纸存快照，第一版不值。
3. derived 圈用 `origin: 'derived' + fromName`；虚线小连线从子圈名牌指向母圈名牌；不加第三种样式——**定**。

---

## 7. 错误怎么说

永远“先说它们在怎么办，再说要不要你出手”。后台生成：

| code | message 例 | whatYouCanDo |
|---|---|---|
| `not-connected` | 「这样连不上，因为「检查的」只收文章，不收图片」 | 「换个接的人，或者先把图转成文字」 |
| `node-busy` | 「「出图的」正在改第 3 页，等它改完再动」 | 「先看别的，它改好了会告诉你」 |
| `budget-exhausted` | 「商量次数用完了，它们在等队长定」 | 「等队长，或者你来定」 |
| `needs-you` | 「需要你定一件事」 | 「去看看」 |
| `locked` | 「这是母体定的，调不了」 | 「想改，跟万神殿说」 |
| `assembling` | 「正在组队，还没好」 | 「稍等」 |
| `sheet-busy` | 「上一轮还在跑，等它做完或者先停下」 | 「先看别的，它做完了会告诉你；着急就先停下」 |
| `sheet-paused` | 「这张图纸先停着」 | 「点“继续”再试；或者直接跟队长说一句」 |
| `conflict` | 「这根线刚刚被队长改过了，刷新一下再试」 | 「刷新」 |
| `unknown` | 「遇到一个问题，它们正在整理」 | 「过一会儿再看；还在的话，看看过程记录」 |

`unknown` 的真实错误进过程记录的内部字段，界面永远不显示英文和编号。

---

## 8. 开工包

### Iris

| 步 | 做什么 | 依赖 |
|---|---|---|
| 1 | 只读投影：`SheetView` → React Flow `nodes`/`edges`；框 / 环绕圈 / 继承圈三种样子；底部状态栏。用 Atlas 的样例 JSON | Atlas 第 1 天的类型 + 样例 |
| 2 | 槽位：`main` 整页 + `sidebar.panellist` 入口 + `shell.bottom` 状态栏 | 无 |
| 3 | 接 `PantheonClient`：`getSheet` + `subscribe`；走通场景 d（对话面板）和 f（批注）——**A0 定的第一块** | Atlas 第 3 天的 HTTP |
| 4 | `question` → “需要你”面板；`toast` / `say` / `lost`；撤销 | — |
| 不依赖 | 任何 DSH Client 运行时值；颜色只用 `--dsw-alias-*`；不 import `dsh-client-ui-primitives` | |

### Atlas

| 步 | 做什么 |
|---|---|
| 第 1 天 | 导出第 1–4 节全部类型的 zod schema + 样例 `SheetView` JSON |
| 第 1 周 | ① **验证桌面版 SSE** ② 储物柜 domain（九张表）+ 母体初始化 ③ 命令流 + 快照 ④ 投影（含所有人话：整句 + `parts`；整句**按用词表过滤禁用词**，见总则 4）⑤ `/api/pantheon/*` |
| 第 2 周 | ① `Port` 接口 + DSH 适配 ② 万神殿七位神搬进内核（见 validate-pantheon 0 节）③ `agent/created` 监听 + 按成员注册 ④ **验证商量取话（☆）** |
| 第 3 周 | 商量中继全流程；`negotiation_status` 工具 |

### 顺序

```
Day 1   Atlas: 类型 + 样例 ─────────▶ Iris: 只读投影 + 槽位
Day 3   Atlas: HTTP + 推送 ─────────▶ Iris: 对话面板、批注（A0 第一块）
Week 1  Atlas: 存储 + 命令流 + 投影 ▶ Iris: 撤销、toast、say
Week 2  Atlas: 搬七位神 + 注册 + ☆  ▶ Iris: 队员面板、队长面板
Week 3  Atlas: 商量中继 ───────────▶ Iris: 商量面板、“需要你”、过程记录
```

**他们现在不动代码。** 这份契约经 Hermes 过目后开工。

---

## 9. 契约的版本规矩

加字段 / 加命令 / 加推送：小版本。改语义 / 删字段：大版本，`apiVersion` +1，旧字段留一版。每次改走 ADR。

---

## 10. 附：给队员的消息标记格式（契约的一部分）

改了要同步改队员的系统提示段。

| 标记 | 用在哪 | 队员回报时 |
|---|---|---|
| `[对话]` | 用户直接说话 | 普通回复 |
| `[批注 #A]` | 批注 | `ack_annotation(A)` / `resolve_annotation(A)` |
| `[商量 #N 第 k 轮]` | 商量转发 | 回复以「商量 #N」开头（或 `reply_negotiation(N)`） |
| `[理解更新 #U]` | 更新单 | `cognition_ack(U, { myChange })` |
| `[任务单 #T]` | 队长派活 | `hand_over` 时带 `T` |

---

## 11. 和 Athena 清单的对账（2026-11-30）

她的两份清单：`04-界面需要后台提供什么.md`（16 条信息 + 15 条动作，按 PantheonClient 写）、`03-界面需要后台提供什么.md`（对着本契约挑出的 14 条缺口 + 三处 ☆ 答复 + 5 条“要写明的”）。逐条对过。

### 11.1 已补进本契约的（不用再谈）

| Athena 的条 | 补在哪 |
|---|---|
| §1 结果能看能下载 | `SheetView.deliveries` + `listDeliveries()`；头部“上线”按钮第一版不出现（A8） |
| §2 上传走 PantheonClient | `uploadFile()` |
| §3 自己发的话先回显 | `CommandReceipt.echo`；推送按 `Message.id` 去重 |
| §4 对话历史的量 | `getConversation(…, beforeMessageId?)`；只给 50 条 + `more`；面板关着推送照发界面丢弃 |
| §5 “已用 40 秒”要会动 | `NegotiationView.startedAt`；`elapsed` 只作初始值 |
| §6 颜色后台发 | `NodeView.accent` / `DomainView.accent`（0–4 色相槽位，存图上） |
| §7 提示的撤销撤得准 | `toast` 独立成一种推送，带 `changeId`；`undo({ changeId? })` |
| §8 新坑 ≠ 新经验 | `SheetSummary.counts.pendingPits` |
| §9 搜“它做的事” | `SheetSummary.members: { name; duty }[]` |
| §10 过程记录分段 | `LogEntry.runId` |
| §11 看看前后要能画 | `previewChange` 返回 `beforeText / afterText / note`；第一版只给文字摘要 |
| §12 组队期画什么 | 推送一节末尾：不给进度数字；`say` 一位一条；确认走 `question.confirmation` |
| §13 商量面板别两套 | `ConversationTarget` 去掉 `'negotiation'`；商量面板只按 `NegotiationView` 画 |
| §14 没有空画册首屏 | 第一版打开即万神殿自己那张；`sheet.create` 第二步 |
| 三.2 商量逐句 | `negotiation.turn` 一句一条，带 `speaking` |
| 三.6 一个撤销栈 | 已是；粒度见 §3.8 |
| 一.2 小圆点对应真实的活 | `EdgeView.flowingThing` |
| 一.6 预计时长 | `NodeView.fixingEta` |
| 一.8 攒活摘要 | `NodeView.hoardSummary` |
| 一.11 改一处所有图纸生效的确认 | `CommandReceipt.confirmAllSheets` |
| 一.14 实时花费 | `SheetView.run.costSoFar` |
| 一.15 轮数后台数 | negotiation-runtime 3.2、9.2（`negotiation_status` 工具） |
| 一.16 一句话孵队伍 | `sheet.create`，第二步 |
| 二.12 上线 | 故意没有 |

### 11.2 和 Athena 商量的三条（第 1 轮谈成，2026-11-30）

| # | 分歧 | 定下来的 |
|---|---|---|
| **A** | 人话由谁组句 | 后台给整句 **+** 结构化 `parts`。**条件**：后台生成整句时按用词表过滤禁用词，替不了的退回 `parts` 由界面兜底。已写进总则 4 |
| **B** | 拖框撞框，后台直接转还是回信号 | **后台直接改成环绕圈并建成**。**条件**：说明以 toast 出现在图上、带“撤销”。已写进 §3.4 |
| **C** | 撤销按条还是按栈 | **按条**；之后有别的大改回 `conflict`。Athena 无意见 |

### 11.3 Hermes 转来的五件事

| # | 事 | 落在哪 |
|---|---|---|
| 1 | 三处 ☆ | §6 末尾，已定 |
| 2 | 槽位与《画布在宿主窗口里》一致 | 总则 8：`main` 整块 + 自带对话面板 + `shell.bottom` 状态栏。一致 |
| 3 | ADR-003/008 引用 Athena 的框 / 环绕圈 / 兜底 | ADR-003 已有演进说明；ADR-008 本轮补 |
| 4a | 工具箱第一版放哪些本事 | 写死在 hypergraph-model §2.8（下表） |
| 4b | 第一屏答完问题后是“队长先搭好给你看”还是空的 | **前者**（A5 = 先孵出队伍）。`sheet.create` 回执是 `assembling` 的空壳图纸，队伍一张张出现，**不是**给用户一张空图自己搭 |
| 5 | 所有“依赖待拍板”的 ADR 标“已定” | 13 条已全标 |

**工具箱第一版的本事**（A10 定了有它，内容没定；按产品定义 03 和 A7 对齐后写死）：

| 本事 | 逻辑名 | 给谁 | 对应宿主的什么 |
|---|---|---|---|
| 读文件 | `fs.read` | 全体队员 | `dsh-tool-fs` 的 read |
| 写文件 | `fs.write` | 全体队员（在队伍的工作目录内） | `dsh-tool-fs` 的 write / edit |
| 上网查 | `web.search` | 队长开了才给 | `dsh-tool-web` 的 web_search |
| 读网页 | `web.fetch` | 同上 | `dsh-tool-web` 的 web_fetch |
| 用工作台自带的 skill | `skill.use` | 全体队员 | `dsh-tool-skill` |
| 交出一份文件 | `file.deliver` | 终点队员 | `dsh-tool-present` |

**故意不放进第一版**：运行命令（bash / pwsh）——队员是替不懂代码的人干活的，不该在他电脑上跑任意命令（W6 候选 ADR-A6 的建议，这次写死）；发消息到别的服务——A7；生成图片——A10 候选，哪个项目要哪个项目自己加圈。

---

## 12. W52 接线核对：对话与通道的勘误（2026-11-30）

本节修正上面互相矛盾或遗漏的约定；有冲突时以本节为准。原对账单 `contracts-reconcile.md` 留在旧工作区，尚未迁入本仓库；其代码核对基于 2026-11-30 的快照。这里是契约要求，不等于代码已经实现。

### 12.1 命令、回显和真实来源

- `PantheonClient.command(sheetId, cmd: Command): Promise<CommandReceipt>`；传输时再封装 `{ commandId, sheetId, type, payload }`，其中 `type` 和 `payload` 必须来自同一条 `Command`。第 3.1 节的 `sheet.open` **返回回执，不返回 `SheetView`**；需要图纸时另调 `getSheet`，画面以快照和推送为准。
- 总则 3 的例外：`node.talk` 成功回执 **必须**带 `echo: Message`；界面可立即显示，随后以同一 `Message.id` 与对话快照合并去重。`ok: false` 不显示成功消息，输入内容应保留或可恢复。回显表示宿主已接收，不代表队员已读或已回复。会话里是用户原话，显示时去掉平台内部的 `[对话]` 标记；不虚构另一条会话消息。
- 第 3 节的 `annotation.create`、`annotation.reply` 回显按 **§12.5 的逐接收会话回执**执行；单目标兼容期才带旧 `echo`。多会话不能共用一个消息编号。`negotiation.talk` 的商量面板仍以 `NegotiationView` 为唯一来源，其多目标回显若未提供真实会话对应关系就不能声称已符合原回显要求。
- 直接对队员说的话，包括队员暂时不在运行时，必须保留真正用户来源 `source.kind: 'user'`、同一条已接收消息的编号和原文；重新打开能读到。不能为唤醒队员把用户的话记成队长写的。平台转交任务与用户直接说话的来源分别记录，均不自造会话事件类型（ADR-012）。

### 12.2 对话快照、分页和推送

- `getConversation(sheetId, target, beforeMessageId?)`：每页最多 50 条、按会话中稳定顺序从旧到新；不带游标给最新一页，带游标给**严格早于**该消息的上一页。`more` 仅在该页之前确实还有消息时为真，恰好 50 条且再无更早消息时为假。未知或不属于当前会话的游标要明确报错，不把最新一页或空白伪装成成功；可反复往前取，不只支持第二页。内部系统说明若与会话消息混排，也要遵守同一顺序和分页，不凭时间相等时随机排序。
- `Push` 中的对话推送沿用第 4 节的 `status?: NodeState` 字符串；新增可选 `statusNote?: string` 传状态说明。`statusNote` 只在带 `status` 时使用，空字符串表示清空说明。读取对话时的 `Conversation.status?: { state: NodeState; note: string }` 保持不变。这是兼容原字段的补充；Atlas 的对象形 `Push.status` 应改回原约定。
- 推送 `messages` 是**最近最多 50 条的快照**，不是完整历史；界面按 `Message.id` 合并，保留已经加载的更早页与尚未被快照确认的回显。快照和推送先后任意；只在相同编号确实出现在真实快照时消除该条回显，不能收到任意推送就清空全部回显。切换图纸或队员后，旧请求、旧回执和旧推送不能落进新面板。读取失败或发送失败须让用户知道，不能吞掉。
- 目标只有一个真实会话：`{ kind: 'node', id }` 指该队员；`captain` 指当前图纸队长；`domain` 指圈主，**没有圈主时指母体队长**（§12.4）。读取可保留入口对应的标题，同一人不同入口仍是同一段会话，不复制消息。推送规范目标为实际接话人的 `{ kind: 'node', id }`；跨图纸的母体代答与会话标识按 §12.4–12.5 处理。兼容期可同时接收旧的 `captain` / `domain` 目标；界面依据后台给的真实会话身份和队员编号识别别名，不能把名字当编号。旧推送在至少一个版本保留兼容并明确标记，再退役。
- 商量面板唯一依据仍是 `NegotiationView`、`getNegotiation` 和 `negotiation.turn`；没有第二种 `ConversationTarget: 'negotiation'`。用户插话走 `negotiation.talk`，是否持久化及其会话编号见对应运行时实现，不复制出另一份商量事实。

### 12.3 颜色、附件和通道

- `NodeView.accent`、`DomainView.accent` 均为必填的 `0 | 1 | 2 | 3 | 4`，由后台分配并随图持久保存；真实编号是不透明值，界面不得写死 `hermes` 或自行推导颜色。
- `FileHandle = { name: string; size: number; mime?: string; bytes?: ArrayBuffer }`。接入上传时非空文件必须提供与 `size` 一致的真实字节，不能把缺失的字节替换为空文件并报告成功；空文件例外。未实现时如实返回未做好；第一版附件能力是否交付以实现与验收为准。
- DSH 0.2.2-rc.5 的共享 API 入口应使用 `ctx.connection.fetch.register` 注册 `/api/pantheon/*` 精确路径，只支持 `GET` / `HEAD` / `POST`；非所有者由宿主拒绝。第 5 节把 `webServer.register` 当成通用入口、把桌面协议称为“IPC 桥”均为旧表述。流可以定时结束并携游标接回；补发窗口不足或宿主重启时明确告知并重新读取快照，不声称永不丢失。桌面壳实际端到端效果仍须独立验收，不能把 Node 本地流测试当成桌面通过。参见 ADR-011 演进说明。
- 总则 7 的版本表示和迁移方式已在 **§12.6 定案**；此前两份类型包除 `SheetView` 外未统一携带版本，**定案不等于已实现或已验证**。旧调用须按 §12.6 保留至少一版。

### 12.4 已定：没有圈主时由母体队长代答（2026-12-01）

Hermes 确认遵循 ADR-008：**有圈主找圈主；没有圈主找母体队长。** 后者是看管母体定义的万神殿队伍队长；母体定义表本身没有队员。不静默改派到当前项目队长，不硬编码队员名字、编号或图纸编号。若母体队长尚不可用，明确报告“暂时找不到负责这项本事的队员”，保留用户输入，不虚报送达。

从项目图纸的圈入口进入时，后台解析到母体队长的真实会话，按 §12.5 返回会话身份并推送；不能复制一份对话到项目图纸，也不能借此开放项目之间任意直连。`captain` 仍指**当前图纸**队长；万神殿图纸上的队长恰好也是母体队长时，两种入口指向同一会话。之前 §12.2 把本图纸队长作为兜底是错误记录，Atlas 须修正；圈对话的真实接线仍待实现与验收。

第 12.1 节的“用户原话”指正文须完整保留；会话存储仍可按 ADR-012 在正文前加 `[对话]` 标记，显示时不露出标记。

### 12.5 已定：批注发给多位时怎样回显（2026-12-01）

一条批注仍是图上的一条事实、一条创建改动；发到两位队员，是两个会话各接收一条原生消息。**回显按实际会话分别对应，不能拿一个人的消息编号冒充另一人的。** 本节是新增契约，不表示代码已经完成。

```ts
// 不透明编号：同一个原生会话的不同入口拿到相同 conversationId；
// 新建了另一段原生会话时必须换编号。message.id 只在同一会话内用于去重。
type ConversationId = string
type Recipient = { sheetId: SheetId; nodeId: NodeId }
type AnnotationDelivery =
  | { recipient: Recipient; state: 'accepted'; conversationId: ConversationId; echo: Message }
  | { recipient: Recipient; state: 'pending' | 'failed' | 'unknown'; note: string }
type AnnotationReceipt = {
  annotationId: AnnotationId
  commandId: string
  deliveries: AnnotationDelivery[]
}
// 投影只带引用，不复制会话正文；accepted 的编号可从会话重新读取。
type AnnotationDeliveryRef =
  | { recipient: Recipient; state: 'accepted'; conversationId: ConversationId; messageId: string }
  | { recipient: Recipient; state: 'pending' | 'failed' | 'unknown'; note: string }
type AnnotationDeliveryBatch = { commandId: string; deliveries: AnnotationDeliveryRef[] }
// annotation.create / annotation.reply 的 ok:true 回执增加 annotation: AnnotationReceipt。
// AnnotationView 增加 deliveryBatches: AnnotationDeliveryBatch[]；
// Conversation 和 conversation 推送各增加 conversationId: ConversationId。
// 重试仅针对一个明确 failed 的接收者：
// { type: 'annotation.retryDelivery', payload: { annotationId, originalCommandId, recipient } }
// 其余回执保持原样；旧 echo 字段至少保留一个版本，见下。
```

- 贴在线上时，两端实际接收者各列一项；同一原生会话被两个入口指到时只投一次。贴在队员、队长或圈上也先解析实际接收者；无圈主遵循 §12.4。目标在命令开始时固定，找不到任何接收者则明确失败，不创建“已经通知”的假象。
- `accepted` 必须在对应宿主会话**确认接收后**填写，`echo.id` 是该会话的原生消息编号，正文是用户原话；已接收不代表已读或已改。`pending` 是尚未确认；`failed` 只用于明确没送到；`unknown` 是可能送到但结果不确定。后三种不伪造 `echo`。一条批注的不同接收者可以有不同状态。
- `ok: true` 只说明批注及其图纸改动已保存，不承诺所有人都收到了。若有 `pending`、`failed` 或 `unknown`，回执 `note` 和图上状态须如实说清；不能报“都已收到”。`ok: false` 只用于确定图纸改动没有提交；若提交结果不明，提示核对图纸，不能让界面盲目重发。回执、图纸推送和可撤销提示共用该批注实际的 `changeId`。
- 同一操作的 `commandId` 和每个接收者的状态、已确认的 `conversationId` 与原生消息编号可恢复；图纸只持引用，队员会话仍是说话记录的事实来源（ADR-003、007、012）。崩溃或重试时先按原操作编号核对；已确认的接收者不重发，结果未知的先查原生会话，查不清就保持 `unknown` 并提示，**不能把“恰好一次”当作已经保证**。客户端不自动用新 `commandId` 重发。
- `getConversation` 的 `Conversation` 和 `conversation` 推送新增 `conversationId: ConversationId`；同一真实会话经队员、队长、圈入口打开时一致。推送的 `sheetId` 是当前订阅的入口图纸；`target` 是实际接话人的 `{ kind: 'node', id }`，母体代答时该队员可以属于万神殿图纸。`conversationId` 让界面识别别名，不要求接话人必须出现在当前图纸。界面只把回执放进匹配的会话，以 `(conversationId, Message.id)` 合并推送、回执和历史；切换期间迟到的结果不能串到别处。
- 批注投递状态变化后，后台通过 `sheet.changed` 推送更新后的 `AnnotationView.deliveryBatches`；重开后 `getAnnotations` 和 `getSheet` 都能读回同样的引用。已确认的原文从相应会话读取，图纸不保存第二份会话消息。失败与不确定状态应让用户看见。
- 只有明确 `failed` 的接收者才可调用 `annotation.retryDelivery`：请求自身有新的 `commandId`，`originalCommandId` 始终指原批注操作，后台按原操作和接收者串行核对、更新原批次，不另建批注；本次重试在改动流记一笔不可撤销的投递记录，回执的 `changeId` 指这笔记录，`annotation.commandId` 仍指原操作。`accepted`、`pending`、`unknown` 不能盲目补发；未实现安全重试前不展示必然失败的重试按钮。
- 兼容期：新增字段对旧界面是可忽略的附加字段；原单个 `echo` **只在确实只有一位接收者且已接受时**与那条原生消息相同，多接收者时不填，绝不任意选一个冒充全部。旧后台不返回逐人状态时，新界面标“状态未知”，不当成全员已接收；保留旧入口至少一个版本。
- 验收：一根线两端收到相同正文但各有本会话编号；回执与推送先后颠倒、重复推送、面板切换和两条消息恰好同号时均不串不重；一人接收另一人失败或结果未知时图纸仍有一条批注并分别显示；重启、重读、重试不重复投递已确认的人；单接收者旧界面仍可显示旧 `echo`。

### 12.6 已定：响应和推送怎样标接口版本（2026-12-01）

**接口版本属于通道，不是图纸版本。** 保持 `PantheonClient` 的读方法返回原来的对象或数组，不给数组硬加属性；把版本放在每个 HTTP 响应头，并在每条推送上带版本。下面是目标约定，现有实现未全部满足。

```ts
type ApiVersion = 1
// Pantheon HTTP 成功、失败和 SSE 响应：X-Pantheon-Api-Version: 1
// 新客户端请求：X-Pantheon-Accept-Api-Version: 1
// 每条 SSE push 的 JSON 仍为原 Push 的扁平结构，附加：
type VersionedPush = Push & { apiVersion: ApiVersion }
// hello 帧也有 apiVersion；SheetView.apiVersion 保留并须与通道一致。
```

- 响应头覆盖所有 Pantheon 读、命令、上传的成功和失败，包括数组、空结果、错误以及 SSE 响应；宿主在请求到达 Pantheon 路由前就拒绝的响应不冒充由 Pantheon 标过版本。SSE 每次建立都校验响应头和 `hello.apiVersion`；每条 `push` 都校验自身 `apiVersion` 与之相同。客户端内部生成的错误也明确标明其本地来源，不假装是后台推送。
- 新客户端发送所支持的版本；后台不支持时返回 HTTP 406 和 `X-Pantheon-Supported-Api-Versions`（逗号分隔，如 `1`），给可显示的人话错误，不执行命令。收到不支持、不一致或缺失的版本时，新客户端停止消费该响应或流并提示更新；**没有版本不是已经验证为版本 1**。重连时重新校验，不用上次的版本冒充这次。
- 第一阶段后台先给原地址补响应头和扁平推送字段，保持原 JSON 形状、方法返回类型和原字段；未带请求版本的旧客户端仍按 v1 处理，至少保留一个发布版本。新客户端再开始请求并验证版本；旧后台没有版本时不能宣称兼容通过。校验放在 `PantheonClient` 的通道层，界面组件仍只看原方法结果。
- 不兼容变更升接口**主版本**，使用独立的版本化地址或等效隔离路由；旧 v1 地址和载荷至少保留一个发布版本并标注退役，不把 v2 的不同结构悄悄塞给旧客户端。可兼容新增字段不改主版本。`SheetView.sheet.version` 是图纸的大改版本，`Change.seq` 是改动顺序，SSE 的 `id` 是补发游标；三者均不得当接口版本使用。
- 验收：对象和数组的成功响应、命令回执、上传与错误都有响应头；hello 和每条 push 均有且版本一致；缺失、未知和不一致均不能静默通过；旧客户端接新版后台的 v1 读、写、订阅仍可用；至少保留一个版本的旧路径；重启或补发窗口不足仍按 §12.3 重读快照。上述都需在真实通道分别测试，文档定案不等于通过。

### 12.7 W87 新增一览：任务、锁和队长负荷（2026-12-01）

本节只是索引，定义在上面各节。均为新增字段和命令，旧界面可先忽略；**不表示代码已经实现**。

| 加了什么 | 在哪 | 谁要做 |
|---|---|---|
| `NodeState` 多一个 `'waiting-lock'`；`NodeView.tasks: TaskView[]`；`SheetView.locks: LockView[]` | §1 | Atlas 投影；Iris 画第四种状态（Athena 出样子） |
| 四条命令 `task.stop / reassign / shelve / resume` | §3.9 | Atlas 内核；Iris 在“在等锁”的活上出三个动作 |
| `SheetSummary.captain: CaptainLoad`；`MotherView.captains` | §2 | Atlas 记账；Iris 在总目录卡片画“队长有点忙 / 需要母体” |
| 锁的规则（七条）、四种样子怎么走、母体督察队长 | hypergraph-model §2.10 · negotiation-runtime §2.5、§3.9 · ADR-015、ADR-016 | Atlas 实现；Theseus 按三处验收项验 |

验收（三处，都是真实跑才算）：① 两位队员同时被派会改同一根线的活，后派的显示“在等锁 · 在等「甲」· 排第 1”，甲完工后它自动变成“已投递”再“在干”；② 用户对它点“换人”“先放着”“叫停”，图上、队里、队员收到的话三处一致，锁不丢不重；③ 一位队长攒到 5 条没读的回报，总目录卡片标“需要母体”，母体队长收到一条带三个数的消息，持续过线 30 分钟内不重复。

---

## 13. W119 / W123 对账：负荷里的“不知道”、“试一次”什么时候不开始、在场名额（2026-12-01）

本节只是索引，定义在上面各节。是 2026-12-01 晚对出来的：文档说的和代码做的不一致，现在两边对齐。**不表示代码已经实现。**

| 事 | 定成了什么 | 在哪 | 谁要做 |
|---|---|---|---|
| 队长负荷里读不到的数 | `CaptainLoad.unreadReports`、`silenceSeconds` 改 `number \| null`；`null` = 不知道，不写 0。`openDelegations` 必填。带 `null` 不参与判级，界面照实说 | 总则 9、§2；negotiation-runtime §3.9；ADR-016 | Atlas 改契约和内核（`captainLoadOf`、`judgeCaptainLoad`、`describeCaptainLoad`；没有队长的图纸不再回“三个 0、正常”）；Iris 画“不知道” |
| 三个数什么时候算 | 每次读现算（工具、总目录、母体视图），不缓存、不过期 | negotiation-runtime §3.9 | Atlas |
| 什么时候查过线 | 任何改动进流都查；静默有一个“有未决才上”的钟 | negotiation-runtime §3.9；ADR-016 | Atlas |
| “试一次”什么时候不开始 | 由图纸状态推出：`idle` / `done` 能跑；在忙、需要你、先停着、组队中、母体都不能。新增必填 `SheetView.cantRun`，原因五个词 | §1、§3.1、§7；negotiation-runtime §1、§2.1 | Atlas（判定、命令、投影）；Iris（亮不了时的原因和动作）；Athena 瞄一眼状态栏多的一句 |
| 新的错误码 | `ErrorCode` 多 `sheet-busy`、`sheet-paused` | §7 | Atlas 改契约；Iris 不当普通提示处理——按 §1 照 `cantRun` 给原因和对应的动作 |
| 在场名额 | 是宿主的用户设置，内核不记这个数；宿主拒了才排 `capacity` 锁 | hypergraph-model §2.10 第 5 条、§5；ADR-015 演进说明 | Atlas（适配层把宿主的拒绝转成 `waiting-lock`）。bundle 两项都不配，用宿主默认（深度 1、每棵树 8 个在场名额）——内核只用到深度 1；队员多于名额时活排队，想放宽由用户在宿主“插件 → 子智能体”页自己调（Hestia 已定） |
| 工具名的写法 | 工具名一律下划线，和代码一致（`captain_load`、`task_assign`、`negotiation_status`……）；命令名、改动名不变 | negotiation-runtime §9；各处 | 无，只是文档 |

验收（真实跑才算）：① 宿主不报收件箱大小时，总目录卡片写“不知道它压着几条”，不写“一切正常”，也不报过载；② 一轮在跑时按「试一次」，回「上一轮还在跑……」，按钮亮不了、原因看得见，直接对队长说话照常；按“先停下”后原因变成“先停着”，点“继续”后恢复；③ 队长闲下来、带着没读的收件静默满 10 分钟，中间全队没有任何动静，母体队长仍收到一条；没有未决时不出声。

---

## 14. W284 接缝：页头下那条常驻说明（2026-12-03）

定义在 §1 的 `SheetView.standingNotice`，这一节只是对口径。**代码已做**（`packages/contract/src/schema.ts` 带着这一位，内核和适配层有测试钉着）；ADR 和定稿的字还欠着，见最后两行。

起因：队伍是用宿主默认模型生的，宿主关掉、宿主默认空着了、再开——图纸写着“一切正常”，可队长其实叫不醒，这件事只走了一条几秒就没了的提示条（要宿主默认空着才碰得到，正常使用碰不到：装了 `dsh-base` 的宿主把默认模型写死了；复现是手改宿主配置做的）。现在这类事记在出错的队员身上，图纸据此说“需要你”，页头下留一条不自己消失的说明。

| 事 | 定成了什么 | 在哪 | 谁要做 |
|---|---|---|---|
| 字段 | `SheetView.standingNotice?: { reason: 'birth-refused' \| 'node-problem'; message: string; whatYouCanDo?: string }`：顶层，紧挨 `statusLine`。整句照抄、不拼；这一位不在就不画 | §1；`packages/contract/src/schema.ts` | Atlas 投影（已做）；Iris 画成 Athena 07 号定稿的样子 |
| 和 `birthRefused` 的对应 | `reason: 'birth-refused'` ⟺ 图纸档案上 `birthRefused` 在（队伍出生成功时清，说明跟着消失）；`reason: 'node-problem'` ⟺ 有队员身上带着出错的标记（它再动起来、说话，或者被叫活时清） | 内核 `project.ts`（`standingNoticeOf`） | 无，只是说明 |
| 多位队员同时带着 | 现在如实给排在前面的那一位；怎么说更好待定 | §1 | Athena |
| 字 | 没配 AI 那一类照抄 Athena 已定稿的两句（07 号）；一般出错的两句是占位，待定 | `packages/dsh-adapter/src/phrases.ts`、内核 | Athena |
| “试一次” | 不因为队员带着标记而暗掉（这是后台的规矩；界面上那颗按钮这一版还点不了，主线原有）：按下去，话送不到回的就是说明上那两句；配好 AI 之后，这一下正好把队长叫活、说明清掉 | §3.1 | 后台无；界面那颗按钮要能点归前端，不在这份里 |
| 版本 | 加一个可选字段，算小版本，`apiVersion` 不动 | §9 | Daedalus 记 ADR |

验收（真实跑才算；页头下那两行和能点的“试一次”前端还没做，眼下只能照通道返回的图纸来核）：① 宿主默认被清掉后重启，没人碰图纸，页头下就有那两行，图纸说“需要你”；② 配好 AI，再按“试一次”，说明当场消失、这一轮开始；③ 活着的队员出一次错，说明出现；它再动起来，说明消失，中间不需要有人来读。
