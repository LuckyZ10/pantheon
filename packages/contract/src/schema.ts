/**
 * 契约的源头：每一条类型都用 zod 声明一遍，类型从这里推出来。
 *
 * 依据：docs/architecture/contracts.md 第 1–4 节（Daedalus 定稿）。
 * 改这里 = 改契约 = 走设计决定（contracts.md 第 9 节：加字段是小事，
 * 改意思、删字段要升 apiVersion，旧字段至少留一版）。
 *
 * 这份文件只有 zod，不碰 DSH，不碰界面。界面用 `import type` 拿类型
 * （pantheon-contract），宿主用这里的 schema 校验收到的每一条命令。
 */
import { z } from 'zod'

/** 契约的版本号。每个响应和每条推送都带着它。 */
export const API_VERSION = 1 as const

// ---------- 编号（第一版都是普通字符串） ----------
export const SheetIdSchema = z.string().min(1)
export const NodeIdSchema = z.string().min(1)
export const EdgeIdSchema = z.string().min(1)
export const DomainIdSchema = z.string().min(1)
export const NegotiationIdSchema = z.string().min(1)
export const ChangeIdSchema = z.string().min(1)
export const RunIdSchema = z.string().min(1)
export const AnnotationIdSchema = z.string().min(1)

export type SheetId = z.infer<typeof SheetIdSchema>
export type NodeId = z.infer<typeof NodeIdSchema>
export type EdgeId = z.infer<typeof EdgeIdSchema>
export type DomainId = z.infer<typeof DomainIdSchema>
export type NegotiationId = z.infer<typeof NegotiationIdSchema>
export type ChangeId = z.infer<typeof ChangeIdSchema>
export type RunId = z.infer<typeof RunIdSchema>
export type AnnotationId = z.infer<typeof AnnotationIdSchema>

// ---------- 几何 ----------
/** 框：一个矩形。 */
export const FrameSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
/** 环绕圈：一条闭合路径的采样点。 */
export const LoopPathSchema = z.object({ points: z.array(z.object({ x: z.number(), y: z.number() })) })
export type Frame = z.infer<typeof FrameSchema>
export type LoopPath = z.infer<typeof LoopPathSchema>

// ---------- 人话的零件（contracts 总则 4） ----------
/** 一句人话拆开后的零件：谁、做了什么、动了什么。整句替不了的时候，界面拿它兜底组句。 */
export const PartsSchema = z.object({ who: z.string(), did: z.string(), what: z.string() })
export type Parts = z.infer<typeof PartsSchema>

// ---------- 1. 读模型 ----------
export const SheetStatusSchema = z.enum(['idle', 'working', 'negotiating', 'needs-you', 'paused', 'done', 'assembling'])
export type SheetStatus = z.infer<typeof SheetStatusSchema>

export const NodeStateSchema = z.enum(['idle', 'working', 'negotiating', 'needs-you', 'fixing', 'done', 'paused', 'queued', 'waiting-lock'])
export type NodeState = z.infer<typeof NodeStateSchema>
//   waiting-lock（2026-12-01 加，W87）：在等锁。永远不能画成“空闲”。

/** 一件活的编号。 */
export const TaskIdSchema = z.string().min(1)
export type TaskId = z.infer<typeof TaskIdSchema>

/** 锁有四种：这位队员的会话 / 图上的一样东西 / 共用的工作树 / 在场名额（hypergraph-model §2.10）。 */
export const LeaseKindSchema = z.enum(['teammate', 'fact', 'workspace', 'capacity'])
export type LeaseKind = z.infer<typeof LeaseKindSchema>

/** 一件活的四种真实样子（contracts §1、negotiation-runtime §2.5）。“派了”和“动了”是两回事。 */
export const TaskDeliverySchema = z.enum(['waiting-lock', 'delivered', 'running', 'done', 'shelved'])
export type TaskDelivery = z.infer<typeof TaskDeliverySchema>

export const TaskViewSchema = z.object({
  id: TaskIdSchema,
  /** 人话：「重排第 3 页」。 */
  title: z.string(),
  delivery: TaskDeliverySchema,
  /** 只有 done 时有：已交出去 / 叫停了 / 没做成。 */
  outcome: z.enum(['handed-over', 'stopped', 'failed']).optional(),
  /** 「在等「会调研」改完那根线 · 排第 2」。label 是整句人话，界面照抄。 */
  waitingFor: z.object({
    kind: LeaseKindSchema,
    holderName: z.string(),
    position: z.number().int().positive(),
    since: z.string(),
    label: z.string(),
  }).optional(),
  /** 这件活此刻占着什么。 */
  locks: z.array(z.object({ kind: z.enum(['fact', 'workspace']), label: z.string() })),
  since: z.string(),
  updatedAt: z.string(),
  /** 后台算，界面不自己判断。 */
  can: z.object({ stop: z.boolean(), reassign: z.boolean(), shelve: z.boolean() }),
})
export type TaskView = z.infer<typeof TaskViewSchema>

/** 这张图纸此刻的一把锁：谁占着、后面排着几件。 */
export const LockViewSchema = z.object({
  kind: LeaseKindSchema,
  label: z.string(),
  holderTaskId: TaskIdSchema,
  holderName: z.string(),
  since: z.string(),
  waiting: z.number().int().nonnegative(),
})
export type LockView = z.infer<typeof LockViewSchema>

/** 色相槽位。后台分配、存在图上；恢复、撤销、重开都不变。 */
export const AccentSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
export type Accent = z.infer<typeof AccentSchema>

export const DeliveryViewSchema = z.object({
  name: z.string(),
  kind: z.enum(['file', 'preview']),
  note: z.string(),
  howToOpen: z.string(),
})
export type DeliveryView = z.infer<typeof DeliveryViewSchema>

/**
 * 图纸页页头正下方那条常驻说明（Athena 07 号定稿：第一行、第二行都是后台给的整句，界面照抄、不拼；
 * 没有这一位，说明条自己消失）。两种来处，界面只认这一位在不在：
 *   - `birth-refused`：这支队伍出生被拒。原因记在图纸档案上（`SheetRecord.birthRefused`，不在本契约里），
 *     队长合上时清——清了这一位就没了；
 *   - `node-problem`：有队员身上刚出过错、还没好。内核内存里的标记：它再动起来、说了话，或者（队长）被叫活时清。
 */
export const StandingNoticeSchema = z.object({
  reason: z.enum(['birth-refused', 'node-problem']),
  /** 第一行：现在怎么了。和底栏那一句（statusLine）是同一句。 */
  message: z.string(),
  /** 第二行：能照着做的一句。 */
  whatYouCanDo: z.string().optional(),
})
export type StandingNotice = z.infer<typeof StandingNoticeSchema>

export const SheetViewSchema = z.object({
  apiVersion: z.literal(API_VERSION),
  sheet: z.object({
    id: SheetIdSchema,
    name: z.string(),
    purpose: z.string(),
    version: z.number().int().nonnegative(),
    status: SheetStatusSchema,
    isMother: z.boolean(),
    assembling: z.boolean(),
  }),
  /** 底部状态栏那一句。后台生成的人话，界面不拼。 */
  statusLine: z.string(),
  /** 页头下那条常驻说明；没有就整个没有（不是空串）。 */
  standingNotice: StandingNoticeSchema.optional(),
  header: z.object({ name: z.string(), index: z.number().int(), total: z.number().int() }),
  /** 继承自母体的圈：最底层，实线带锁。 */
  inherited: z.array(z.lazy(() => DomainViewSchema)),
  /** 项目自己的圈。 */
  own: z.array(z.lazy(() => DomainViewSchema)),
  /** 队长的框：最大的那个。 */
  captain: z.lazy(() => DomainViewSchema),
  nodes: z.array(z.lazy(() => NodeViewSchema)),
  edges: z.array(z.lazy(() => EdgeViewSchema)),
  /** 全部批注（含坑）。 */
  annotations: z.array(z.lazy(() => AnnotationViewSchema)),
  /** 进行中的 + 刚结束的。 */
  negotiations: z.array(z.lazy(() => NegotiationViewSchema)),
  /** 这张图纸此刻的锁：谁占着什么、后面排着几件（W87）。必填：忘了投影要当场暴露，不悄悄显示空闲。 */
  locks: z.array(LockViewSchema),
  undo: z.object({ available: z.boolean(), label: z.string() }),
  canRun: z.boolean(),
  run: z.object({ id: RunIdSchema, startedAt: z.string(), costSoFar: z.string() }).optional(),
  deliveries: z.array(DeliveryViewSchema),
})
export type SheetView = z.infer<typeof SheetViewSchema>

export const NodeViewSchema = z.object({
  id: NodeIdSchema,
  kind: z.enum(['worker', 'captain', 'owner']),
  name: z.string(),
  duty: z.string(),
  roleId: z.string().optional(),
  accent: AccentSchema,
  badge: z.object({ state: NodeStateSchema, label: z.string(), note: z.string() }),
  /** 卡片左下角的小彩点；inFrame = 是他所在的框。 */
  domains: z.array(z.object({ id: DomainIdSchema, name: z.string(), inFrame: z.boolean(), gives: z.string() })),
  layout: z.object({ x: z.number(), y: z.number(), w: z.number().optional(), h: z.number().optional() }),
  departed: z.boolean(),
  /** 「攒着 2 件活，接回再交」。 */
  hoarding: z.number().int().nonnegative().optional(),
  hoardSummary: z.string().optional(),
  /** 秒。它自己报的“两分钟”。 */
  fixingEta: z.number().optional(),
  /** 「缺：会画图」——宿主没有这项本事。 */
  missingTools: z.array(z.string()).optional(),
  /** 这位队员身上的活（W87）。没有活、也不在等锁才是“空闲”。必填，同 locks。 */
  tasks: z.array(TaskViewSchema),
  can: z.object({ talk: z.boolean(), annotate: z.boolean(), depart: z.boolean(), requirements: z.boolean() }),
})
export type NodeView = z.infer<typeof NodeViewSchema>

export const EdgeViewSchema = z.object({
  id: EdgeIdSchema,
  from: NodeIdSchema,
  to: NodeIdSchema,
  state: z.enum(['connected', 'disconnected', 'cut']),
  /** 鼠标放线上那句：「把「管资料的」整理好的资料，交给「出图的」」。 */
  label: z.string(),
  contract: z.object({ what: z.string(), terms: z.array(z.string()), version: z.number().int().nonnegative() }),
  flow: z.enum(['none', 'flowing', 'negotiating']),
  /** 正在交的这一件活是什么。 */
  flowingThing: z.string().optional(),
  hoarded: z.number().int().nonnegative().optional(),
  /** cut 时：「出图的 不在了 · 换个人接」。 */
  departedName: z.string().optional(),
  /** 正在商量时，点气泡要知道是哪场。 */
  negotiationId: NegotiationIdSchema.optional(),
  can: z.object({
    disconnect: z.boolean(),
    reconnect: z.boolean(),
    remove: z.boolean(),
    annotate: z.boolean(),
    retarget: z.boolean(),
  }),
})
export type EdgeView = z.infer<typeof EdgeViewSchema>

export const SettingViewSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.union([z.string(), z.number()]),
  kind: z.enum(['number', 'choice']),
  unit: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  choices: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  scope: z.enum(['sheet', 'node']),
  nodeId: NodeIdSchema.optional(),
  locked: z.boolean(),
})
export type SettingView = z.infer<typeof SettingViewSchema>

export const DomainViewSchema = z.object({
  id: DomainIdSchema,
  name: z.string(),
  gives: z.string(),
  accent: AccentSchema,
  origin: z.enum(['own', 'inherited', 'derived']),
  /** 「继承自「大模型管理」」。 */
  fromName: z.string().optional(),
  locked: z.boolean(),
  shape: z.enum(['frame', 'loop']),
  ownerId: NodeIdSchema.optional(),
  members: z.array(NodeIdSchema),
  layout: z.union([FrameSchema, LoopPathSchema]),
  settings: z.array(SettingViewSchema),
})
export type DomainView = z.infer<typeof DomainViewSchema>

export const AnchorSchema = z.object({
  kind: z.enum(['node', 'edge', 'domain', 'captain']),
  id: z.string().optional(),
  label: z.string(),
})
export type Anchor = z.infer<typeof AnchorSchema>

export const AnnotationViewSchema = z.object({
  id: AnnotationIdSchema,
  kind: z.enum(['note', 'pit']),
  anchor: AnchorSchema,
  text: z.string(),
  pit: z.string().optional(),
  fix: z.string().optional(),
  status: z.enum(['pending', 'fixing', 'done', 'cancelled', 'open', 'filled', 'returned']),
  statusLabel: z.string(),
  replies: z.array(z.object({ byName: z.string(), at: z.string(), text: z.string() })),
  changes: z.array(z.object({ id: ChangeIdSchema, note: z.string() })),
})
export type AnnotationView = z.infer<typeof AnnotationViewSchema>

export const NegotiationViewSchema = z.object({
  id: NegotiationIdSchema,
  parties: z.array(z.object({ name: z.string(), side: z.enum(['A', 'B']) })),
  about: z.object({ label: z.string() }),
  state: z.enum(['open', 'agreed', 'escalated', 'needs-you', 'decided', 'suspended']),
  round: z.number().int().nonnegative(),
  budget: z.number().int().nonnegative(),
  /** 时刻。界面每秒自己算“已用 X 秒”。 */
  startedAt: z.string(),
  /** 打开面板时的初始值；之后界面按 startedAt 算。 */
  elapsed: z.string(),
  turns: z.array(
    z.object({
      side: z.enum(['A', 'B']),
      name: z.string(),
      text: z.string(),
      at: z.string(),
      speaking: z.boolean().optional(),
    }),
  ),
  proposal: z.object({ a: z.string(), b: z.string(), aNote: z.string().optional(), bNote: z.string().optional() }).optional(),
  outcome: z.object({ note: z.string(), changeId: ChangeIdSchema }).optional(),
  canGrant: z.boolean(),
})
export type NegotiationView = z.infer<typeof NegotiationViewSchema>

// ---------- 2. 读：界面开口要 ----------
/**
 * 一位队长的负荷（negotiation-runtime §3.9，W87）。三个数由内核从活的真相算，不另存：
 * unreadReports = 收件箱里此刻躺着的；openDelegations = 派出去没完成的活；
 * silenceSeconds = 距上次干完一轮多久（只在还有没读的回报时才有意义）。
 */
export const CaptainLoadSchema = z.object({
  unreadReports: z.number().int().nonnegative(),
  openDelegations: z.number().int().nonnegative(),
  silenceSeconds: z.number().int().nonnegative(),
  /** ok 正常；watch 留意（“队长有点忙”）；over 过载（“需要母体”，内核已报给母体队长）。 */
  level: z.enum(['ok', 'watch', 'over']),
})
export type CaptainLoad = z.infer<typeof CaptainLoadSchema>

// 第一周的线（§3.9）的数字在内核里判（packages/core/src/captain-load.ts 是唯一出处）；
// 界面不自己算，照抄 level。这里不放运行时的值——本包只出类型（见 index.ts）。

export const SheetSummarySchema = z.object({
  id: SheetIdSchema,
  name: z.string(),
  purpose: z.string(),
  status: SheetStatusSchema,
  statusLabel: z.string(),
  counts: z.object({
    working: z.number().int().nonnegative(),
    negotiating: z.number().int().nonnegative(),
    needsYou: z.number().int().nonnegative(),
    freshLessons: z.number().int().nonnegative(),
    pendingPits: z.number().int().nonnegative(),
  }),
  members: z.array(z.object({ name: z.string(), duty: z.string() })),
  domains: z.number().int().nonnegative(),
  inherited: z.number().int().nonnegative(),
  openedAt: z.string(),
  isMother: z.boolean(),
  /** 这位队长的负荷（W87）。必填：忘了算要当场暴露，不悄悄显示“一切正常”。 */
  captain: CaptainLoadSchema,
})
export type SheetSummary = z.infer<typeof SheetSummarySchema>

export const ConversationTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('node'), id: NodeIdSchema }),
  z.object({ kind: z.literal('captain') }),
  z.object({ kind: z.literal('domain'), id: DomainIdSchema }),
])
export type ConversationTarget = z.infer<typeof ConversationTargetSchema>

export const MessageSchema = z.object({
  id: z.string(),
  by: z.enum(['user', 'node', 'system']),
  text: z.string(),
  at: z.string(),
  /** 「已改：给它的要求里加了一条」那条灰记录。 */
  change: z.object({ id: ChangeIdSchema, note: z.string(), parts: PartsSchema.optional() }).optional(),
})
export type Message = z.infer<typeof MessageSchema>

export const RequirementViewSchema = z.object({ text: z.string(), at: z.string(), fresh: z.boolean() })
export type RequirementView = z.infer<typeof RequirementViewSchema>

/** 一段真实会话的不透明编号（契约 §12.5）：同一原生会话的不同入口拿到同一个；换了原生会话就换编号。 */
export const ConversationIdSchema = z.string().min(1)
export type ConversationId = z.infer<typeof ConversationIdSchema>

export const ConversationSchema = z.object({
  /** 这段对话背后真实会话的编号：队员、队长、圈入口打开同一段会话时相同（契约 §12.5）。 */
  conversationId: ConversationIdSchema,
  title: z.string(),
  subtitle: z.string(),
  /** 顶部一行（契约 §12.2）：读取快照保持对象形——状态名 + 一句说明。推送里的 status 才是字符串。 */
  status: z.object({ state: NodeStateSchema, note: z.string() }).optional(),
  messages: z.array(MessageSchema),
  more: z.boolean(),
  requirements: z.array(RequirementViewSchema).optional(),
  quickReplies: z.array(z.string()),
  canSend: z.boolean(),
})
export type Conversation = z.infer<typeof ConversationSchema>

export const NodeDetailSchema = z.object({
  view: NodeViewSchema,
  cognition: z.array(z.object({ at: z.string(), because: z.string(), changed: z.string(), undone: z.boolean().optional() })),
  tools: z.array(z.object({ name: z.string(), present: z.boolean() })),
})
export type NodeDetail = z.infer<typeof NodeDetailSchema>

export const LogEntrySchema = z.object({
  at: z.string(),
  text: z.string(),
  kind: z.enum(['busy', 'ok', 'talk', 'need']),
  runId: RunIdSchema.optional(),
})
export type LogEntry = z.infer<typeof LogEntrySchema>

export const LessonViewSchema = z.object({
  id: z.string(),
  pit: z.string(),
  fix: z.string(),
  fromSheetName: z.string(),
  usedBy: z.array(z.object({ sheetName: z.string(), how: z.string() })),
  version: z.number().int().nonnegative(),
  deprecated: z.boolean().optional(),
})
export type LessonView = z.infer<typeof LessonViewSchema>

export const MotherViewSchema = z.object({
  domains: z.array(z.object({ id: DomainIdSchema, name: z.string(), gives: z.string(), settings: z.array(SettingViewSchema) })),
  lessons: z.array(LessonViewSchema),
  newLessonCount: z.number().int().nonnegative(),
  skills: z.array(z.object({ id: z.string(), name: z.string(), description: z.string(), source: z.string() })),
  /** 母体督察各队长的全貌（W87）。必填，同 SheetSummary.captain。 */
  captains: z.array(CaptainLoadSchema.extend({ sheetId: SheetIdSchema, name: z.string() })),
})
export type MotherView = z.infer<typeof MotherViewSchema>

export const DepartPreviewSchema = z.object({
  pendingTasks: z.number().int().nonnegative(),
  edgesAffected: z.number().int().nonnegative(),
  keepDays: z.number().int().nonnegative(),
  handOverOptions: z.array(z.object({ id: z.string(), name: z.string() })),
})
export type DepartPreview = z.infer<typeof DepartPreviewSchema>

/** 契约里只写了 `FileHandle`。界面把它当不透明的把手交回来。 */
export const FileHandleSchema = z.object({ name: z.string(), size: z.number(), mime: z.string().optional(), bytes: z.instanceof(ArrayBuffer).optional() })
export type FileHandle = z.infer<typeof FileHandleSchema>

export const FileRefSchema = z.object({ id: z.string(), name: z.string(), size: z.number().optional() })
export type FileRef = z.infer<typeof FileRefSchema>

export const QuestionViewSchema = z.object({
  id: z.string(),
  negotiationId: NegotiationIdSchema.optional(),
  title: z.string(),
  text: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string(), note: z.string().optional() })),
  suggestedId: z.string().optional(),
  allowCustom: z.literal(true),
  allowGrant: z.boolean(),
  /** true = 组队期队长的“我理解你要的是……对吗？”。 */
  confirmation: z.boolean().optional(),
})
export type QuestionView = z.infer<typeof QuestionViewSchema>

// ---------- 3. 写：命令与回执 ----------
export const ErrorCodeSchema = z.enum([
  'not-connected',
  'edge-missing',
  'node-busy',
  'budget-exhausted',
  'needs-you',
  'locked',
  'conflict',
  'assembling',
  'unknown',
])
export type ErrorCode = z.infer<typeof ErrorCodeSchema>

export const ErrorShapeSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  whatYouCanDo: z.string().optional(),
  parts: PartsSchema.optional(),
})
export type ErrorShape = z.infer<typeof ErrorShapeSchema>

export const CommandReceiptSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    changeId: ChangeIdSchema,
    note: z.string(),
    parts: PartsSchema.optional(),
    /** 用户刚发的那句话。界面先插进面板，后到的推送按 Message.id 去重。 */
    echo: MessageSchema.optional(),
    /** 这条改动会影响所有图纸，界面先再确认一遍。 */
    confirmAllSheets: z.boolean().optional(),
  }),
  z.object({ ok: z.literal(false), error: ErrorShapeSchema }),
])
export type CommandReceipt = z.infer<typeof CommandReceiptSchema>

/** 每条命令：`{ type, payload }`。发出去时外面再包一层 `{ commandId, sheetId, type, payload }`。 */
export const CommandSchema = z.discriminatedUnion('type', [
  // 图纸
  z.object({ type: z.literal('sheet.open'), payload: z.object({ id: SheetIdSchema }) }),
  z.object({ type: z.literal('sheet.rename'), payload: z.object({ id: SheetIdSchema, name: z.string().min(1) }) }),
  z.object({ type: z.literal('sheet.reorder'), payload: z.object({ id: SheetIdSchema, toIndex: z.number().int().nonnegative() }) }),
  z.object({ type: z.literal('sheet.create'), payload: z.object({ brief: z.string().min(1) }) }),
  z.object({ type: z.literal('run.start'), payload: z.object({ id: SheetIdSchema, input: z.string().optional() }) }),
  z.object({ type: z.literal('run.pause'), payload: z.object({ id: SheetIdSchema }) }),
  z.object({ type: z.literal('run.resume'), payload: z.object({ id: SheetIdSchema }) }),
  // 队员
  z.object({
    type: z.literal('node.add'),
    payload: z.object({ name: z.string().min(1), duty: z.string(), at: z.object({ x: z.number(), y: z.number() }), fromRole: z.string().optional() }),
  }),
  z.object({
    type: z.literal('node.talk'),
    payload: z.object({ nodeId: NodeIdSchema, text: z.string().min(1), attachments: z.array(FileRefSchema).optional() }),
  }),
  z.object({
    type: z.literal('node.setRequirements'),
    payload: z.object({ nodeId: NodeIdSchema, texts: z.array(z.string().min(1)), mode: z.enum(['append', 'replace', 'remove']) }),
  }),
  z.object({ type: z.literal('node.rename'), payload: z.object({ nodeId: NodeIdSchema, name: z.string().min(1) }) }),
  z.object({ type: z.literal('node.move'), payload: z.object({ nodeId: NodeIdSchema, x: z.number(), y: z.number() }) }),
  z.object({ type: z.literal('node.depart'), payload: z.object({ nodeId: NodeIdSchema, handOverTo: NodeIdSchema.optional() }) }),
  z.object({ type: z.literal('node.restore'), payload: z.object({ nodeId: NodeIdSchema }) }),
  z.object({ type: z.literal('node.enterDomain'), payload: z.object({ nodeId: NodeIdSchema, domainId: DomainIdSchema }) }),
  z.object({ type: z.literal('node.leaveDomain'), payload: z.object({ nodeId: NodeIdSchema, domainId: DomainIdSchema }) }),
  // 连线
  z.object({ type: z.literal('edge.connect'), payload: z.object({ from: NodeIdSchema, to: NodeIdSchema, what: z.string().min(1) }) }),
  z.object({ type: z.literal('edge.disconnect'), payload: z.object({ edgeId: EdgeIdSchema }) }),
  z.object({ type: z.literal('edge.reconnect'), payload: z.object({ edgeId: EdgeIdSchema }) }),
  z.object({ type: z.literal('edge.remove'), payload: z.object({ edgeId: EdgeIdSchema }) }),
  z.object({ type: z.literal('edge.retarget'), payload: z.object({ edgeId: EdgeIdSchema, to: NodeIdSchema }) }),
  z.object({ type: z.literal('edge.setContract'), payload: z.object({ edgeId: EdgeIdSchema, what: z.string().min(1), terms: z.array(z.string()) }) }),
  // 圈
  z.object({ type: z.literal('domain.setShape'), payload: z.object({ domainId: DomainIdSchema, shape: z.enum(['frame', 'loop']) }) }),
  z.object({ type: z.literal('domain.rename'), payload: z.object({ domainId: DomainIdSchema, name: z.string().min(1) }) }),
  z.object({
    type: z.literal('domain.setSetting'),
    payload: z.object({ domainId: DomainIdSchema, key: z.string(), value: z.union([z.string(), z.number()]), nodeId: NodeIdSchema.optional() }),
  }),
  z.object({ type: z.literal('domain.talk'), payload: z.object({ domainId: DomainIdSchema, text: z.string().min(1) }) }),
  z.object({
    type: z.literal('domain.create'),
    payload: z.object({ name: z.string().min(1), gives: z.string(), shape: z.enum(['frame', 'loop']), members: z.array(NodeIdSchema) }),
  }),
  z.object({ type: z.literal('domain.enterByDrag'), payload: z.object({ nodeId: NodeIdSchema, domainId: DomainIdSchema }) }),
  // 批注
  z.object({ type: z.literal('annotation.create'), payload: z.object({ anchor: AnchorSchema, text: z.string().min(1) }) }),
  z.object({ type: z.literal('annotation.cancel'), payload: z.object({ annotationId: AnnotationIdSchema }) }),
  z.object({ type: z.literal('annotation.reply'), payload: z.object({ annotationId: AnnotationIdSchema, text: z.string().min(1) }) }),
  // 商量
  z.object({
    type: z.literal('negotiation.decide'),
    payload: z.object({ id: NegotiationIdSchema, choice: z.union([z.literal('a'), z.literal('b'), z.object({ text: z.string().min(1) })]) }),
  }),
  z.object({ type: z.literal('negotiation.grant'), payload: z.object({ id: NegotiationIdSchema, rounds: z.number().int().positive() }) }),
  z.object({ type: z.literal('negotiation.talk'), payload: z.object({ id: NegotiationIdSchema, text: z.string().min(1) }) }),
  z.object({ type: z.literal('negotiation.pause'), payload: z.object({ id: NegotiationIdSchema }) }),
  // 任务与锁（contracts §3.9，W87）：用户在“在等锁”的活上能按的三下，外加重新排队
  z.object({ type: z.literal('task.stop'), payload: z.object({ taskId: TaskIdSchema }) }),
  z.object({ type: z.literal('task.reassign'), payload: z.object({ taskId: TaskIdSchema, to: NodeIdSchema }) }),
  z.object({ type: z.literal('task.shelve'), payload: z.object({ taskId: TaskIdSchema }) }),
  z.object({ type: z.literal('task.resume'), payload: z.object({ taskId: TaskIdSchema }) }),
  // 认知与回流
  z.object({ type: z.literal('pit.return'), payload: z.object({ pitId: AnnotationIdSchema }) }),
  z.object({ type: z.literal('pit.keepLocal'), payload: z.object({ pitId: AnnotationIdSchema }) }),
  z.object({ type: z.literal('lesson.apply'), payload: z.object({ lessonId: z.string(), how: z.string().min(1) }) }),
  // 撤销与恢复
  z.object({ type: z.literal('undo'), payload: z.object({ changeId: ChangeIdSchema.optional() }) }),
  z.object({ type: z.literal('redo'), payload: z.object({}) }),
  z.object({ type: z.literal('restoreTo'), payload: z.object({ version: z.number().int().positive() }) }),
])
export type Command = z.infer<typeof CommandSchema>

/** 线上跑的形状：`{ commandId, sheetId, type, payload }`。 */
export const CommandEnvelopeSchema = z.intersection(
  z.object({ commandId: z.string().min(1), sheetId: SheetIdSchema }),
  CommandSchema,
)
export type CommandEnvelope = z.infer<typeof CommandEnvelopeSchema>

// ---------- 4. 推送 ----------
export const ChangeNoteSchema = z.object({ id: ChangeIdSchema, note: z.string(), undoable: z.boolean(), parts: PartsSchema.optional() })
export type ChangeNote = z.infer<typeof ChangeNoteSchema>

export const PushSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('sheet.changed'),
    sheetId: SheetIdSchema,
    view: SheetViewSchema,
    changes: z.array(ChangeNoteSchema),
    /** 队员自我介绍气泡。 */
    say: z.string().optional(),
    /** 「离开了「会调研」，不再会上网找资料」。 */
    lost: z.string().optional(),
  }),
  z.object({
    kind: z.literal('toast'),
    sheetId: SheetIdSchema,
    changeId: ChangeIdSchema.optional(),
    text: z.string(),
    undoable: z.boolean(),
    parts: PartsSchema.optional(),
  }),
  z.object({ kind: z.literal('sheet.status'), sheetId: SheetIdSchema, status: SheetStatusSchema, statusLine: z.string() }),
  z.object({ kind: z.literal('sheet.list'), sheets: z.array(SheetSummarySchema) }),
  z.object({
    kind: z.literal('conversation'),
    sheetId: SheetIdSchema,
    target: ConversationTargetSchema,
    /** 这段推送属于哪段真实会话（契约 §12.5）：界面按 (conversationId, Message.id) 合并，不认名字。 */
    conversationId: ConversationIdSchema,
    /** 到现在为止最近的对话（最多 50 条）。界面按 Message.id 去重。 */
    messages: z.array(MessageSchema),
    requirements: z.array(RequirementViewSchema).optional(),
    /** 对话快照那一头的状态（契约 §12.2）：推送里是字符串状态名 + 可选一句说明。 */
    status: NodeStateSchema.optional(),
    statusNote: z.string().optional(),
  }),
  z.object({
    kind: z.literal('negotiation.turn'),
    id: NegotiationIdSchema,
    view: NegotiationViewSchema,
    speaking: z.enum(['A', 'B']).nullable().optional(),
  }),
  z.object({ kind: z.literal('question'), sheetId: SheetIdSchema, question: QuestionViewSchema }),
  z.object({ kind: z.literal('mother.changed'), view: MotherViewSchema }),
  z.object({ kind: z.literal('log'), sheetId: SheetIdSchema, entries: z.array(LogEntrySchema) }),
  z.object({ kind: z.literal('error'), sheetId: SheetIdSchema.optional(), error: ErrorShapeSchema }),
])
export type Push = z.infer<typeof PushSchema>

/** 接口版本（契约 §12.6）：属于通道，不是图纸版本。每个响应头、每条推送都带着它。 */
export type ApiVersion = typeof API_VERSION
/** 推送在线上跑的样子：原 Push 的扁平结构，附加 apiVersion（契约 §12.6）。 */
export type VersionedPush = Push & { apiVersion: ApiVersion }

/** 每一种读的名字。宿主和界面共用这一张表来对地址。 */
export const READ_OPS = [
  'listSheets',
  'getSheet',
  'listDeliveries',
  'getConversation',
  'getNode',
  'getNegotiation',
  'getLog',
  'getAnnotations',
  'getMother',
  'previewDepart',
  'previewChange',
  'getPhraseBook',
  'listVersions',
] as const
export type ReadOp = (typeof READ_OPS)[number]

/** 界面和后台之间唯一的接口（contracts.md 第 2 节 + `command`）。 */
export interface PantheonClient {
  // —— 图册 ——
  listSheets(): Promise<SheetSummary[]>
  // —— 一张图纸 ——
  getSheet(id: SheetId): Promise<SheetView>
  // —— 结果 ——
  listDeliveries(sheetId: SheetId, runId?: RunId): Promise<DeliveryView[]>
  // —— 对话面板 ——
  getConversation(sheetId: SheetId, target: ConversationTarget, beforeMessageId?: string): Promise<Conversation>
  // —— 交文件 ——
  uploadFile(sheetId: SheetId, file: FileHandle): Promise<FileRef>
  // —— 队员面板用的附加信息 ——
  getNode(sheetId: SheetId, nodeId: NodeId): Promise<NodeDetail>
  // —— 商量面板（唯一来源）——
  getNegotiation(id: NegotiationId): Promise<NegotiationView>
  // —— 过程记录 ——
  getLog(sheetId: SheetId, fromSeq?: number): Promise<LogEntry[]>
  // —— 批注 ——
  getAnnotations(sheetId: SheetId): Promise<AnnotationView[]>
  // —— 母体 ——
  getMother(): Promise<MotherView>
  // —— 先问后果 ——
  previewDepart(sheetId: SheetId, nodeId: NodeId): Promise<DepartPreview>
  previewChange(sheetId: SheetId, changeId: ChangeId): Promise<{ beforeText: string; afterText: string; note: string }>
  // —— 常用的话 ——
  getPhraseBook(context: 'annotate' | 'talk' | 'negotiate'): Promise<string[]>
  // —— 恢复到这一刻：有哪些刻 ——
  listVersions(sheetId: SheetId): Promise<{ version: number; at: string; note: string }[]>
  // —— 命令 ——
  command(sheetId: SheetId, cmd: Command): Promise<CommandReceipt>
  // —— 推送 ——
  subscribe(handler: (push: Push) => void): () => void
}
