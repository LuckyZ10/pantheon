/**
 * 队伍的真相长什么样：九张业务表 + 一张内部表，每条记录都用 zod 声明一遍。
 *
 * 依据：hypergraph-model.md（元素）、persistence-versioning.md（存哪、怎么记改动）。
 * 这里只有“存下来的东西”。派生的（队员的角标、图纸的状态、总目录上的计数）
 * 一律不存，读的时候算——存了就会和真相打架。
 *
 * 内核不 import DSH，所以这里只给表名和 schema；DSH 适配层拿 PANTHEON_TABLES
 * 去 `defineDomain`，就成了宿主储物柜里的一个 domain。
 */
import { z } from 'zod'

export type Accent = 0 | 1 | 2 | 3 | 4
export const AccentSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)])

const id = () => z.string().min(1)
const at = () => z.string().min(1)

// ---------- 图纸 ----------
export const SheetRecordSchema = z.object({
  id: id(),
  name: z.string(),
  purpose: z.string(),
  createdAt: at(),
  updatedAt: at(),
  /** 每次大改 +1。 */
  version: z.number().int().nonnegative(),
  /** 在图册里的顺序。 */
  order: z.number().int(),
  /** 最近一次打开。 */
  openedAt: at().optional(),
  /** 你按了“先停下”。状态其余部分都是算出来的，只有这一位是记下来的。 */
  paused: z.boolean(),
  /** 队长空壳期，正在组队。 */
  assembling: z.boolean(),
  /**
   * 正在进行的这一轮（negotiation-runtime §2.1）：你按了“试一次”、话已送到队长那里。
   * 老图纸没有这一位——从没跑过。一轮结束了就把它拿掉，不另存“跑过几轮”（那是改动流里的事）。
   */
  run: z
    .object({
      id: id(),
      startedAt: at(),
      /** 你当时提的要求，原文。 */
      input: z.string(),
      /** 那句“开始一轮”在队长会话里的消息编号。 */
      promptMessageId: at().optional(),
    })
    .optional(),
  /**
   * 队伍出生被拒的原因（W242 定的：宿主里既没配路线、也没有默认模型，就不在宿主里建会话）。
   * 记在图纸上，不只写日志——否则它一直“正在组队”，底栏却写“一切正常”。两句话都是人话，界面原样照抄。
   * 队伍出生成功（合上队长）时拿掉；每次启动都会再试一遍出生，所以配好模型、把插件关掉再打开，它就活过来。
   */
  birthRefused: z
    .object({
      /** 现在怎么了，一句话（底栏、名牌、说话被拒时都说它）。 */
      message: z.string().min(1),
      /** 你能做什么，一句话。抛出来的那个错没带就没有——不替它编一句。 */
      whatYouCanDo: z.string().min(1).optional(),
      /** 记下的时刻。 */
      at: at(),
    })
    .optional(),
})
export type SheetRecord = z.infer<typeof SheetRecordSchema>

// ---------- 角色 ----------
export const ModelRequestSchema = z.object({ tier: z.enum(['smart', 'smarter', 'fast']), reason: z.string() })
export type ModelRequest = z.infer<typeof ModelRequestSchema>

export const RoleRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  name: z.string(),
  duty: z.string(),
  charter: z.string(),
  bounds: z.string(),
  tools: z.array(z.string()),
  modelRequest: ModelRequestSchema.optional(),
  instances: z.array(z.string()),
})
export type RoleRecord = z.infer<typeof RoleRecordSchema>

// ---------- 队员（含队长、圈主） ----------
export const RequirementSchema = z.object({
  text: z.string(),
  at: at(),
  by: z.enum(['user', 'captain', 'node']),
  changeId: id(),
  fresh: z.boolean(),
})
export type Requirement = z.infer<typeof RequirementSchema>

export const CognitionEntrySchema = z.object({
  at: at(),
  because: z.string(),
  changed: z.string(),
  changeId: id(),
  scope: z.enum(['long-term', 'this-run']),
  undone: z.boolean(),
})
export type CognitionEntry = z.infer<typeof CognitionEntrySchema>

export const LayoutSchema = z.object({ x: z.number(), y: z.number(), w: z.number().optional(), h: z.number().optional() })
export type Layout = z.infer<typeof LayoutSchema>

export const NodeRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  kind: z.enum(['worker', 'captain', 'owner']),
  roleId: id().optional(),
  name: z.string(),
  duty: z.string(),
  charter: z.string(),
  bounds: z.string(),
  requirements: z.array(RequirementSchema),
  /** 会用的工具（逻辑名，比如 fs.read）。 */
  tools: z.array(z.string()),
  modelRequest: ModelRequestSchema.optional(),
  /** 在宿主里的会话编号。没出生时没有。 */
  sessionId: id().optional(),
  /** 这位队员接的是哪个 Bot（接现在的 Bot 本人、不开新对话时才有）。从 Bot 出生起就不变；会话编号只是它此刻住在哪，
   *  会换（压缩一次换一个）。有它时认人按它、不按会话编号。 */
  botId: z.string().min(1).optional(),
  cwd: z.string().optional(),
  cognition: z.array(CognitionEntrySchema),
  departedAt: at().optional(),
  /** 队长空壳期：活着但不管人。 */
  assembling: z.boolean(),
  accent: AccentSchema,
  layout: LayoutSchema,
})
export type NodeRecord = z.infer<typeof NodeRecordSchema>

// ---------- 连线 ----------
export const ThingSchema = z.object({
  key: z.string(),
  what: z.string(),
  detail: z.string().optional(),
  from: id(),
  at: at(),
})
export type Thing = z.infer<typeof ThingSchema>

export const ContractVersionSchema = z.object({
  what: z.string(),
  terms: z.array(z.string()),
  version: z.number().int().nonnegative(),
  changedBy: z.enum(['user', 'captain', 'negotiation', 'mother']),
  changeId: id(),
})
export type ContractVersion = z.infer<typeof ContractVersionSchema>

export const EdgeStateSchema = z.enum(['connected', 'disconnected', 'cut'])
export type EdgeState = z.infer<typeof EdgeStateSchema>

export const EdgeRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  from: id(),
  to: id(),
  state: EdgeStateSchema,
  contract: ContractVersionSchema,
  /** 先断开时攒着的活（完整内容）。 */
  hoarded: z.array(ThingSchema),
  annotations: z.array(id()),
})
export type EdgeRecord = z.infer<typeof EdgeRecordSchema>

// ---------- 圈 ----------
export const MemberSchema = z.object({ nodeId: id(), since: at(), changeId: id() })
export type Member = z.infer<typeof MemberSchema>

export const SettingValueSchema = z.union([z.string(), z.number()])
export type SettingValue = z.infer<typeof SettingValueSchema>

/** 本圈可调的：整张图纸一份，或者调到每位队员。 */
export const SettingsSchema = z.object({
  sheet: z.record(z.string(), SettingValueSchema),
  node: z.record(z.string(), z.record(z.string(), SettingValueSchema)),
})
export type Settings = z.infer<typeof SettingsSchema>

export const FrameSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
export const LoopPathSchema = z.object({ points: z.array(z.object({ x: z.number(), y: z.number() })) })
export const DomainOriginSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('own') }),
  z.object({ kind: z.literal('inherited'), from: id() }),
  z.object({ kind: z.literal('derived'), from: id() }),
])
export type DomainOrigin = z.infer<typeof DomainOriginSchema>

export const DomainRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  name: z.string(),
  /** 圈里的队员多出什么本事（人话）。继承来的圈以母体为准，这里只是一份抄本。 */
  gives: z.string(),
  ownerId: id().optional(),
  /** 成员关系存在圈里；队员那一侧不存。 */
  members: z.array(MemberSchema),
  origin: DomainOriginSchema,
  settings: SettingsSchema,
  /** 继承来的：只能调，不能拆。 */
  locked: z.boolean(),
  shape: z.enum(['frame', 'loop']),
  accent: AccentSchema,
  layout: z.union([FrameSchema, LoopPathSchema]),
})
export type DomainRecord = z.infer<typeof DomainRecordSchema>

// ---------- 批注（含坑） ----------
export const AnchorRecordSchema = z.object({ kind: z.enum(['node', 'edge', 'domain', 'captain']), id: id().optional() })
export type AnchorRecord = z.infer<typeof AnchorRecordSchema>

export const ReplySchema = z.object({
  by: z.union([id(), z.literal('captain'), z.literal('user')]),
  at: at(),
  text: z.string(),
  messageId: id().optional(),
})
export type Reply = z.infer<typeof ReplySchema>

export const AnnotationStatusSchema = z.enum(['pending', 'fixing', 'done', 'cancelled', 'open', 'filled', 'returned'])
export type AnnotationStatus = z.infer<typeof AnnotationStatusSchema>

export const AnnotationRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  kind: z.enum(['note', 'pit']),
  anchor: AnchorRecordSchema,
  text: z.string(),
  pit: z.string().optional(),
  fix: z.string().optional(),
  author: z.literal('user'),
  createdAt: at(),
  status: AnnotationStatusSchema,
  replies: z.array(ReplySchema),
  /** 照着这条批注做了哪些改动。 */
  changes: z.array(id()),
  lessonId: id().optional(),
})
export type AnnotationRecord = z.infer<typeof AnnotationRecordSchema>

// ---------- 商量 ----------
export const TurnSchema = z.object({ by: id(), text: z.string(), messageId: id(), at: at() })
export const RoundSchema = z.object({ n: z.number().int().positive(), turns: z.array(TurnSchema), at: at() })
export type RoundSchemaShape = z.infer<typeof RoundSchema>
export type RoundSchema = RoundSchemaShape
export const NegotiationStatusSchema = z.enum(['open', 'agreed', 'escalated', 'decided', 'cancelled', 'suspended'])
export type NegotiationStatus = z.infer<typeof NegotiationStatusSchema>

export const NegotiationRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  about: z.object({ kind: z.enum(['edge', 'node', 'annotation']), id: id(), label: z.string() }),
  parties: z.tuple([id(), id()]),
  openedBy: id(),
  topic: z.string(),
  rounds: z.array(RoundSchema),
  /** 默认从 5 轮起；每次追加由用户授权的新轮数记在这里。 */
  budget: z.number().int().nonnegative(),
  /** 内核此刻在等谁回应；不依赖队员自己数。 */
  awaitingNodeId: id().optional(),
  status: NegotiationStatusSchema,
  startedAt: at(),
  outcome: z
    .object({ kind: z.enum(['contract-change', 'cognition-update', 'external-question']), changeId: id().optional(), questionId: id().optional() })
    .optional(),
})
export type NegotiationRecord = z.infer<typeof NegotiationRecordSchema>

// ---------- 任务与锁（hypergraph-model §2.10，W87） ----------
/** 锁的四种：这位队员的会话 / 图上的一样东西 / 共用的工作树 / 在场名额。 */
export const LeaseKindSchema = z.enum(['teammate', 'fact', 'workspace', 'capacity'])
export type LeaseKind = z.infer<typeof LeaseKindSchema>

/** 一件活的四种真实样子 + 先放着。“派了”和“动了”是两回事，这里分清。 */
export const TaskDeliverySchema = z.enum(['waiting-lock', 'delivered', 'running', 'done', 'shelved'])
export type TaskDelivery = z.infer<typeof TaskDeliverySchema>

/** 一把锁 = 一样东西被一件活占着。target 不透明：会话编号 / Anchor 的 JSON / 'shared' / 'capacity'。 */
export const LeaseSchema = z.object({
  kind: LeaseKindSchema,
  target: z.string(),
  taskId: id(),
  since: at(),
})
export type Lease = z.infer<typeof LeaseSchema>

export const WriteScopeSchema = z.object({
  /** 图上要改的东西：某根线的约定、某条批注……派活时声明，之后不改。 */
  facts: z.array(AnchorRecordSchema),
  /** own = 只写自己的文件夹；shared = 要写队伍共用的那棵树。 */
  workspace: z.enum(['own', 'shared']),
})
export type WriteScope = z.infer<typeof WriteScopeSchema>

export const TaskRecordSchema = z.object({
  id: id(),
  sheetId: id(),
  /** 谁派的：队长，或用户直接派。 */
  by: id(),
  /** 干这件活的队员。 */
  assignee: id(),
  /** 人话：「重排第 3 页」。 */
  title: z.string(),
  /** 任务单的正文，派活时队长写的（negotiation-runtime §2.1、§9.1）：做什么、给谁、最在乎什么。 */
  brief: z.object({ what: z.string(), forWhom: z.string(), caresMost: z.string() }),
  /** 等多久算太久（毫秒）。没给用母体默认 10 分钟（§2.4）。 */
  deadlineMs: z.number().int().positive().optional(),
  /** 花费上限，不超过母体“大模型管理”圈的 costCap（§9.1）。 */
  costCap: z.number().int().nonnegative().optional(),
  /** 做好了沿哪根线交回去。 */
  edgeId: id().optional(),
  writeScope: WriteScopeSchema,
  delivery: TaskDeliverySchema,
  /** 只有 done 时有。 */
  outcome: z.enum(['handed-over', 'stopped', 'failed']).optional(),
  /** 没做成 / 叫停时的人话原因，给用户看。 */
  note: z.string().optional(),
  /** 在等哪把锁、谁占着、排第几、等了多久。只在 waiting-lock 时有。target 是那把锁的 target，投影和队首都靠它对上，不反推。 */
  waitingFor: z
    .object({ kind: LeaseKindSchema, target: z.string(), holderName: z.string(), position: z.number().int().positive(), since: at() })
    .optional(),
  /** 此刻占着的锁。waiting-lock 时为空。 */
  leases: z.array(LeaseSchema),
  /** 已投递的那张任务单在队员会话里的编号；没确认收到就不算已投递。 */
  promptMessageId: id().optional(),
  since: at(),
  updatedAt: at(),
})
export type TaskRecord = z.infer<typeof TaskRecordSchema>

// ---------- 改动（只追加的流水） ----------
export const ChangeActorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('node'), id: id() }),
  z.object({ kind: z.literal('captain') }),
  z.object({ kind: z.literal('negotiation'), id: id() }),
  z.object({ kind: z.literal('mother') }),
  z.object({ kind: z.literal('system') }),
])
export type ChangeActor = z.infer<typeof ChangeActorSchema>

/** 改动的种类。大改让图纸版本 +1；小改不动版本；流只给过程记录看、不可撤销。 */
export const ChangeKindSchema = z.enum([
  // 大改
  'node.born',
  'node.departed',
  'node.restored',
  'node.requirements-changed',
  'captain.sealed',
  'edge.connected',
  'edge.disconnected',
  'edge.reconnected',
  'edge.cut',
  'edge.removed',
  'edge.retargeted',
  'edge.contract-changed',
  'domain.created',
  'domain.member-joined',
  'domain.member-left',
  'domain.settings-changed',
  'domain.inherited-refreshed',
  'annotation.created',
  'annotation.status',
  'annotation.resolved',
  'annotation.cancelled',
  'negotiation.opened',
  'negotiation.round',
  'negotiation.agreed',
  'negotiation.escalated',
  'negotiation.decided',
  'negotiation.budget-granted',
  'negotiation.cancelled',
  'cognition.updated',
  'node.timeout',
  'pit.filled',
  'pit.proposed',
  'pit.returned',
  'lesson.adopted',
  'lesson.applied',
  'run.started',
  'run.paused',
  'run.resumed',
  'run.finished',
  'sheet.created',
  'sheet.imported',
  // 小改
  'layout.node-moved',
  'node.renamed',
  'domain.renamed',
  'domain.shape-changed',
  'sheet.renamed',
  'sheet.reordered',
  'sheet.opened',
  // 流
  'flow.handed-over',
  'flow.hoarded',
  'flow.delivered',
  'flow.tokens',
  'flow.user-said',
  'flow.node-said',
  'flow.problem',
  // 流 · 任务与锁（§2.10 第 6 条：拿锁、放锁、换人都记一条，重启从 changes 重建）
  'task.assigned',
  'task.delivered',
  'task.started',
  'task.done',
  'task.reassigned',
  'task.shelved',
  'task.resumed',
  // 流 · 母体督察队长（negotiation-runtime §3.9）
  'captain.load',
])
export type ChangeKind = z.infer<typeof ChangeKindSchema>

/** 一笔要落盘的写：放进一条记录，或者删掉一条。 */
export const WriteSchema = z.object({
  table: z.enum(['sheets', 'nodes', 'roles', 'edges', 'domains', 'annotations', 'negotiations', 'tasks', 'mother']),
  key: id(),
  /** 没有就是删。 */
  value: z.unknown().optional(),
})
export type Write = z.infer<typeof WriteSchema>

export const AppliedSchema = z.union([z.boolean(), z.literal('unknown')])

export const ChangeRecordSchema = z.object({
  /** `${sheetId}_${seq}`（如 pantheon_12）；母体 `mother_${seq}`。下划线是因为储物柜的键只能有字母数字下划线连字符。 */
  id: id(),
  sheetId: id(),
  seq: z.number().int().nonnegative(),
  at: at(),
  by: ChangeActorSchema,
  kind: ChangeKindSchema,
  /** 改之前每一条被写的记录长什么样（没有就是原本不存在）。 */
  before: z.array(WriteSchema),
  /** 改之后。 */
  after: z.array(WriteSchema),
  command: z.object({ commandId: id(), type: z.string() }).optional(),
  /** 人话一句，内核生成。 */
  note: z.string(),
  undoOf: id().optional(),
  supersededBy: id().optional(),
  /** 崩溃恢复用：做完了没有。 */
  applied: AppliedSchema,
})
export type ChangeRecord = z.infer<typeof ChangeRecordSchema>

// ---------- 母体 ----------
export const SettingSpecSchema = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(['number', 'choice']),
  unit: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  choices: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  scope: z.enum(['sheet', 'node']),
})
export type SettingSpec = z.infer<typeof SettingSpecSchema>

export const MotherDomainSchema = z.object({
  kind: z.literal('domain'),
  id: id(),
  name: z.string(),
  gives: z.string(),
  adjustable: z.array(SettingSpecSchema),
  lockedGives: z.string(),
  version: z.number().int().nonnegative(),
})
export type MotherDomain = z.infer<typeof MotherDomainSchema>

export const LessonSchema = z.object({
  kind: z.literal('lesson'),
  id: id(),
  pit: z.string(),
  fix: z.string(),
  fromSheet: id(),
  adoptedAt: at(),
  version: z.number().int().nonnegative(),
  usedBy: z.array(z.object({ sheetId: id(), how: z.string() })),
  deprecated: z.boolean(),
})
export type Lesson = z.infer<typeof LessonSchema>

export const SkillSchema = z.object({
  kind: z.literal('skill'),
  id: id(),
  name: z.string(),
  description: z.string(),
  source: z.enum(['host', 'mother']),
  version: z.string(),
})
export type Skill = z.infer<typeof SkillSchema>

export const RuleSchema = z.object({ kind: z.literal('rule'), id: id(), text: z.string(), version: z.number().int().nonnegative() })
export type Rule = z.infer<typeof RuleSchema>

export const MotherRecordSchema = z.discriminatedUnion('kind', [MotherDomainSchema, LessonSchema, SkillSchema, RuleSchema])
export type MotherRecord = z.infer<typeof MotherRecordSchema>

// ---------- 内部：游标、快照指针 ----------
export const MetaRecordSchema = z.discriminatedUnion('kind', [
  /** 键 `cursor`：改动的流水号，一直往前数，不用时间戳（时钟会倒）。 */
  z.object({ kind: z.literal('cursor'), seq: z.number().int().nonnegative() }),
  /** 键 `sheet:<id>`：这张图纸最近的快照到第几。快照本身第一版还没存，先占位。 */
  z.object({ kind: z.literal('sheet-meta'), lastSnapshotSeq: z.number().int().nonnegative() }),
  /** 键 `motherCaptain`：母体队长是哪位（§12.4）。部署 seeded 的那支万神殿队伍的队长，不靠硬编码编号认。 */
  z.object({ kind: z.literal('mother-captain'), nodeId: z.string().min(1) }),
])
export type MetaRecord = z.infer<typeof MetaRecordSchema>

/** 表名 → 记录的样子。适配层拿它去声明储物柜里的 domain。 */
export const PANTHEON_TABLES = {
  sheets: SheetRecordSchema,
  nodes: NodeRecordSchema,
  roles: RoleRecordSchema,
  edges: EdgeRecordSchema,
  domains: DomainRecordSchema,
  annotations: AnnotationRecordSchema,
  negotiations: NegotiationRecordSchema,
  tasks: TaskRecordSchema,
  changes: ChangeRecordSchema,
  mother: MotherRecordSchema,
  meta: MetaRecordSchema,
} as const

export type TableName = keyof typeof PANTHEON_TABLES

/** 储物柜里的 domain 叫什么、第几版。 */
export const PANTHEON_DOMAIN = { name: 'pantheon', version: 1 } as const
