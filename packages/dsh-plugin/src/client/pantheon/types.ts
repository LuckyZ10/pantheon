/**
 * PantheonClient 的契约类型 —— 界面和后台之间唯一的“话”。
 *
 * 这里只有类型，没有任何运行时值。每一条都照
 * docs/architecture/contracts.md 第 1–4 节抄；改这里 = 改契约 = 走 ADR。
 *
 * 过渡说明：契约说 Atlas 用 zod 声明并导出这些类型、界面用 `import type` 拿。
 * 他的包出来之前，界面先从这里拿类型；出来后把 import 指过去、删掉这份。
 */

// ---------- 编号 ----------
export type SheetId = string
export type NodeId = string
export type EdgeId = string
export type DomainId = string
export type NegotiationId = string
export type ChangeId = string
export type RunId = string
export type AnnotationId = string

// ---------- 帧 / 环绕圈的几何 ----------
export type Frame = { x: number; y: number; w: number; h: number }
/** 环绕圈：一条闭合路径的采样点。第一版只画框，环绕圈原样留着不画。 */
export type LoopPath = { points: { x: number; y: number }[] }

/** 一句人话拆开后的零件（契约总则 4）：谁、做了什么、动了什么。整句替不了时界面拿它兜底组句。 */
export type Parts = { who: string; did: string; what: string }

// ---------- 1. 读模型 ----------
export type SheetStatus =
  | 'idle' | 'working' | 'negotiating' | 'needs-you' | 'paused' | 'done' | 'assembling'

export type NodeState =
  | 'idle' | 'working' | 'negotiating' | 'needs-you' | 'fixing' | 'done' | 'paused' | 'queued'

export type Accent = 0 | 1 | 2 | 3 | 4

export type DeliveryView = {
  name: string
  kind: 'file' | 'preview'
  note: string
  howToOpen: string
}

export type SheetView = {
  apiVersion: 1
  sheet: {
    id: SheetId
    name: string
    purpose: string
    version: number
    status: SheetStatus
    isMother: boolean
    assembling: boolean
  }
  /** 底部状态栏那一句。后台生成的人话，界面不拼。 */
  statusLine: string
  header: { name: string; index: number; total: number }
  /** 继承自母体的圈：最底层，实线带锁 */
  inherited: DomainView[]
  /** 项目自己的圈 */
  own: DomainView[]
  /** 队长的框：最大的那个 */
  captain: DomainView
  nodes: NodeView[]
  edges: EdgeView[]
  annotations: AnnotationView[]
  /** 进行中的 + 刚结束的 */
  negotiations: NegotiationView[]
  undo: { available: boolean; label: string }
  canRun: boolean
  run?: { id: RunId; startedAt: string; costSoFar: string }
  deliveries: DeliveryView[]
}

export type NodeView = {
  id: NodeId
  kind: 'worker' | 'captain' | 'owner'
  name: string
  duty: string
  roleId?: string
  /** 色相槽位。后台分配、存在图上；恢复、撤销、重开都不变 */
  accent: Accent
  badge: { state: NodeState; label: string; note: string }
  /** 卡片左下角的小彩点；inFrame = 是他所在的框 */
  domains: { id: DomainId; name: string; inFrame: boolean; gives: string }[]
  layout: { x: number; y: number; w?: number; h?: number }
  departed: boolean
  /** 「攒着 2 件活，接回再交」 */
  hoarding?: number
  hoardSummary?: string
  /** 秒。它自己报的“两分钟” */
  fixingEta?: number
  /** 「缺：会画图」——宿主没有这项本事 */
  missingTools?: string[]
  can: { talk: boolean; annotate: boolean; depart: boolean; requirements: boolean }
}

export type EdgeView = {
  id: EdgeId
  from: NodeId
  to: NodeId
  state: 'connected' | 'disconnected' | 'cut'
  /** 鼠标放线上那句 */
  label: string
  contract: { what: string; terms: string[]; version: number }
  flow: 'none' | 'flowing' | 'negotiating'
  /** 正在交的这一件活是什么 */
  flowingThing?: string
  hoarded?: number
  /** cut 时：「出图的 不在了 · 换个人接」 */
  departedName?: string
  negotiationId?: NegotiationId
  can: {
    disconnect: boolean
    reconnect: boolean
    remove: boolean
    annotate: boolean
    retarget: boolean
  }
}

export type DomainView = {
  id: DomainId
  name: string
  gives: string
  accent: Accent
  origin: 'own' | 'inherited' | 'derived'
  /** 「继承自「大模型管理」」 */
  fromName?: string
  locked: boolean
  shape: 'frame' | 'loop'
  ownerId?: NodeId
  members: NodeId[]
  layout: Frame | LoopPath
  settings: SettingView[]
}

export type SettingView = {
  key: string
  label: string
  value: string | number
  kind: 'number' | 'choice'
  unit?: string
  min?: number
  max?: number
  choices?: { value: string; label: string }[]
  scope: 'sheet' | 'node'
  nodeId?: NodeId
  locked: boolean
}

export type AnnotationView = {
  id: AnnotationId
  kind: 'note' | 'pit'
  anchor: { kind: 'node' | 'edge' | 'domain' | 'captain'; id?: string; label: string }
  text: string
  pit?: string
  fix?: string
  status: 'pending' | 'fixing' | 'done' | 'cancelled' | 'open' | 'filled' | 'returned'
  statusLabel: string
  replies: { byName: string; at: string; text: string }[]
  changes: { id: ChangeId; note: string; parts?: Parts }[]
}

export type NegotiationView = {
  id: NegotiationId
  parties: { name: string; side: 'A' | 'B' }[]
  about: { label: string }
  state: 'open' | 'agreed' | 'escalated' | 'needs-you' | 'decided' | 'suspended'
  round: number
  budget: number
  /** 时刻。前端每秒自己算“已用 X 秒” */
  startedAt: string
  /** 打开面板时的初始值；之后前端按 startedAt 算 */
  elapsed: string
  turns: { side: 'A' | 'B'; name: string; text: string; at: string; speaking?: boolean }[]
  proposal?: { a: string; b: string; aNote?: string; bNote?: string }
  outcome?: { note: string; changeId: ChangeId }
  canGrant: boolean
}

// ---------- 画册集 / 对话 / 其它读 ----------
export type SheetSummary = {
  id: SheetId
  name: string
  purpose: string
  status: SheetStatus
  statusLabel: string
  counts: { working: number; negotiating: number; needsYou: number; freshLessons: number; pendingPits: number }
  members: { name: string; duty: string }[]
  domains: number
  inherited: number
  openedAt: string
  isMother: boolean
}

export type ConversationTarget =
  | { kind: 'node'; id: NodeId }
  | { kind: 'captain' }
  | { kind: 'domain'; id: DomainId }

export type Message = {
  id: string
  by: 'user' | 'node' | 'system'
  text: string
  at: string
  /** 「已改：给它的要求里加了一条」那条灰记录 */
  change?: { id: ChangeId; note: string; parts?: Parts }
}

export type RequirementView = { text: string; at: string; fresh: boolean }

export type Conversation = {
  title: string
  subtitle: string
  status?: { state: NodeState; note: string }
  messages: Message[]
  more: boolean
  requirements?: RequirementView[]
  quickReplies: string[]
  canSend: boolean
}

export type NodeDetail = {
  view: NodeView
  cognition: { at: string; because: string; changed: string; undone?: boolean }[]
  tools: { name: string; present: boolean }[]
}

export type LogEntry = {
  at: string
  text: string
  kind: 'busy' | 'ok' | 'talk' | 'need'
  runId?: RunId
}

export type LessonView = {
  id: string
  pit: string
  fix: string
  fromSheetName: string
  usedBy: { sheetName: string; how: string }[]
  version: number
  deprecated?: boolean
}

export type MotherView = {
  domains: { id: DomainId; name: string; gives: string; settings: SettingView[] }[]
  lessons: LessonView[]
  newLessonCount: number
  skills: { id: string; name: string; description: string; source: string }[]
}

export type DepartPreview = {
  pendingTasks: number
  edgesAffected: number
  keepDays: number
  handOverOptions: { id: string; name: string }[]
}

export type FileRef = { id: string; name: string; size?: number }

export type QuestionView = {
  id: string
  negotiationId?: NegotiationId
  title: string
  text: string
  options: { id: string; label: string; note?: string }[]
  suggestedId?: string
  allowCustom: true
  allowGrant: boolean
  /** true = 组队期队长的“我理解你要的是……对吗？” */
  confirmation?: boolean
}

// ---------- 3. 命令与回执 ----------
export type ErrorCode =
  | 'not-connected'
  | 'edge-missing'
  | 'node-busy'
  | 'budget-exhausted'
  | 'needs-you'
  | 'locked'
  | 'conflict'
  | 'assembling'
  | 'unknown'

export type CommandReceipt =
  | { ok: true; changeId: ChangeId; note: string; parts?: Parts; echo?: Message; confirmAllSheets?: boolean }
  | { ok: false; error: { code: ErrorCode; message: string; whatYouCanDo?: string } }

export type Command =
  // 图纸
  | { type: 'sheet.open'; payload: { id: SheetId } }
  | { type: 'sheet.rename'; payload: { id: SheetId; name: string } }
  | { type: 'sheet.reorder'; payload: { id: SheetId; toIndex: number } }
  | { type: 'sheet.create'; payload: { brief: string } }
  | { type: 'run.start'; payload: { id: SheetId; input?: string } }
  | { type: 'run.pause'; payload: { id: SheetId } }
  | { type: 'run.resume'; payload: { id: SheetId } }
  // 队员
  | { type: 'node.add'; payload: { name: string; duty: string; at: { x: number; y: number }; fromRole?: string } }
  | { type: 'node.talk'; payload: { nodeId: NodeId; text: string; attachments?: FileRef[] } }
  | {
      type: 'node.setRequirements'
      payload: { nodeId: NodeId; texts: string[]; mode: 'append' | 'replace' | 'remove' }
    }
  | { type: 'node.rename'; payload: { nodeId: NodeId; name: string } }
  | { type: 'node.move'; payload: { nodeId: NodeId; x: number; y: number } }
  | { type: 'node.depart'; payload: { nodeId: NodeId; handOverTo?: NodeId } }
  | { type: 'node.restore'; payload: { nodeId: NodeId } }
  | { type: 'node.enterDomain'; payload: { nodeId: NodeId; domainId: DomainId } }
  | { type: 'node.leaveDomain'; payload: { nodeId: NodeId; domainId: DomainId } }
  // 连线
  | { type: 'edge.connect'; payload: { from: NodeId; to: NodeId; what: string } }
  | { type: 'edge.disconnect'; payload: { edgeId: EdgeId } }
  | { type: 'edge.reconnect'; payload: { edgeId: EdgeId } }
  | { type: 'edge.remove'; payload: { edgeId: EdgeId } }
  | { type: 'edge.retarget'; payload: { edgeId: EdgeId; to: NodeId } }
  | { type: 'edge.setContract'; payload: { edgeId: EdgeId; what: string; terms: string[] } }
  // 圈
  | { type: 'domain.setShape'; payload: { domainId: DomainId; shape: 'frame' | 'loop' } }
  | { type: 'domain.rename'; payload: { domainId: DomainId; name: string } }
  | { type: 'domain.setSetting'; payload: { domainId: DomainId; key: string; value: string | number; nodeId?: NodeId } }
  | { type: 'domain.talk'; payload: { domainId: DomainId; text: string } }
  | {
      type: 'domain.create'
      payload: { name: string; gives: string; shape: 'frame' | 'loop'; members: NodeId[] }
    }
  | { type: 'domain.enterByDrag'; payload: { nodeId: NodeId; domainId: DomainId } }
  // 批注
  | { type: 'annotation.create'; payload: { anchor: AnnotationView['anchor']; text: string } }
  | { type: 'annotation.cancel'; payload: { annotationId: AnnotationId } }
  | { type: 'annotation.reply'; payload: { annotationId: AnnotationId; text: string } }
  // 商量
  | {
      type: 'negotiation.decide'
      payload: { id: NegotiationId; choice: 'a' | 'b' | { text: string } }
    }
  | { type: 'negotiation.grant'; payload: { id: NegotiationId; rounds: number } }
  | { type: 'negotiation.talk'; payload: { id: NegotiationId; text: string } }
  | { type: 'negotiation.pause'; payload: { id: NegotiationId } }
  // 认知与回流
  | { type: 'pit.return'; payload: { pitId: string } }
  | { type: 'pit.keepLocal'; payload: { pitId: string } }
  | { type: 'lesson.apply'; payload: { lessonId: string; how: string } }
  // 撤销与恢复
  | { type: 'undo'; payload: { changeId?: ChangeId } }
  | { type: 'redo'; payload: Record<string, never> }
  | { type: 'restoreTo'; payload: { version: number } }

export type CommandEnvelope = {
  commandId: string
  sheetId: SheetId
  type: Command['type']
  payload: Command['payload']
}

// ---------- 4. 推送 ----------
export type Push =
  | {
      kind: 'sheet.changed'
      sheetId: SheetId
      view: SheetView
      changes: { id: ChangeId; note: string; undoable: boolean; parts?: Parts }[]
      say?: string
      lost?: string
    }
  | { kind: 'toast'; sheetId: SheetId; changeId?: ChangeId; text: string; undoable: boolean; parts?: Parts }
  | { kind: 'sheet.status'; sheetId: SheetId; status: SheetStatus; statusLine: string }
  | { kind: 'sheet.list'; sheets: SheetSummary[] }
  | {
      kind: 'conversation'
      sheetId: SheetId
      target: ConversationTarget
      /** 最近最多 50 条的快照，不是完整历史；界面按 Message.id 合并（契约 §12.2） */
      messages: Message[]
      requirements?: RequirementView[]
      status?: NodeState
      /** 状态说明，只在带 status 时用；空字符串 = 清空说明（契约 §12.2） */
      statusNote?: string
    }
  | { kind: 'negotiation.turn'; id: NegotiationId; view: NegotiationView; speaking?: 'A' | 'B' | null }
  | { kind: 'question'; sheetId: SheetId; question: QuestionView }
  | { kind: 'mother.changed'; view: MotherView }
  | { kind: 'log'; sheetId: SheetId; entries: LogEntry[] }
  | { kind: 'error'; sheetId?: SheetId; error: { code: ErrorCode; message: string; whatYouCanDo?: string } }

// ---------- 2. PantheonClient 本身 ----------
export interface PantheonClient {
  // —— 画册集 ——
  listSheets(): Promise<SheetSummary[]>
  // —— 一张图纸 ——
  getSheet(id: SheetId): Promise<SheetView>
  // —— 结果 ——
  listDeliveries(sheetId: SheetId, runId?: RunId): Promise<DeliveryView[]>
  // —— 对话面板 ——
  getConversation(
    sheetId: SheetId,
    target: ConversationTarget,
    beforeMessageId?: string,
  ): Promise<Conversation>
  // —— 交文件 ——
  uploadFile(sheetId: SheetId, file: FileHandle): Promise<FileRef>
  // —— 队员面板用的附加信息 ——
  getNode(sheetId: SheetId, nodeId: NodeId): Promise<NodeDetail>
  // —— 商量面板（唯一来源） ——
  getNegotiation(id: NegotiationId): Promise<NegotiationView>
  // —— 过程记录 ——
  getLog(sheetId: SheetId, fromSeq?: number): Promise<LogEntry[]>
  // —— 批注 ——
  getAnnotations(sheetId: SheetId): Promise<AnnotationView[]>
  // —— 母体 ——
  getMother(): Promise<MotherView>
  // —— 先问后果 ——
  previewDepart(sheetId: SheetId, nodeId: NodeId): Promise<DepartPreview>
  previewChange(
    sheetId: SheetId,
    changeId: ChangeId,
  ): Promise<{ beforeText: string; afterText: string; note: string }>
  // —— 常用的话 ——
  getPhraseBook(context: 'annotate' | 'talk' | 'negotiate'): Promise<string[]>
  // —— 恢复到这一刻：有哪些刻 ——
  listVersions(sheetId: SheetId): Promise<{ version: number; at: string; note: string }[]>
  // —— 命令 ——
  command(sheetId: SheetId, cmd: Command): Promise<CommandReceipt>
  // —— 推送 ——
  subscribe(handler: (push: Push) => void): () => void
}

/** 契约里写的是 `FileHandle`，没展开。界面只把它当不透明的把手传回去。 */
export type FileHandle = { name: string; size: number; mime?: string; bytes?: ArrayBuffer }
