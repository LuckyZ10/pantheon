/**
 * 内核：队伍的真相、一条只往后加的改动流、撤销，以及把真相画成界面要看的样子。
 *
 * 它是一个“受记账约束的东西”（ADR-004、006、007）：
 *   - 所有写都是命令 → 一条改动（先记、再写、再标做完）→ 推送；
 *   - 每张图纸一条串行的队，命令按到的顺序办；
 *   - 撤销不是删，是再追加一条反着的；历史永远完整；
 *   - 报成功之前先确认：每一笔都落了盘才回“好了”。
 *
 * 内核直接就是宿主通道要的“后台”（PantheonBackend）：读、命令、订阅都在这。
 */
import type {
  AnnotationView,
  CaptainLoad,
  ChangeId,
  CommandEnvelope,
  CommandReceipt,
  Conversation,
  ConversationTarget,
  DepartPreview,
  LogEntry,
  Message,
  MotherView,
  NegotiationView,
  NodeDetail,
  Parts,
  Push,
  ReadOp,
  SheetView,
} from '../../contract/src/index.ts'
import type { PantheonBackend } from '../../contract/src/host.ts'
import type {
  Accent,
  AnchorRecord,
  AnnotationRecord,
  ChangeActor,
  ChangeKind,
  ChangeRecord,
  ContractVersion,
  DomainRecord,
  EdgeRecord,
  EdgeState,
  Member,
  ModelRequest,
  NegotiationRecord,
  NodeRecord,
  RoundSchemaShape,
  SheetRecord,
  TaskRecord,
  Thing,
  Write,
} from './model.ts'
import { FLOW, isMajor, isUndoableKind, logKindOf } from './changes.ts'
import { describeCaptainLoad, judgeCaptainLoad, shouldReport } from './captain-load.ts'
import { firstBlocked, grant, heldIndex, wantedLeases } from './locks.ts'
import { MOTHER_ID, initialMotherRecords, motherKey, motherSheet } from './mother.ts'
import { excerpt, named, say, toolLabel, LEASE_KIND_LABEL, type Said } from './plain.ts'
import {
  KernelError,
  notDone,
  markerText,
  type AgentPort,
  type AgentRefusal,
  type AgentStatus,
  type ClockPort,
  type ConversationMessage,
  type LoggerPort,
  type NodeRef,
} from './ports.ts'
import {
  anchorLabel,
  latestUndoable,
  projectNegotiation,
  projectSheet,
  projectSummary,
  refOf,
  type StandingProblem,
  type ViewContext,
} from './project.ts'
import type { StorePort, KvTablePort } from './store.ts'

const SAFE_SHEET_ID = /^[a-z][a-z0-9]*$/

/** 队员出了错、一时说不准怎么办时，让用户照着做的那一句（页头下的说明第二行、出错推送）。字待 Athena 定，先借内核回不出话时现有的那一句。 */
const PROBLEM_HINT = '过一会儿再看；还在的话，看看过程记录'

/** 编号：只用储物柜能当文件名的字符。 */
const randomPart = (): string => globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)
export const newId = (prefix: string): string => `${prefix}-${randomPart()}`

/**
 * “这一轮刚下、队长还没为它干完一轮”最多算多久。借的是设计里现成的数，不另发明：队员等太久，
 * “没给就用母体默认 10 分钟”（negotiation-runtime §2.4）；队长静默的过载线也是 10 分钟（§3.9）。只此一处。
 * 保底用：宿主一直不报队长动过（会话出错、睡着没醒），过了这个数就不再说“在读你的要求”，按空闲画、按钮亮回来。
 * 没有这道保底，宿主不报的话这一轮没有任何办法收尾（run.pause / run.finished 还没做），按钮会永远暗着。
 */
const RUN_START_GRACE_MS = 10 * 60 * 1000

/**
 * 图纸记录上每笔改动都会动的两位：记账用（版本、改动的时刻），不是哪条命令改的。撤销、重做不碰它们。
 */
const SHEET_BOOKKEEPING: ReadonlySet<string> = new Set(['version', 'updatedAt'])

/** 一条命令办成之后要做的事。 */
interface Plan {
  kind: ChangeKind
  by: ChangeActor
  said: Said
  /** 要写的东西。 */
  writes: Write[]
  /**
   * 给了它，commit 就用它、不看 writes（这种时候 writes 写空的）。用在“要写的东西要等
   * beforeCommit 成了才定”的命令上，比如带上刚送到的那句话的编号。
   * 写的东西全在改动记录里，重启重放时一位不缺——不要事后偷偷往表里补，重启会被记录里的旧值盖掉。
   */
  writesAfterCheck?: () => Write[]
  /** 用户刚说的那句话，回执里带回去（界面先插进面板）。可以是现成的，也可以是落盘后才拿得到的。 */
  echo?: Message | (() => Message | undefined)
  /** 办成了要不要在右下角提示一声（带着这条的编号，能撤销的就带“撤销”）。 */
  toast?: string | boolean
  /** 记账之前必须先成的事（比如话已经送到队员那里）。它没成，这笔就不记。 */
  beforeCommit?: () => Promise<void>
  /** 落盘之后做的事（通知队员）。没成不收回这笔，但要出声。 */
  after?: () => Promise<void>
  undoable?: boolean
  /** 这一笔是在撤销哪一笔（撤销和重做都是）。 */
  undoOf?: ChangeId
  /** 小改合并：同一个键连着改，只算一条，撤一次退回最初的样子。 */
  mergeKey?: string
}

/** 给队员的话开头的记号，读回来时去掉。 */
const MARKER_LEADING = /^\[(?:对话|批注 #[^\]]+|商量 #[^\]]+|理解更新 #[^\]]+|任务单 #[^\]]+|交来|通知)\]\s*/

type PushListener = (push: Push) => void
type IndexedTable = 'nodes' | 'edges' | 'domains' | 'annotations' | 'negotiations' | 'tasks'
type IndexedRecord = { sheetId: string }

interface SheetIndexes {
  nodes: Set<string>
  edges: Set<string>
  domains: Set<string>
  annotations: Set<string>
  negotiations: Set<string>
  tasks: Set<string>
}

/** 一支队伍的档案（搬家用的）：谁、负责什么、给它的要求。 */
export interface TeamSpec {
  /** 小写字母和数字的一个词（储物柜的键、文件名都从它来）。 */
  id: string
  name: string
  purpose: string
  order?: number
  captain: TeamMemberSpec
  members: TeamMemberSpec[]
}

export interface TeamMemberSpec {
  name: string
  duty: string
  charter: string
  bounds: string
  tools?: string[]
  cwd?: string
  accent?: Accent
  modelRequest?: ModelRequest
  /** 这位队员接的是哪个 Bot 本人（不开新对话）。不填就是今天的样子：出生一个新对话。 */
  botId?: string
}

/** 一位队员的底稿：它是谁、管什么、连线通到谁。 */
export interface Briefing {
  name: string
  kind: NodeRecord['kind']
  duty: string
  charter: string
  bounds: string
  requirements: string[]
  edges: { id: string; what: string; terms: string[]; toName: string; state: EdgeState }[]
}

export interface KernelOptions {
  store: StorePort
  agents: AgentPort
  clock?: ClockPort
  log?: LoggerPort
  /** 适配层填：这个会话是哪个 Bot 的；不是任何 Bot 的回 undefined。内核自己不知道——会话编号 → Bot 编号这一步只有
   *  宿主/DS Bot 知道，内核不读它们的私有文件。不填 ＝ 没有队员是 Bot 本人，行为和以前一样。 */
  sessionBot?: (sessionId: string) => string | undefined
  /** 适配层填：这个 Bot **现在**住在哪个会话；没有回 undefined。每次都现问、内核不存结果——Bot 的对话会换段
   *  （压缩一次换一个编号），存下来就是往旧编号送话：不报错、可聊天窗里看不到。 */
  botSession?: (botId: string) => string | undefined
}

/** 宿主的真实闹钟。不拖住进程退出：它只在进程本来就在的时候才有意义（测试跑完该退就退）。 */
const afterReal: NonNullable<ClockPort['after']> = (ms, ring) => {
  const timer = setTimeout(ring, ms)
  const handle: unknown = timer
  if (typeof handle === 'object' && handle !== null && 'unref' in handle && typeof handle.unref === 'function') handle.unref()
  return () => clearTimeout(timer)
}
const systemClock: ClockPort = { now: () => new Date().toISOString(), after: afterReal }
const quietLog: LoggerPort = { info: () => {}, warn: () => {}, error: () => {} }

/** 一张表里的全部记录。 */
function allOf<K extends string, V>(table: KvTablePort<K, V>): V[] {
  const out: V[] = []
  for (const [, record] of table.entries()) out.push(record)
  return out
}

export class Kernel implements PantheonBackend {
  private readonly store: StorePort
  private readonly agents: AgentPort
  private readonly clock: ClockPort
  private readonly log: LoggerPort
  private readonly sessionBot: ((sessionId: string) => string | undefined) | undefined
  private readonly listeners = new Set<PushListener>()
  /** 每张图纸一条串行的队。 */
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly indexes = new Map<string, SheetIndexes>()
  /** 反查：这位队员在哪些圈（persistence §1.1）。 */
  private readonly nodeDomains = new Map<string, string[]>()
  private readonly nodeBySession = new Map<string, NodeRecord>()
  /** 接的是 Bot 本人的队员，按 Bot 编号认（Bot 编号不换；会话编号会换）。 */
  private readonly nodeByBot = new Map<string, NodeRecord>()
  /** 队员刚才在干什么（一句话，角标后面跟着）。 */
  private readonly activity = new Map<string, string>()
  /**
   * 哪位队员身上带着一件没解决的事（W284 的 C）：出错时立，图纸的状态、底栏、页头下的说明都从它推——
   * 以前错误只走一条几秒就没了的提示条，图纸从头到尾写“一切正常”。它再动起来、说了话，或者（队长）被叫活时清。
   * 只在内存里：它说的是“这位队员身上**刚**出过错”，重启之后有没有好，由下一次真叫它来回答。
   */
  private readonly standing = new Map<string, StandingProblem>()
  /** 这位队员上次干完一轮（running → idle）的时刻。督察队长的静默用（§3.9）。只在内存里：
   *  它只在“还有没读的回报”时才有意义，重启后没未读的就不算；有未读的从重启起算，偏保守、不冤枉人。 */
  private readonly lastTurnEndAt = new Map<string, number>()
  /** 这位队员上次干完一轮（running → idle）时，图纸上那一轮的编号（§2.1）。只在内存里。
   *  用来答“这一轮下出去之后，它干完过一轮没有”——按事实比，不比时刻（时刻会撞在同一毫秒，时钟也会倒）。 */
  private readonly turnEndedIn = new Map<string, string>()
  /** 每张图纸的队长上次报“过载 / 缓解”的级别和时刻（§3.9 不刷屏）。 */
  private readonly loadReported = new Map<string, { level: CaptainLoad['level']; at: number }>()
  /** 这位队员的会话里，内核加的几句说明（遇到了问题之类）。 */
  private readonly systemNotes = new Map<string, ConversationMessage[]>()
  /** 这位队员的会话里见到过的最大 seq：系统说明拿它加一小步排进对话（契约 §12.2 混排）。 */
  private readonly lastSeq = new Map<string, number>()
  /** 同一个 seq 底数上几句说明的先后（各加千分之几，不撞车）。 */
  private readonly noteTicks = new Map<string, { base: number; tick: number }>()
  private hostTools: readonly string[] = []
  private offs: Array<() => void> = []
  private started = false
  /** 读明白那半段正在跑（或者跑完了）的那个 Promise。同一时刻只读一遍。 */
  private loading: Promise<void> | undefined
  private readonly ctx: ViewContext

  constructor(options: KernelOptions) {
    this.store = options.store
    this.agents = options.agents
    this.clock = options.clock ?? systemClock
    this.log = options.log ?? quietLog
    // botSession（这位 Bot 现在住哪）步 1 里内核没有读它的地方——往哪送话是步 2 的事。口子先在 KernelOptions 上立着，
    // 适配层那时填；这里不存一个没人读的字段（存了就是死代码，类型检查也会指出来）。
    this.sessionBot = options.sessionBot
    const self = this
    this.ctx = {
      store: this.store,
      agents: this.agents,
      get availableTools() { return self.hostTools },
      activityNote: (nodeId) => self.activity.get(nodeId),
      standingProblemOf: (nodeId) => self.standing.get(nodeId),
      nodesOf: (sheetId) => self.listIndexed(sheetId, 'nodes') as NodeRecord[],
      edgesOf: (sheetId) => self.listIndexed(sheetId, 'edges') as EdgeRecord[],
      domainsOf: (sheetId) => self.listIndexed(sheetId, 'domains') as DomainRecord[],
      annotationsOf: (sheetId) => self.listIndexed(sheetId, 'annotations') as AnnotationRecord[],
      negotiationsOf: (sheetId) => self.listIndexed(sheetId, 'negotiations') as NegotiationRecord[],
      tasksOf: (sheetId) => self.listIndexed(sheetId, 'tasks') as TaskRecord[],
      captainLoadOf: (sheetId) => self.captainLoadOf(sheetId),
      canRunOf: (sheet) => self.canRunOf(sheet),
      runJustStarted: (sheet) => self.runJustStarted(sheet),
      motherCaptainSheetId: () => self.tryMotherCaptain()?.sheetId,
      domainsOfNode: (nodeId) => (self.nodeDomains.get(nodeId) ?? []).map((id) => self.store.domains.get(id) as DomainRecord),
      motherDomain: (id) => allOf(self.store.mother).find((r): r is Extract<typeof r, { kind: 'domain' }> => r.kind === 'domain' && r.id === id),
      allSheets: () => allOf(self.store.sheets).sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt)),
    }
  }

  // ================================================================
  // 启动
  // ================================================================
  /**
   * 启动的前半段：把存着的东西读明白——游标、母体、索引、没办完的改动。不送一句话。
   *
   * 单独露出来是给适配层的。插件重载时宿主里已经有活着的 agent，要给它们把工具挂回去；认出“这个会话是哪位队员”
   * 靠的是索引，而索引以前在 start() 里才立——补挂跑在它前面，一位都认不出，队长、队员手里都是空的
   * （PR #30 上 Theseus 的验证审）。次序于是必须是：load()（认得人）→ 挂工具 → start()（恢复投递）。
   * 不能反过来把补挂挪到 start() 之后：start() 里有两处会给活着的队员送话（线上攒着的活交过去、没确认送到的
   * 任务单重发），话一到队员就动手，动手要用工具。
   *
   * 读失败了不留“在读”的记号：下次调用从头再读，而不是带着空索引悄悄往下走。
   */
  async load(): Promise<void> {
    this.loading ??= (async () => {
      if (this.store.meta.get('cursor') === undefined) await this.store.meta.put('cursor', { kind: 'cursor', seq: 0 })
      await this.ensureMother()
      this.rebuildIndexes()
      await this.recover()
    })().catch((error: unknown) => {
      this.loading = undefined
      throw error
    })
    return this.loading
  }

  /** 启动的后半段：接上队员那边的动静，再做恢复投递（攒着的活、没确认送到的任务单）。前面先走一遍 load()。只该跑一次。 */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    await this.load()
    this.hostTools = await this.agents.availableTools()
    const onReady = this.agents.events.onReady
    this.offs.push(
      this.agents.events.onStatus((sessionId, status) => this.onAgentStatus(sessionId, status)),
      this.agents.events.onMessage((sessionId, message) => this.onAgentMessage(sessionId, message)),
      this.agents.events.onError((sessionId, problem, refusal) => this.onAgentError(sessionId, problem, refusal)),
      ...(onReady === undefined ? [] : [onReady((sessionId) => this.onAgentReady(sessionId))]),
    )
    // 上次先断开、后来接上了、活还没交完的：接着交，别让活悄悄丢在半路。
    for (const edge of allOf(this.store.edges)) {
      if (edge.state === 'connected' && edge.hoarded.length > 0) await this.deliverHoarded(edge)
    }
    // 上次记了“已投递”、任务单却没确认送到的（崩在发和记回执之间）：重发，不猜它收到了（§2.10 第 6 条）。
    await this.redeliverUnconfirmed()
    // 同一把锁两件活都说自己占着：数据坏了。出声、不自动修——挑一个放掉是猜，谁该让得人来看。
    this.auditLocks()
    // 重启前记在图纸上的那一轮，“刚下”的保底要接着走：重启后订阅者还没接上、也没有事件来推，
    // 闹钟得上在这里，不然界面上那一轮永远不会被摘掉。
    for (const sheet of this.ctx.allSheets()) if (sheet.run !== undefined) this.armGraceExpiry(sheet.id)
  }

  /** 重启时查一遍锁有没有撞车：同一把锁被两件活持有是数据出错。只报，不改（改就是猜）。 */
  private auditLocks(): void {
    const byKey = new Map<string, TaskRecord[]>()
    for (const [, task] of this.store.tasks.entries()) {
      for (const lease of task.leases) {
        const key = `${lease.kind}:${lease.target}`
        byKey.set(key, [...(byKey.get(key) ?? []), task])
      }
    }
    let collisions = 0
    for (const [key, holders] of byKey) {
      if (holders.length < 2) continue
      collisions += 1
      this.log.error(`kernel: lock ${key} is held by ${holders.length} tasks (${holders.map((t) => `${t.id} → ${t.assignee}`).join(', ')}); data is inconsistent, not auto-fixing`)
    }
    if (collisions > 0) this.log.error(`kernel: ${collisions} lock(s) have more than one holder after restart; the sheet shows the first holder only`)
  }

  /**
   * 重启时把“拿着锁、却没确认任务单送到”的活重发一遍（hypergraph-model §2.10 第 6 条）。
   *
   * 确定的信号：delivery 是 delivered、promptMessageId 是空的——发成功了才会记回执。
   * 分不清是“没发出去”还是“发出去了但回执没记”，所以不猜：重发。重复一张任务单最坏是队员
   * 看到两遍；占着锁、人却不知道有活，才是真会卡死队伍的错。
   * 重发还送不到的：标没做成、放锁、出声，让等着的接上——不悄悄留着。
   */
  private async redeliverUnconfirmed(): Promise<void> {
    const bySheet = new Map<string, TaskRecord[]>()
    for (const [, task] of this.store.tasks.entries()) {
      if (task.delivery !== 'delivered' || task.promptMessageId !== undefined) continue
      bySheet.set(task.sheetId, [...(bySheet.get(task.sheetId) ?? []), task])
    }
    for (const [sheetId, tasks] of bySheet) {
      const sheet = this.store.sheets.get(sheetId)
      if (sheet === undefined) continue
      await this.enqueue(sheetId, async () => {
        for (const stale of tasks) {
          const task = this.store.tasks.get(stale.id)
          if (task === undefined || task.delivery !== 'delivered' || task.promptMessageId !== undefined) continue
          this.log.warn(`kernel: task ${task.id} was marked delivered but its prompt was never confirmed; sending again`)
          const assignee = this.store.nodes.get(task.assignee)
          try {
            if (assignee?.sessionId === undefined) throw new Error('the assignee has no session')
            const sent = await this.agents.send(refOf(assignee), `${markerText({ kind: 'task', id: task.id })} ${task.title}\n做什么：${task.brief.what}\n给谁：${task.brief.forWhom}\n最在乎：${task.brief.caresMost}`, { kind: 'task', id: task.id })
            await this.store.tasks.update(task.id, (t) => ({ ...t, promptMessageId: sent.messageId }))
          } catch (error) {
            this.log.error(`kernel: task ${task.id} could not be redelivered to ${assignee?.name ?? 'its assignee'}: ${String(error)}`)
            const failed: TaskRecord = { ...task, delivery: 'done', outcome: 'failed', note: '重启后任务单还是没送到队员手里', leases: [], updatedAt: this.clock.now() }
            await this.commitFlowInQueue(sheet, { kind: 'system' }, 'task.done', say('万神殿', '一件活没送到', task.title, `${excerpt(task.title)}重启后还是没送到`), [{ table: 'tasks', key: task.id, value: failed }])
          }
        }
        await this.wakeQueue(sheet)
      })
    }
    if (bySheet.size > 0) this.log.info(`kernel: re-sent unconfirmed task prompts on ${bySheet.size} sheet(s)`)
  }

  dispose(): void {
    for (const off of this.offs) off()
    this.offs = []
    for (const cancel of this.graceTimers.values()) cancel()
    this.graceTimers.clear()
    this.listeners.clear()
  }

  private async ensureMother(): Promise<void> {
    if (this.store.sheets.get(MOTHER_ID) !== undefined) return
    const now = this.clock.now()
    const skills = await this.agents.listSkills()
    await this.store.sheets.put(MOTHER_ID, motherSheet(now))
    for (const record of initialMotherRecords(skills)) await this.store.mother.put(motherKey(record), record)
    this.log.info('kernel: mother created')
  }

  private indexesOf(sheetId: string): SheetIndexes {
    let ix = this.indexes.get(sheetId)
    if (ix === undefined) {
      ix = { nodes: new Set(), edges: new Set(), domains: new Set(), annotations: new Set(), negotiations: new Set(), tasks: new Set() }
      this.indexes.set(sheetId, ix)
    }
    return ix
  }

  private listIndexed(sheetId: string, table: IndexedTable): IndexedRecord[] {
    const out: IndexedRecord[] = []
    for (const key of this.indexesOf(sheetId)[table]) {
      const record = this.store[table].get(key)
      if (record !== undefined) out.push(record)
    }
    return out
  }

  /** 启动时扫一遍各表，把索引立起来（图纸只有几十个元素，扫得起）。 */
  private rebuildIndexes(): void {
    this.indexes.clear()
    this.nodeDomains.clear()
    this.nodeBySession.clear()
    this.nodeByBot.clear()
    const tables: IndexedTable[] = ['nodes', 'edges', 'domains', 'annotations', 'negotiations', 'tasks']
    for (const table of tables) {
      const rows = this.store[table].entries() as unknown as IterableIterator<[string, { sheetId: string; sessionId?: string; botId?: string; members?: Member[] }]>
      for (const [key, record] of rows) {
        this.indexesOf(record.sheetId)[table].add(key)
        if (table === 'nodes' && record.sessionId !== undefined) this.nodeBySession.set(record.sessionId, record as unknown as NodeRecord)
        if (table === 'nodes' && record.botId !== undefined) this.nodeByBot.set(record.botId, record as unknown as NodeRecord)
        if (table === 'domains') for (const member of record.members ?? []) this.indexNodeDomain(member.nodeId, key)
      }
    }
  }

  private indexNodeDomain(nodeId: string, domainId: string): void {
    const list = this.nodeDomains.get(nodeId) ?? []
    if (!list.includes(domainId)) list.push(domainId)
    this.nodeDomains.set(nodeId, list)
  }

  // ================================================================
  // 没办完的改动（persistence §5.2）：先记后写，写到一半崩了，重启时补齐或标出来
  // ================================================================
  private async recover(): Promise<void> {
    const pending = allOf(this.store.changes).filter((c) => c.applied !== true).sort((a, b) => a.seq - b.seq)
    for (const change of pending) {
      const state = this.inspectWrites(change)
      if (state === 'after') {
        await this.store.changes.update(change.id, (c) => ({ ...c, applied: true }))
        this.log.info(`kernel: change ${change.id} had landed; marked done`)
      } else if (state === 'before') {
        // 记了、一笔都没写（或者一笔都没动过）：把它办完。
        await this.applyWrites(change.after)
        await this.store.changes.update(change.id, (c) => ({ ...c, applied: true }))
        this.log.info(`kernel: change ${change.id} was recorded but not applied; applied now`)
      } else {
        await this.store.changes.update(change.id, (c) => ({ ...c, applied: 'unknown' }))
        this.log.error(`kernel: change ${change.id} is half applied and cannot be told apart; left as unknown`)
      }
    }
    if (pending.length > 0) this.rebuildIndexes()
  }

  /** 各表现在是改之前的样子、改之后的样子，还是分不出来。 */
  private inspectWrites(change: ChangeRecord): 'before' | 'after' | 'unknown' {
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
    let sawBefore = 0
    let sawAfter = 0
    for (let i = 0; i < change.after.length; i++) {
      const after = change.after[i]
      const before = change.before[i]
      const current = this.store[after.table].get(after.key) as unknown
      if (same(current, after.value)) sawAfter += 1
      else if (same(current, before?.value)) sawBefore += 1
      else return 'unknown'
    }
    // 有的表已经写上、有的还没写上：这是写到一半，补齐到 after；只有完全对不上才标 unknown。
    return sawBefore > 0 ? 'before' : 'after'
  }

  private async applyWrites(writes: Write[]): Promise<void> {
    for (const write of writes) {
      if (write.value === undefined) await this.store[write.table].delete(write.key)
      else await this.store[write.table].put(write.key, write.value as never)
    }
  }

  private async beforeOf(writes: Write[], inheritFrom?: ChangeRecord): Promise<Write[]> {
    return writes.map((w) => {
      const inherited = inheritFrom?.before.find((b) => b.table === w.table && b.key === w.key)
      const current = inherited !== undefined ? inherited.value : this.store[w.table].get(w.key)
      return { table: w.table, key: w.key, ...(current === undefined ? {} : { value: current }) }
    })
  }

  // ================================================================
  // 通道要的三样：读、命令、订阅
  // ================================================================
  subscribe(listener: PushListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(push: Push): void {
    for (const listener of [...this.listeners]) {
      try { listener(push) } catch (error) { this.log.warn(`kernel: a push listener threw: ${String(error)}`) }
    }
  }

  async read(op: ReadOp, args: Record<string, string>): Promise<unknown> {
    switch (op) {
      case 'listSheets': return this.ctx.allSheets().map((s) => projectSummary(this.ctx, s))
      case 'getSheet': return this.requireView(args['id'])
      case 'listDeliveries': return []
      case 'getConversation': return this.readConversation(args)
      case 'getNode': {
        const view = this.requireView(args['sheetId'])
        const node = this.requireNode(args['sheetId'], args['nodeId'])
        const nodeView = view.nodes.find((n) => n.id === node.id)
        if (nodeView === undefined) throw new KernelError('unknown', '找不到这位队员了', '回到总目录再点一次')
        const detail: NodeDetail = {
          view: nodeView,
          cognition: node.cognition.filter((c) => !c.undone).map(({ at, because, changed }) => ({ at, because, changed })),
          tools: node.tools.map((t) => ({ name: toolLabel(t), present: this.hostTools.includes(t) })),
        }
        return detail
      }
      case 'getNegotiation': {
        const n = this.store.negotiations.get(args['id'] ?? '')
        if (n === undefined) throw new KernelError('unknown', '这场商量不在了', '回到图纸再点一次')
        const view: NegotiationView = projectNegotiation(this.ctx, n)
        return view
      }
      case 'getLog': return this.readLog(args)
      case 'getAnnotations': {
        const annotations: AnnotationView[] = this.requireView(args['sheetId']).annotations
        return annotations
      }
      case 'getMother': return this.readMother()
      case 'previewDepart': {
        const node = this.requireNode(args['sheetId'], args['nodeId'])
        const edges = this.ctx.edgesOf(node.sheetId).filter((e) => e.from === node.id || e.to === node.id)
        const others = this.ctx.nodesOf(node.sheetId).filter((n) => n.id !== node.id && n.kind !== 'captain' && n.departedAt === undefined)
        const preview: DepartPreview = { pendingTasks: 0, edgesAffected: edges.length, keepDays: 30, handOverOptions: others.map((n) => ({ id: n.id, name: n.name })) }
        return preview
      }
      case 'previewChange': {
        const change = this.store.changes.get(args['changeId'] ?? '')
        if (change === undefined) throw new KernelError('unknown', '找不到这一处改动了', '回到图纸再点一次')
        return { beforeText: this.describeWrites(change.before), afterText: this.describeWrites(change.after), note: change.note }
      }
      case 'getPhraseBook': {
        const book = {
          annotate: ['字太多', '换个说法', '这一块不要了', '重画'],
          talk: ['你现在在做什么？', '提一个新要求', '让它改回来'],
          negotiate: ['让它们继续', '我来定', '先停下'],
        } as const
        return [...(book[args['context'] as keyof typeof book] ?? book.talk)]
      }
      case 'listVersions': {
        const sheet = this.store.sheets.get(args['sheetId'] ?? '')
        if (sheet === undefined) throw new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次')
        const majors = allOf(this.store.changes).filter((c) => c.sheetId === sheet.id && isMajor(c.kind)).sort((a, b) => a.seq - b.seq)
        let version = sheet.version - majors.length
        return majors.map((c) => ({ version: (version += 1), at: c.at, note: c.note }))
      }
      default: throw notDone()
    }
  }

  private requireView(sheetId: string | undefined): SheetView {
    if (sheetId === undefined) throw new KernelError('unknown', '不知道你说的是哪张图纸', '回到总目录再点一张')
    const view = projectSheet(this.ctx, sheetId)
    if (view === undefined) throw new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次')
    return view
  }

  private requireNode(sheetId: string | undefined, nodeId: string | undefined): NodeRecord {
    if (sheetId === undefined || nodeId === undefined) throw new KernelError('unknown', '不知道你说的是哪位队员', '回到图纸再点一次')
    const node = this.store.nodes.get(nodeId)
    if (node === undefined || node.sheetId !== sheetId) throw new KernelError('unknown', '找不到这位队员了', '回到总目录再点一次')
    return node
  }

  private requireEdge(sheetId: string, edgeId: string | undefined): EdgeRecord {
    const edge = edgeId === undefined ? undefined : this.store.edges.get(edgeId)
    if (edge === undefined || edge.sheetId !== sheetId) throw new KernelError('edge-missing', '这根线不在了', '刷新一下再试')
    return edge
  }

  private requireDomain(sheetId: string, domainId: string | undefined): DomainRecord {
    const domain = domainId === undefined ? undefined : this.store.domains.get(domainId)
    if (domain === undefined || domain.sheetId !== sheetId) throw new KernelError('unknown', '找不到这个圈了', '刷新一下再试')
    return domain
  }

  private requireAnnotation(sheetId: string, annotationId: string | undefined): AnnotationRecord {
    const record = annotationId === undefined ? undefined : this.store.annotations.get(annotationId)
    if (record === undefined || record.sheetId !== sheetId) throw new KernelError('unknown', '找不到这条批注了', '刷新一下再试')
    return record
  }

  private requireNegotiation(sheetId: string, negotiationId: string | undefined): NegotiationRecord {
    const record = negotiationId === undefined ? undefined : this.store.negotiations.get(negotiationId)
    if (record === undefined || record.sheetId !== sheetId) throw new KernelError('unknown', '这场商量不在了', '回到图纸再点一次')
    return record
  }

  private requireTask(sheetId: string, taskId: string | undefined): TaskRecord {
    const record = taskId === undefined ? undefined : this.store.tasks.get(taskId)
    if (record === undefined || record.sheetId !== sheetId) throw new KernelError('unknown', '这件活不在了', '回到图纸再点一次')
    return record
  }

  /** 一笔改动动了什么，说成人话（“连线「甲」→「乙」：先断开、批注「…」：在改”）。 */
  private describeWrites(writes: Write[]): string {
    if (writes.length === 0) return '（没有东西）'
    const words: Record<Write['table'], string> = { sheets: '这张图纸', nodes: '队员', edges: '连线', domains: '圈', annotations: '批注', negotiations: '一场商量', tasks: '一件活', mother: '母体', roles: '角色' }
    const states: Record<string, string> = { connected: '接着', disconnected: '先断开', cut: '断在原地' }
    const statuses: Record<string, string> = { pending: '待看', fixing: '在改', done: '改好了', cancelled: '算了', open: '踩了', filled: '填好了', returned: '已交回母体' }
    // 活的四种样子单独一张表：它和批注都有个 done，意思不一样（“已完成”对“改好了”）。
    const deliveries: Record<string, string> = { 'waiting-lock': '在等锁', delivered: '已投递', running: '在干', done: '已完成', shelved: '先放着' }
    return writes.map((w) => {
      if (w.value === undefined) return `${words[w.table]}（去掉）`
      const record = w.value as { name?: string; title?: string; from?: string; to?: string; state?: string; status?: string; delivery?: string; version?: number }
      let who = record.name !== undefined ? named(record.name) : record.title !== undefined ? `「${record.title}」` : ''
      if (w.table === 'edges' && record.from !== undefined) who = this.edgeShort({ from: record.from, to: record.to ?? '' })
      const detail = typeof record.state === 'string' ? states[record.state] : typeof record.delivery === 'string' ? deliveries[record.delivery] : typeof record.status === 'string' ? statuses[record.status] : undefined
      return `${words[w.table]}${who}${detail !== undefined ? `：${detail}` : ''}`
    }).join('、')
  }

  private readMother(): MotherView {
    const domains: MotherView['domains'] = []
    const skills: MotherView['skills'] = []
    const lessons: MotherView['lessons'] = []
    for (const record of allOf(this.store.mother)) {
      if (record.kind === 'domain') {
        domains.push({
          id: record.id,
          name: record.name,
          gives: record.gives,
          settings: record.adjustable.map((spec) => ({
            key: spec.key,
            label: spec.label,
            value: spec.choices?.[0]?.value ?? spec.min ?? 0,
            kind: spec.kind,
            ...(spec.unit === undefined ? {} : { unit: spec.unit }),
            ...(spec.min === undefined ? {} : { min: spec.min }),
            ...(spec.max === undefined ? {} : { max: spec.max }),
            ...(spec.choices === undefined ? {} : { choices: spec.choices }),
            scope: spec.scope,
            locked: true,
          })),
        })
      } else if (record.kind === 'skill') {
        skills.push({ id: record.id, name: record.name, description: record.description, source: record.source })
      } else if (record.kind === 'lesson' && !record.deprecated) {
        lessons.push({ id: record.id, pit: record.pit, fix: record.fix, fromSheetName: this.store.sheets.get(record.fromSheet)?.name ?? '一支队伍', usedBy: record.usedBy.map((u) => ({ sheetName: this.store.sheets.get(u.sheetId)?.name ?? '一支队伍', how: u.how })), version: record.version })
      }
    }
    return { domains, lessons, newLessonCount: 0, skills, captains: this.captainLoads() }
  }

  private readLog(args: Record<string, string>): LogEntry[] {
    const sheetId = args['sheetId']
    if (sheetId === undefined) throw new KernelError('unknown', '不知道你说的是哪张图纸', '回到总目录再点一张')
    const fromSeq = Number(args['fromSeq'] ?? 0)
    return allOf(this.store.changes)
      .filter((c) => c.sheetId === sheetId && c.seq > fromSeq)
      .sort((a, b) => a.seq - b.seq)
      .map((c) => ({ at: c.at, text: c.note, kind: logKindOf(c.kind) }))
  }

  /** 对话面板要的东西。队员说的话在宿主的会话日志里，内核只在这里把它们和自己的几句说明拼起来。 */
  private async readConversation(args: Record<string, string>): Promise<Conversation> {
    let target: ConversationTarget
    try { target = JSON.parse(args['target'] ?? '') as ConversationTarget } catch { throw new KernelError('unknown', '不知道你要跟谁说话', '回到图纸再点一次') }
    const node = this.resolveTarget(args['sheetId'], target)
    const page = await this.conversationOf(node, args['beforeMessageId'] ?? args['before'])
    // 接话人的状态和能力看它自己那张图纸（母体代答时它不在入口那张图纸上，§12.4）。
    const ownView = this.requireView(node.sheetId)
    const nodeView = ownView.nodes.find((n) => n.id === node.id)
    const conversation: Conversation = {
      conversationId: this.conversationIdOf(node),
      title: target.kind === 'domain' ? (this.store.domains.get(target.id)?.name ?? node.name) : node.name,
      subtitle: node.kind === 'captain' && node.sheetId === args['sheetId'] ? '这个项目的总管，帮你张罗全队' : node.duty,
      // 读取快照的状态保持对象形（§12.2）；推送里的 status 才是字符串。
      ...(nodeView === undefined ? {} : { status: { state: nodeView.badge.state, note: nodeView.badge.note } }),
      messages: page.messages.map(({ seq: _seq, ...m }) => m),
      more: page.more,
      requirements: node.requirements.map(({ text, at, fresh }) => ({ text, at, fresh })),
      quickReplies: ['你现在在做什么？', '提一个新要求', '让它改回来'],
      canSend: (nodeView?.can.talk ?? false) && node.sessionId !== undefined,
    }
    return conversation
  }

  /**
   * 对话目标 → 那位队员（§12.2、§12.4）。队长就是这张图纸的队长；圈有圈主找圈主，
   * 没有圈主找母体队长——不悄悄改派给这张图纸的队长。
   */
  private resolveTarget(sheetId: string | undefined, target: ConversationTarget): NodeRecord {
    if (sheetId === undefined) throw new KernelError('unknown', '不知道你说的是哪张图纸', '回到总目录再点一张')
    if (target.kind === 'node') return this.requireNode(sheetId, target.id)
    if (target.kind === 'captain') {
      const captain = this.ctx.nodesOf(sheetId).find((n) => n.kind === 'captain')
      if (captain === undefined) throw new KernelError('assembling', '这张图纸还没有队长', '稍等')
      return captain
    }
    const domain = this.requireDomain(sheetId, target.id)
    if (domain.ownerId !== undefined) return this.requireNode(sheetId, domain.ownerId)
    return this.motherCaptain()
  }

  /**
   * 母体队长：看管母体定义的万神殿队伍的队长（§12.4、ADR-008）。是谁记在 meta 里
   * （部署把队伍搬进来时指定，不硬编码名字或编号）；万神殿图纸上的队长入口和
   * 项目图纸的圈入口指向同一段会话。还没就位就如实说，不虚报送达。
   */
  private motherCaptain(): NodeRecord {
    const meta = this.store.meta.get('motherCaptain')
    const captain = meta?.kind === 'mother-captain' ? this.store.nodes.get(meta.nodeId) : undefined
    if (captain === undefined || captain.kind !== 'captain' || captain.departedAt !== undefined) {
      throw new KernelError('assembling', '暂时找不到负责这项本事的队员', '你的话没丢：等一会儿再说一次；还不行，看看过程记录')
    }
    return captain
  }

  /**
   * 指定母体队长（部署把万神殿队伍搬进来时调一次）。已经指定过就是空操作——
   * 第一位是看管母体定义的那位，不被后来的队伍悄悄顶替。
   */
  designateMotherCaptain(nodeId: string): Promise<void> {
    const node = this.store.nodes.get(nodeId)
    if (node === undefined || node.kind !== 'captain') return Promise.reject(new KernelError('unknown', '母体队长得是一位队长', '看看队伍档案'))
    const existing = this.store.meta.get('motherCaptain')
    if (existing?.kind === 'mother-captain') {
      if (existing.nodeId !== nodeId) this.log.warn(`kernel: mother captain stays ${existing.nodeId}; ignored ${nodeId}`)
      return Promise.resolve()
    }
    return this.store.meta.put('motherCaptain', { kind: 'mother-captain', nodeId }).then(() => {
      this.log.info(`kernel: mother captain is ${nodeId}`)
    })
  }

  /** 一段真实会话的编号（§12.5）：有原生会话就用它的编号，各入口相同；还没出生先拿队员编号顶，出生换了原生会话就换编号。 */
  private conversationIdOf(node: NodeRecord): string {
    return node.sessionId ?? `unborn:${node.id}`
  }

  /**
   * 翻一页对话。带 beforeMessageId 时往前翻，游标找不到如实报错（不悄悄退回第一页）；
   * 返回这一页（最多 limit 条，从旧到新）和“前面还有没有”。
   * 系统说明和会话消息按同一顺序混排、同一个游标翻页（§12.2）：说明拿它出生时会话里
   * 最新的 seq 加一小步，排在说它那句话之后、下一句之前。
   */
  private async conversationOf(node: NodeRecord, beforeMessageId?: string, limit = 50): Promise<{ messages: ConversationMessage[]; more: boolean }> {
    const notes = this.systemNotes.get(node.id) ?? []
    let spoken: ConversationMessage[] = []
    if (node.sessionId !== undefined) {
      const all = await this.agents.conversation(refOf(node), { limit: Number.MAX_SAFE_INTEGER })
      const maxSeq = all.reduce((max, m) => Math.max(max, m.seq ?? 0), 0)
      if (maxSeq > (this.lastSeq.get(node.id) ?? 0)) this.lastSeq.set(node.id, maxSeq)
      spoken = all.filter((m) => m.text.trim() !== '').map((m) => ({ ...m, text: m.by === 'user' ? m.text.replace(MARKER_LEADING, '') : m.text }))
    }
    // 顺序是死的：先 seq，再时刻，再编号——时刻相等也不靠运气（§12.2）。
    const merged = [...spoken, ...notes].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    if (beforeMessageId !== undefined && beforeMessageId !== '') {
      const at = merged.findIndex((m) => m.id === beforeMessageId)
      if (at === -1) throw new KernelError('unknown', '翻不到那一页了', '回到最新的对话再来')
      const start = Math.max(0, at - limit)
      return { messages: merged.slice(start, at), more: start > 0 }
    }
    const messages = merged.slice(-limit)
    return { messages, more: merged.length > messages.length }
  }

  /** 系统说明排在哪：会话里最新一句之后一小步；同一底数上几句说明依次再挪一小步。 */
  private async noteSeqFor(node: NodeRecord): Promise<number> {
    let base = this.lastSeq.get(node.id)
    if (base === undefined) {
      base = 0
      if (node.sessionId !== undefined) {
        try {
          const latest = await this.agents.conversation(refOf(node), { limit: 1 })
          base = latest.at(-1)?.seq ?? 0
        } catch (error) {
          this.log.warn(`kernel: could not place a note in ${node.id}'s conversation: ${String(error)}`)
        }
      }
      this.lastSeq.set(node.id, base)
    }
    const entry = this.noteTicks.get(node.id)
    const tick = entry !== undefined && entry.base === base ? entry.tick + 1 : 1
    this.noteTicks.set(node.id, { base, tick })
    return base + Math.min(tick, 999) / 1000
  }

  // ================================================================
  // 命令：每张图纸一条队，按到的顺序办
  // ================================================================
  private enqueue<T>(sheetId: string, task: () => Promise<T>): Promise<T> {
    const tail = this.queues.get(sheetId) ?? Promise.resolve()
    const run = tail.then(task, task)
    this.queues.set(sheetId, run.catch(() => {}))
    return run
  }

  async command(envelope: CommandEnvelope): Promise<CommandReceipt> {
    // 图纸在入队前只看“在不在、是不是母体”；真正办的时候在队里重读——
    // 两条命令先后排进队，若都拿入队前那一份，第二条看到的是第一条办完之前的旧图（比如都还没记 run），
    // “上一轮还在跑”这类检查就会放行。次序是在队里才定下来的，读也得在队里读。
    const head = this.store.sheets.get(envelope.sheetId)
    if (head === undefined) return this.fail(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    if (head.id === MOTHER_ID) return this.fail(new KernelError('locked', '母体只能看，不能直接改', '想改，跟万神殿说'))
    return this.enqueue(head.id, async () => {
      try {
        const sheet = this.store.sheets.get(envelope.sheetId)
        if (sheet === undefined) return this.fail(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
        const plan = await this.planOf(envelope, sheet)
        if (plan === undefined) throw notDone()
        return await this.commit(sheet, envelope, plan)
      } catch (error) {
        return this.fail(error)
      }
    })
  }

  private fail(error: unknown): CommandReceipt {
    if (error instanceof KernelError) {
      return { ok: false, error: { code: error.code, message: error.message, ...(error.whatYouCanDo === undefined ? {} : { whatYouCanDo: error.whatYouCanDo }) } }
    }
    this.log.error(`kernel: command failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    return { ok: false, error: { code: 'unknown', message: '遇到一个问题，它们正在整理', whatYouCanDo: '过一会儿再看；还在的话，看看过程记录' } }
  }

  /** 下一步该记几号。游标在 meta 里，不用时间戳（时钟会倒）。 */
  private async nextSeq(): Promise<number> {
    const meta = await this.store.meta.update('cursor', (c) => (c.kind === 'cursor' ? { ...c, seq: c.seq + 1 } : c))
    return meta.kind === 'cursor' ? meta.seq : 0
  }

  /**
   * 记一笔、写各表、标做完（persistence §5.2 的次序，一步都不省）：
   *   1. 游标 +1，得到编号；
   *   2. 先把改动记下来（applied: false），带上改之前、改之后每条记录的样子；
   *   3. 一张表一张表地写，每一笔落了盘才写下一笔；
   *   4. 再标 applied: true；
   *   5. 推送、办后面的事。
   * 必须在图纸的队里跑。
   */
  private async commit(sheet: SheetRecord, envelope: CommandEnvelope, planOrFactory: Plan | ((changeId: string) => Plan)): Promise<CommandReceipt> {
    const seq = await this.nextSeq()
    const changeId = `${sheet.id}_${seq}` satisfies ChangeId
    const plan = typeof planOrFactory === 'function' ? planOrFactory(changeId) : planOrFactory
    if (plan.beforeCommit !== undefined) await plan.beforeCommit()
    const at = this.clock.now()
    const undoable = plan.undoable ?? (isUndoableKind(plan.kind) && !FLOW.has(plan.kind))
    // 要写的东西等到该先成的事成了才取（beforeCommit 在上面已经跑完）。没有 writesAfterCheck 的命令，取到的就是它自己的 writes。
    const planned = plan.writesAfterCheck === undefined ? plan.writes : plan.writesAfterCheck()
    // 大改让图纸版本 +1；小改、流只更新时间。
    // 命令自己写了图纸记录（改名、排序、打开、开始一轮……）：版本和时间并进它那一条，不再追加第二条。
    // 以前是固定再追加一条 { ...旧图纸, version, updatedAt }，同键后写先写——把命令自己改的那一位盖了回去：
    // 回执说改好了、改动流里也记了，图纸上的名字/顺序/openedAt 却没变。改别的表（队员、连线、圈）的命令不受影响，照旧追加。
    const stamped = (value: SheetRecord): SheetRecord => ({ ...value, version: sheet.version + (isMajor(plan.kind) ? 1 : 0), updatedAt: at })
    const own = planned.find((w) => w.table === 'sheets' && w.key === sheet.id)
    const writes: Write[] = own === undefined
      ? [...planned, { table: 'sheets', key: sheet.id, value: stamped(sheet) }]
      : planned.map((w) => (w === own ? { ...w, value: stamped(own.value as SheetRecord) } : w))
    // 小改合并：连着挪同一张卡片，只算一条，撤一次退回最初的位置。
    let mergedInto: ChangeRecord | undefined
    if (plan.mergeKey !== undefined) {
      const top = latestUndoable(this.store.changes, sheet.id)
      if (top !== undefined && top.kind === plan.kind && this.mergeKeyOf(top) === plan.mergeKey) mergedInto = top
    }
    const change: ChangeRecord = {
      id: changeId,
      sheetId: sheet.id,
      seq,
      at,
      by: plan.by,
      kind: plan.kind,
      before: await this.beforeOf(writes, mergedInto),
      after: writes,
      command: { commandId: envelope.commandId, type: envelope.type },
      note: plan.said.text,
      ...(plan.undoOf === undefined ? {} : { undoOf: plan.undoOf }),
      applied: false,
    }
    await this.store.changes.put(changeId, change)
    await this.applyWrites(writes)
    await this.store.changes.update(changeId, (c) => ({ ...c, applied: true }))
    this.rebuildIndexes()
    if (mergedInto !== undefined) await this.store.changes.update(mergedInto.id, (c) => ({ ...c, supersededBy: changeId }))
    const echo = typeof plan.echo === 'function' ? plan.echo() : plan.echo
    const receipt: CommandReceipt = { ok: true, changeId, note: plan.said.text, parts: plan.said.parts, ...(echo === undefined ? {} : { echo }) }
    this.pushChange(sheet.id, { id: changeId, note: plan.said.text, undoable, parts: plan.said.parts }, FLOW.has(plan.kind) ? [] : undefined)
    if (plan.toast) this.emit({ kind: 'toast', sheetId: sheet.id, changeId, text: plan.toast === true ? plan.said.text : plan.toast, undoable, parts: plan.said.parts })
    if (plan.after !== undefined) {
      try {
        await plan.after()
      } catch (error) {
        // 事已记下、收不回；但没通知到人，要出声。
        this.log.warn(`kernel: after-commit step of ${changeId} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
        const message = error instanceof KernelError ? error.message : '有一句话没送到'
        this.emit({ kind: 'error', sheetId: sheet.id, error: { code: 'unknown', message: `${plan.said.text}，但${message}`, whatYouCanDo: '再试一次；还在的话，看看过程记录' } })
      }
    }
    return receipt
  }

  /** 改动落盘之后告诉界面：整份图纸、总目录、状态栏。 */
  private pushChange(sheetId: string, change?: { id: string; note: string; undoable: boolean; parts: Parts }, changes?: { id: string; note: string; undoable: boolean; parts: Parts }[]): void {
    const sheet = this.store.sheets.get(sheetId)
    const view = projectSheet(this.ctx, sheetId)
    if (sheet === undefined || view === undefined) return
    this.emit({ kind: 'sheet.changed', sheetId, view, changes: changes ?? (change === undefined ? [] : [change]) })
    this.emit({ kind: 'sheet.list', sheets: this.ctx.allSheets().map((s) => projectSummary(this.ctx, s)) })
    this.emit({ kind: 'sheet.status', sheetId, status: view.sheet.status, statusLine: view.statusLine })
    // “刚下”的窗口到期了得有人推一下界面：宿主不报队长动过的话，不会有别的事件来推，
    // 界面会一直停在“正在工作、按钮暗着”——保底等于没有（Codex 在 #25 指出的）。
    this.armGraceExpiry(sheetId)
  }

  /**
   * 给“刚下”的保底上一个闹钟：到点（开跑后 RUN_START_GRACE_MS）主动推一次图纸视图，界面上的
   * “在读你的要求”摘掉、按钮亮回来。宿主不报队长动过的话，不会有别的事件来推——没有这个闹钟，
   * 保底只在有人来读的时候才算数，界面会一直停在“正在工作、按钮暗着”。
   *
   * 到点是一个绝对时刻（开跑时刻 + 时限）。每次推送都照此刻的时钟重排一遍：推送不会把它往后推，
   * 时钟跳了（睡一觉醒来）下一次推送就拨回正的。一张图纸同时只有一个闹钟；内核关掉时全清。
   * 重启后的第一个闹钟在 start() 里上（那时还没有订阅者，也没有事件来推）。
   */
  private readonly graceTimers = new Map<string, () => void>()

  private armGraceExpiry(sheetId: string): void {
    const run = this.store.sheets.get(sheetId)?.run
    const old = this.graceTimers.get(sheetId)
    if (old !== undefined) old()
    this.graceTimers.delete(sheetId)
    if (run === undefined) return
    const pending = Date.parse(run.startedAt) + RUN_START_GRACE_MS - Date.parse(this.clock.now())
    // 没到时限才上闹钟；时刻读不出来（NaN）也当作不用上。
    // 最少隔一秒：闹钟比时钟先响（时钟冻住、往回跳）时，重排不至于变成空转。
    if (!(pending > 0)) return
    const schedule = this.clock.after ?? afterReal
    this.graceTimers.set(sheetId, schedule(Math.max(pending, 1000), () => {
      this.graceTimers.delete(sheetId)
      // 响的时候图纸上已经是别的一轮（或者没有了）：这个闹钟作废，那一轮自己的闹钟另算。
      if (this.store.sheets.get(sheetId)?.run?.id !== run.id) return
      this.log.info(`kernel: the grace window of the run on "${sheetId}" closed; refreshing the view`)
      this.pushChange(sheetId, undefined, [])
    }))
  }

  private mergeKeyOf(change: ChangeRecord): string | undefined {
    if (change.kind !== 'layout.node-moved') return undefined
    const first = change.after.find((w) => w.table === 'nodes')
    return first === undefined ? undefined : `move:${first.key}`
  }

  // ================================================================
  // 每条命令办成什么样（contracts.md 第 3 节）。没做的如实回“还没做好”。
  // ================================================================
  private async planOf(envelope: CommandEnvelope, sheet: SheetRecord): Promise<Plan | ((changeId: string) => Plan) | undefined> {
    const by: ChangeActor = { kind: 'user' }
    const sheetId = sheet.id
    switch (envelope.type) {
      // ---------- 图纸 ----------
      case 'sheet.open':
        return () => ({ kind: 'sheet.opened', by, said: say('你', '打开了图纸', named(sheet.name), `打开了${named(sheet.name)}`), writes: [{ table: 'sheets', key: sheetId, value: { ...sheet, openedAt: this.clock.now() } }] })
      case 'sheet.rename': {
        const name = envelope.payload.name.trim()
        if (name === '') throw new KernelError('unknown', '图纸要有个名字', '写一个名字')
        return () => ({ kind: 'sheet.renamed', by, said: say('你', '给图纸改了名', named(name), `图纸改名为${named(name)}`), writes: [{ table: 'sheets', key: sheetId, value: { ...sheet, name } }] })
      }
      case 'sheet.reorder':
        return () => ({ kind: 'sheet.reordered', by, said: say('你', '调整了图册的顺序', '', '调整了图册的顺序'), writes: [{ table: 'sheets', key: sheetId, value: { ...sheet, order: envelope.payload.toIndex } }] })

      // ---------- 队员 ----------
      case 'node.talk': {
        if ((envelope.payload.attachments?.length ?? 0) > 0) throw notDone()
        const node = this.requireNode(sheetId, envelope.payload.nodeId)
        if (node.departedAt !== undefined) throw new KernelError('node-busy', `${named(node.name)}已经不在了`, '换一位说')
        // 队伍出生被拒的，说“稍等”是在骗人：等多久都不会出生。回记在图纸上的那两句。
        const refused = this.birthRefusalOf(sheet)
        if (refused !== undefined) throw new KernelError('needs-you', refused.message, refused.whatYouCanDo)
        // 口子说这位此刻够不着（接上来的 Bot 找不到它现在的对话）：同理，不说“还没出生，稍等”，回口子那两句（A3）。
        this.requireReachable(node)
        if (node.sessionId === undefined) throw new KernelError('assembling', `${named(node.name)}还没上岗`, '稍等')
        const text = envelope.payload.text
        let messageId: string | undefined
        return {
          kind: 'flow.user-said',
          by,
          said: say('你', '跟队员说了一句话', named(node.name), `跟${named(node.name)}说了一句话`),
          writes: [],
          // 话先送到，才算说过；送不到就不记。
          beforeCommit: async () => {
            messageId = (await this.agents.send(refOf(node), `${markerText({ kind: 'talk' })} ${text}`, { kind: 'talk' })).messageId
          },
          echo: () => ({ id: messageId ?? newId('m'), by: 'user', text, at: this.clock.now() }),
          after: async () => {
            this.activity.set(node.id, '正在想你刚才说的话')
            await this.pushConversation(node)
          },
        }
      }
      case 'node.setRequirements': {
        const node = this.requireNode(sheetId, envelope.payload.nodeId)
        const { texts, mode } = envelope.payload
        return (changeId) => {
          const at = this.clock.now()
          const added: NodeRecord['requirements'] = texts.map((text) => ({ text, at, by: 'user' as const, changeId, fresh: true }))
          const requirements = mode === 'append' ? [...node.requirements, ...added] : mode === 'replace' ? added : node.requirements.filter((r) => !texts.includes(r.text))
          return {
            kind: 'node.requirements-changed', by,
            said: say('你', '改了队员的要求', named(node.name), `已改：${named(node.name)}的要求`),
            writes: [{ table: 'nodes', key: node.id, value: { ...node, requirements } }],
            toast: `已改：${named(node.name)}的要求`,
            after: async () => {
              if (node.sessionId !== undefined && mode !== 'remove') {
                for (const text of texts) await this.agents.send(refOf(node), `${markerText({ kind: 'talk' })} 请记住这条要求，以后照它做：${text}`, { kind: 'talk' })
              }
              await this.pushConversation({ ...node, requirements })
            },
          }
        }
      }
      case 'node.rename': {
        const node = this.requireNode(sheetId, envelope.payload.nodeId)
        const name = envelope.payload.name.trim()
        if (name === '' || name === node.name) throw new KernelError('unknown', '这个名字不行', '换一个')
        return () => ({ kind: 'node.renamed', by, said: say('你', '给队员改了名', named(name), `给${named(node.name)}改名为${named(name)}`), writes: [{ table: 'nodes', key: node.id, value: { ...node, name } }] })
      }
      case 'node.move': {
        const node = this.requireNode(sheetId, envelope.payload.nodeId)
        const layout = { ...node.layout, x: envelope.payload.x, y: envelope.payload.y }
        return () => ({ kind: 'layout.node-moved', by, said: say('你', '挪了队员', named(node.name), `挪了${named(node.name)}`), writes: [{ table: 'nodes', key: node.id, value: { ...node, layout } }], mergeKey: `move:${node.id}` })
      }
      case 'node.add': {
        if (this.agents.spawn === undefined) throw notDone()
        const captain = this.ctx.nodesOf(sheetId).find((n) => n.kind === 'captain')
        // 队长此刻够不着（接上来的 Bot 找不到它现在的对话）：新队员得由队长派出来，说“还没出生”是骗人，回口子那两句（A3）。
        if (captain !== undefined) this.requireReachable(captain)
        if (captain === undefined || captain.sessionId === undefined) throw new KernelError('assembling', '队长还没上岗，加不了人', '稍等')
        if (sheet.assembling) throw new KernelError('assembling', '正在组队，还没好', '稍等')
        const { name, duty, at } = envelope.payload
        const role = envelope.payload.fromRole === undefined ? undefined : allOf(this.store.roles).find((r) => r.id === envelope.payload.fromRole)
        const id = newId('n')
        const node: NodeRecord = {
          id, sheetId, kind: 'worker', ...(role === undefined ? {} : { roleId: role.id }),
          name, duty, charter: role?.charter ?? `你是${named(name)}。${duty}`, bounds: role?.bounds ?? '', requirements: [],
          tools: role?.tools ?? ['fs.read', 'fs.write', 'skill.use'], modelRequest: role?.modelRequest,
          cognition: [], assembling: false, accent: this.nextAccent(sheetId), layout: { x: at.x, y: at.y },
        }
        const edgeId = newId('e')
        const captainDomain = this.ctx.domainsOf(sheetId).find((d) => d.ownerId === captain.id)
        const inherited = this.ctx.domainsOf(sheetId).filter((d) => d.origin.kind === 'inherited')
        return (changeId) => {
          const stamp = { since: this.clock.now(), changeId }
          const writes: Write[] = [
            { table: 'nodes', key: id, value: node },
            { table: 'edges', key: edgeId, value: { id: edgeId, sheetId, from: captain.id, to: id, state: 'connected', contract: { what: '任务单', terms: ['写明找谁、做什么、交回什么'], version: 1, changedBy: 'user', changeId }, hoarded: [], annotations: [] } satisfies EdgeRecord },
          ]
          if (captainDomain !== undefined) writes.push({ table: 'domains', key: captainDomain.id, value: { ...captainDomain, members: [...captainDomain.members, { nodeId: id, ...stamp }] } })
          for (const domain of inherited) writes.push({ table: 'domains', key: domain.id, value: { ...domain, members: [...domain.members, { nodeId: id, ...stamp }] } })
          return {
            kind: 'node.born', by, said: say('你', '加了一位队员', named(name), `已加进队伍：${name}`), writes, toast: true,
            after: async () => {
              const born = await this.agents.spawn!(refOf(node), refOf(captain), node.charter)
              await this.attachSession(id, born.sessionId)
              this.emit({ kind: 'sheet.changed', sheetId, view: this.requireView(sheetId), changes: [], say: `${name}：你好，我负责${duty}` })
            },
          }
        }
      }

      // ---------- 连线 ----------
      case 'edge.connect': {
        const { from, to, what } = envelope.payload
        if (from === to) throw new KernelError('not-connected', '这样连不上：不能连到自己', '换一位接')
        this.requireNode(sheetId, from)
        this.requireNode(sheetId, to)
        if (this.ctx.edgesOf(sheetId).some((e) => e.from === from && e.to === to)) throw new KernelError('conflict', '这两位之间已经有一根线了', '不用再连')
        if (this.reaches(sheetId, to, from)) throw new KernelError('not-connected', '这样连不上：会绕成一个圈', '换个接的人')
        return (changeId) => {
          const edge: EdgeRecord = { id: newId('e'), sheetId, from, to, state: 'connected', contract: { what, terms: [], version: 1, changedBy: 'user', changeId }, hoarded: [], annotations: [] }
          const short = this.edgeShort(edge)
          return { kind: 'edge.connected', by, said: say('你', '连了一根线', short, `连上了：${short}，交的是${what}`), writes: [{ table: 'edges', key: edge.id, value: edge }], toast: true }
        }
      }
      case 'edge.disconnect': {
        const edge = this.requireEdge(sheetId, envelope.payload.edgeId)
        if (edge.state !== 'connected') throw new KernelError('conflict', '这根线没有接着，不用断', '')
        return () => ({ kind: 'edge.disconnected', by, said: say('你', '把一根线先断开了', this.edgeShort(edge), `先断开了：${this.edgeShort(edge)}`), writes: [{ table: 'edges', key: edge.id, value: { ...edge, state: 'disconnected' } }], toast: true })
      }
      case 'edge.reconnect': {
        const edge = this.requireEdge(sheetId, envelope.payload.edgeId)
        if (edge.state !== 'disconnected') throw new KernelError('conflict', '这根线没有断开', '不用接')
        // 攒着的活先交到下游手里，交几件算几件；交不到的照旧攒着，一样不丢。都在记账之前做。
        const { delivered, failed } = await this.deliverHoarded(edge)
        const short = this.edgeShort(edge)
        const note = delivered.length > 0 ? `已接回：${short} · 攒着的 ${delivered.length} 件活交过去了` : `已接回：${short}`
        if (failed.length > 0) this.emit({ kind: 'error', sheetId, error: { code: 'unknown', message: `有 ${failed.length} 件活没交到，还攒在线上`, whatYouCanDo: '稍后再接一次' } })
        return () => ({
          kind: 'edge.reconnected', by, said: say('你', '把一根线接回来了', short, note),
          writes: [{ table: 'edges', key: edge.id, value: { ...edge, state: 'connected', hoarded: edge.hoarded.filter((t) => !delivered.includes(t)) } }],
          toast: note,
        })
      }
      case 'edge.remove': {
        const edge = this.requireEdge(sheetId, envelope.payload.edgeId)
        return () => ({ kind: 'edge.removed', by, said: say('你', '拆掉了一根线', this.edgeShort(edge), `拆掉了这根线：${this.edgeShort(edge)}`), writes: [{ table: 'edges', key: edge.id }], toast: true })
      }
      case 'edge.setContract': {
        const edge = this.requireEdge(sheetId, envelope.payload.edgeId)
        return (changeId) => {
          const contract: ContractVersion = { what: envelope.payload.what, terms: envelope.payload.terms, version: edge.contract.version + 1, changedBy: 'user', changeId }
          return {
            kind: 'edge.contract-changed', by, said: say('你', '改了线上的约定', this.edgeShort(edge), `改了这根线上的约定：${this.edgeShort(edge)}现在交的是${contract.what}`),
            writes: [{ table: 'edges', key: edge.id, value: { ...edge, contract } }],
            after: () => this.notifyEnds(edge, `${markerText({ kind: 'notice' })} 约定改了。以后这根线上交的是：${contract.what}${contract.terms.length > 0 ? `。交的时候约定：${contract.terms.join('；')}` : ''}`),
          }
        }
      }

      // ---------- 圈 ----------
      case 'domain.rename': {
        const domain = this.requireDomain(sheetId, envelope.payload.domainId)
        if (domain.locked) throw new KernelError('locked', '这是母体定的，名字改不了', '想改，跟万神殿说')
        return () => ({ kind: 'domain.renamed', by, said: say('你', '给圈改了名', named(envelope.payload.name), `圈改名为${named(envelope.payload.name)}`), writes: [{ table: 'domains', key: domain.id, value: { ...domain, name: envelope.payload.name } }] })
      }
      case 'domain.setShape': {
        const domain = this.requireDomain(sheetId, envelope.payload.domainId)
        if (domain.locked) throw new KernelError('locked', '这是母体定的，改不了', '想改，跟万神殿说')
        const shape = envelope.payload.shape
        // 一个人只在一个框里（ADR-003）：已有框的人再进一个框，不报错，自动变成环绕圈，还要说一声。
        const boxed = shape === 'frame' ? domain.members.filter((m) => this.ctx.domainsOf(sheetId).some((d) => d.id !== domain.id && d.shape === 'frame' && d.members.some((x) => x.nodeId === m.nodeId))) : []
        const finalShape = boxed.length > 0 ? 'loop' : shape
        const note = boxed.length > 0
          ? `${named(this.store.nodes.get(boxed[0].nodeId)?.name ?? '一位队员')}已经在别的框里了，所以这个圈画成了环绕圈`
          : `这个圈${finalShape === 'frame' ? '整理成了方框' : '画成了环绕圈'}`
        return () => ({ kind: 'domain.shape-changed', by, said: say('你', '改了圈的画法', named(domain.name), note), writes: [{ table: 'domains', key: domain.id, value: { ...domain, shape: finalShape } }], toast: boxed.length > 0 ? note : false })
      }
      case 'domain.setSetting': {
        const domain = this.requireDomain(sheetId, envelope.payload.domainId)
        const mother = domain.origin.kind === 'own' ? undefined : this.ctx.motherDomain(domain.origin.from)
        const spec = mother?.adjustable.find((s) => s.key === envelope.payload.key)
        if (spec === undefined) throw new KernelError('locked', '这一项不是能调的', '想改，跟万神殿说')
        const value = envelope.payload.value
        const inRange = spec.kind === 'number'
          ? typeof value === 'number' && (spec.min === undefined || value >= spec.min) && (spec.max === undefined || value <= spec.max)
          : spec.choices?.some((c) => c.value === value) === true
        if (!inRange) throw new KernelError('locked', '这是母体定的范围，调不了', `能调的范围：${spec.kind === 'number' ? `${spec.min ?? 0} 到 ${spec.max ?? '不限'} ${spec.unit ?? ''}` : (spec.choices ?? []).map((c) => c.label).join('、')}`)
        const nodeId = envelope.payload.nodeId
        if (spec.scope === 'node' && nodeId === undefined) throw new KernelError('unknown', '要说是调给哪位队员的', '选一位队员')
        const settings = spec.scope === 'sheet'
          ? { ...domain.settings, sheet: { ...domain.settings.sheet, [spec.key]: value } }
          : { ...domain.settings, node: { ...domain.settings.node, [nodeId as string]: { ...(domain.settings.node[nodeId as string] ?? {}), [spec.key]: value } } }
        const label = spec.kind === 'number' ? `${value} ${spec.unit ?? ''}`.trim() : (spec.choices ?? []).find((c) => c.value === value)?.label ?? String(value)
        const who = nodeId === undefined ? '' : named(this.store.nodes.get(nodeId)?.name ?? '队员')
        return () => ({ kind: 'domain.settings-changed', by, said: say('你', '调了一项', `${named(domain.name)}的${spec.label}`, `调了${named(domain.name)}：${spec.label}${who}改为${label}`), writes: [{ table: 'domains', key: domain.id, value: { ...domain, settings } }] })
      }

      case 'domain.talk': {
        // 跟圈说 = 跟接话人说：有圈主找圈主，没有圈主找母体队长（§12.4）。目标在命令开始时固定。
        const domain = this.requireDomain(sheetId, envelope.payload.domainId)
        const node = this.resolveTarget(sheetId, { kind: 'domain', id: domain.id })
        if (node.departedAt !== undefined) throw new KernelError('node-busy', `${named(node.name)}已经不在了`, '换一位说')
        // 出生被拒的队伍，名牌上写的就是那两句；点名牌却回“稍等”是自相矛盾。和 node.talk 同一个判断。
        const refused = this.birthRefusalOf(sheet)
        if (refused !== undefined) throw new KernelError('needs-you', refused.message, refused.whatYouCanDo)
        // 口子说接话的这位此刻够不着（A3）：和 node.talk 同一个判断。
        this.requireReachable(node)
        if (node.sessionId === undefined) throw new KernelError('assembling', `${named(node.name)}还没上岗`, '稍等')
        const text = envelope.payload.text
        let messageId: string | undefined
        return {
          kind: 'flow.user-said',
          by,
          said: say('你', '跟圈说了一句话', named(domain.name), `跟${named(domain.name)}说了一句话`),
          writes: [],
          // 话先送到，才算说过；送不到就不记。
          beforeCommit: async () => {
            messageId = (await this.agents.send(refOf(node), `${markerText({ kind: 'talk' })} ${text}`, { kind: 'talk' })).messageId
          },
          echo: () => ({ id: messageId ?? newId('m'), by: 'user', text, at: this.clock.now() }),
          after: async () => {
            this.activity.set(node.id, '正在想你刚才说的话')
            await this.pushConversation(node)
          },
        }
      }

      // ---------- 批注 ----------
      case 'annotation.create': {
        const anchor = this.requireAnchor(sheetId, envelope.payload.anchor)
        const id = newId('a')
        const label = this.anchorNamed(anchor)
        return (changeId) => {
          const record: AnnotationRecord = { id, sheetId, kind: 'note', anchor, text: envelope.payload.text, author: 'user', createdAt: this.clock.now(), status: 'pending', replies: [], changes: [changeId] }
          const writes: Write[] = [{ table: 'annotations', key: id, value: record }]
          if (anchor.kind === 'edge' && anchor.id !== undefined) {
            const edge = this.store.edges.get(anchor.id) as EdgeRecord
            writes.push({ table: 'edges', key: edge.id, value: { ...edge, annotations: [...edge.annotations, id] } })
          }
          return {
            kind: 'annotation.created', by, said: say('你', '贴了一条批注', label, `已贴上批注：贴在${label}上`), writes, toast: '已贴上批注',
            after: () => this.notifyAnchor(sheet, anchor, `${markerText({ kind: 'annotation', id })} ${record.text}`, id),
          }
        }
      }
      case 'annotation.cancel': {
        const record = this.requireAnnotation(sheetId, envelope.payload.annotationId)
        if (record.status !== 'pending' && record.status !== 'fixing') throw new KernelError('conflict', '这条批注已经收尾了', '不用再管它')
        return () => ({ kind: 'annotation.cancelled', by, said: say('你', '算了一条批注', '', '算了一条批注'), writes: [{ table: 'annotations', key: record.id, value: { ...record, status: 'cancelled' } }], toast: true, after: () => this.notifyAnchor(sheet, record.anchor, `${markerText({ kind: 'annotation', id: record.id })} 算了，不用改了。`, record.id) })
      }
      case 'annotation.reply': {
        const record = this.requireAnnotation(sheetId, envelope.payload.annotationId)
        if (record.status === 'cancelled' || record.status === 'done') throw new KernelError('conflict', '这条批注已经收尾了', '不用再回')
        const text = envelope.payload.text
        return () => ({ kind: 'annotation.status', by, said: say('你', '回了一句批注', '', '回了一句批注'), writes: [{ table: 'annotations', key: record.id, value: { ...record, replies: [...record.replies, { by: 'user' as const, at: this.clock.now(), text }] } }], after: () => this.notifyAnchor(sheet, record.anchor, `${markerText({ kind: 'annotation', id: record.id })} 你又说了一句：${text}`, record.id) })
      }

      case 'negotiation.decide': {
        const negotiation = this.requireNegotiation(sheetId, envelope.payload.id)
        if (negotiation.status !== 'escalated') throw new KernelError('conflict', '这场商量还没轮到用户定', '等队长把它带来')
        const chosenText = envelope.payload.choice === 'a' || envelope.payload.choice === 'b'
          ? negotiation.rounds.flatMap((round) => round.turns).filter((turn) => turn.by === negotiation.parties[envelope.payload.choice === 'a' ? 0 : 1]).at(-1)?.text
          : envelope.payload.choice.text
        const answer = chosenText ?? negotiation.topic
        const edge = negotiation.about.kind === 'edge' ? this.store.edges.get(negotiation.about.id) : undefined
        return (changeId) => {
          const said = say('你', '定了这场商量', negotiation.topic, `你定了这场商量：${excerpt(answer)}`)
          const writes: Write[] = [{ table: 'negotiations', key: negotiation.id, value: { ...negotiation, status: 'decided', outcome: { kind: edge === undefined ? 'external-question' as const : 'contract-change' as const, changeId } } }]
          if (edge !== undefined) writes.push({ table: 'edges', key: edge.id, value: { ...edge, contract: { ...edge.contract, what: answer, version: edge.contract.version + 1, changedBy: 'negotiation', changeId } } })
          return {
            kind: 'negotiation.decided',
            by,
            said,
            writes,
            toast: said.text,
            after: async () => {
              await this.notifyParties(negotiation, `[商量 #${negotiation.id}] 你定了：${answer}。接着干。`)
              this.pushNegotiation(negotiation.id)
            },
          }
        }
      }
      case 'negotiation.grant': {
        const negotiation = this.requireNegotiation(sheetId, envelope.payload.id)
        if (negotiation.status !== 'escalated') throw new KernelError('conflict', '这场商量还不用加轮', '等它停住再定')
        const added = envelope.payload.rounds
        return () => ({
          kind: 'negotiation.budget-granted',
          by,
          said: say('你', '多给了商量次数', negotiation.topic, `你多给了${added}次商量`),
          writes: [{ table: 'negotiations', key: negotiation.id, value: { ...negotiation, budget: negotiation.budget + added, status: 'open', awaitingNodeId: negotiation.openedBy } }],
          toast: true,
          after: async () => {
            const current = this.store.negotiations.get(negotiation.id) as NegotiationRecord
            const opener = this.store.nodes.get(current.openedBy)
            if (opener?.sessionId !== undefined) {
              const other = this.store.nodes.get(current.parties.find((p) => p !== opener.id) ?? '')
              await this.agents.send(refOf(opener), `[商量 #${current.id} 第 ${current.rounds.length + 1} 轮 · 回复时请以「商量 ${current.id}」开头] 用户多给了${added}次商量。请继续。`, { kind: 'negotiation', id: current.id, round: current.rounds.length + 1 })
              if (other !== undefined && other.sessionId !== undefined) await this.agents.send(refOf(other), `[商量 #${current.id} 第 ${current.rounds.length + 1} 轮] 用户多给了${added}次商量。`, { kind: 'notice' })
            }
            this.pushNegotiation(negotiation.id)
          },
        })
      }
      case 'negotiation.talk': {
        const negotiation = this.requireNegotiation(sheetId, envelope.payload.id)
        if (negotiation.status !== 'open' && negotiation.status !== 'escalated') throw new KernelError('conflict', '这场商量已经收尾了', '')
        return () => ({
          kind: 'flow.user-said',
          by,
          said: say('你', '参与商量', negotiation.topic, `你插了一句：${excerpt(envelope.payload.text)}`),
          writes: [],
          after: () => this.notifyParties(negotiation, `[商量 #${negotiation.id}] 用户说：${envelope.payload.text}`),
        })
      }
      case 'negotiation.pause': {
        const negotiation = this.requireNegotiation(sheetId, envelope.payload.id)
        if (negotiation.status !== 'open' && negotiation.status !== 'escalated') throw new KernelError('conflict', '这场商量已经收尾了', '')
        return () => ({
          kind: 'negotiation.cancelled',
          by,
          said: say('你', '叫停了这场商量', negotiation.topic, `你叫停了这场商量`),
          writes: [{ table: 'negotiations', key: negotiation.id, value: { ...negotiation, status: 'cancelled', awaitingNodeId: undefined } }],
          toast: true,
          after: () => this.notifyParties(negotiation, `[商量 #${negotiation.id}] 用户叫停了这场商量。先不继续了。`),
        })
      }

      // ---------- 试一次：你按了“开始”（negotiation-runtime §2.1）----------
      // 内核不替队长派活：只把你的要求送到队长那里，它读了队伍的约定，自己决定谁先谁后。
      case 'run.start': {
        // 出生被拒排在“正在组队”前面：被拒的队伍 assembling 还是真，可“组好了才能开始”不是实话。
        const refused = this.birthRefusalOf(sheet)
        if (refused !== undefined) throw new KernelError('needs-you', refused.message, refused.whatYouCanDo)
        if (sheet.assembling) throw new KernelError('assembling', '队伍还在组，组好了才能开始', '稍等')
        if (sheet.paused) throw new KernelError('conflict', '这张图纸先停着，要先让它继续', '点“继续”')
        const captain = this.ctx.nodesOf(sheetId).find((n) => n.kind === 'captain' && n.departedAt === undefined)
        if (captain === undefined) throw new KernelError('assembling', '这支队伍还没有队长', '稍等')
        // 队长此刻够不着（接上来的 Bot 找不到它现在的对话）：开始的话送不到就一个字不记，也不说“还没出生，稍等”（A3）。
        this.requireReachable(captain)
        if (captain.sessionId === undefined) throw new KernelError('assembling', `${named(captain.name)}还没上岗`, '稍等')
        // 上一轮还没收尾：不开新的。一张图同时跑两轮，活和锁会串。
        // （边界由 Daedalus 定；要改成“接着上一轮再嘱咐一句”，只动这一处判断和下面 canRunOf。）
        if (this.runInProgress(sheet)) throw new KernelError('conflict', '上一轮还没做完', '等它做完；或者先停下这一轮')
        const input = typeof envelope.payload.input === 'string' ? envelope.payload.input.trim() : ''
        const runId = newId('run')
        const startedAt = this.clock.now()
        const prompt = this.runPrompt(sheet, input)
        let promptMessageId: string | undefined
        // 队长够得着，只是它身上的工具没挂全（接上来的 Bot 本人会这样；口子说 toolsIncomplete）：**不拦**（Hermes 12-04 定）——
        // 它照常能说话，开始的话送得到；可挂工具那一步出了事就是一套都没挂上，派活的工具它一个也没有，这一轮的活派不出去。
        // 以前这时点开始是安静地回到原样：改动记录里只有“开始了一轮”，队长读完什么也没派，没有一句话说为什么。
        // 所以不拦、但留话：提示一条说的是口子那一句（队长派不了活、怎么办——不是笼统的“没做成”），过程记录里记一笔
        // “要你看”（after 里，跑在图纸的队里）。队长挂全的时候这两样都没有：正常的开始照旧不弹提示。
        // 什么时候读队长的工具状态（隔离宿主实跑出来的，Theseus 验的）：队长要是还冷着，挂不上是下面 beforeCommit 叫醒它的
        // 那一刻才知道的——口子在叫醒那一步才挂工具、才记账。以前在这儿（叫醒之前）就读，第一次点读到的是“还没记下”，
        // 提示和那一笔记录要到第二次点才出。所以叫醒之前不读；话送到之后（beforeCommit 的末尾）读一次，提示和那一笔记录
        // 都用那一次读到的。不等队长读完：send 在话落到它手里时就回，它那一轮是之后的事；提示是 commit 里发的，
        // 读 toast 的时候 beforeCommit 早就跑完了。
        const toolsIncompleteOf = () => this.agents.status(refOf(captain)).toolsIncomplete
        let incomplete: ReturnType<typeof toolsIncompleteOf> = undefined
        return {
          kind: 'run.started',
          by,
          // 开始过的试运行只能“再做一次”，抹不掉：所以不在可撤销的白名单里（ADR-007）。
          said: say('你', '开始了一轮', named(sheet.name), input === '' ? `开始了一轮：${named(sheet.name)}` : `开始了一轮：${excerpt(input)}`),
          writes: [],
          // 真正要写的在话送到之后才定（带上那句“开始一轮”的消息编号），见 writesAfterCheck。
          writesAfterCheck: () => [{ table: 'sheets', key: sheetId, value: { ...sheet, run: { id: runId, startedAt, input, ...(promptMessageId ? { promptMessageId } : {}) } } }],
          echo: () => ({ id: promptMessageId ?? newId('m'), by: 'user', text: prompt, at: startedAt }),
          // 办成才发提示（commit 里、beforeCommit 跑完之后才读它）：读到的是叫醒之后那一次的。
          get toast(): string | undefined { return incomplete?.message },
          // 话先送到队长那里，才算开始；送不到就一个字不记——不然图上显示在跑、实际没人动。
          beforeCommit: async () => {
            promptMessageId = (await this.agents.send(refOf(captain), `${markerText({ kind: 'notice' })} ${prompt}`, { kind: 'notice' })).messageId
            // 队长刚被叫活的话，工具挂没挂上这时候才有数：送完话读一次。
            incomplete = toolsIncompleteOf()
          },
          after: async () => {
            this.activity.set(captain.id, '正在读你的要求，想怎么派活')
            if (incomplete !== undefined) {
              this.log.warn(`kernel: captain "${captain.name}" (${captain.id} on ${sheetId}) started a run with its tools incomplete; nothing can be handed out in this run: ${incomplete.message}`)
              await this.commitFlowInQueue(sheet, { kind: 'system' }, 'flow.problem', say(named(captain.name), '派不了活', named(sheet.name), `开始了一轮，可是${incomplete.message}`), [])
            }
            await this.pushConversation(captain)
          },
        }
      }

      // ---------- 任务与锁：用户在“在等锁”的活上能按的三下，外加重新排队（contracts §3.9）----------
      // 四条都是流改动，不可撤销（“叫停”不能靠“撤销”变成“没叫停过”），但都进过程记录。
      // after() 跑在图纸的队里（command → enqueue → commit → after），所以里面直接调 finishTask / wakeQueue，不再 enqueue。
      case 'task.stop': {
        const task = this.requireTask(sheetId, envelope.payload.taskId)
        if (task.delivery === 'done') throw new KernelError('conflict', '这件活已经收尾了', '不用再管它')
        const assignee = this.store.nodes.get(task.assignee)
        return () => ({
          kind: 'task.done',
          by,
          said: say('你', '叫停了一件活', task.title, `已叫停：${excerpt(task.title)}`),
          writes: [{ table: 'tasks', key: task.id, value: { ...task, delivery: 'done', outcome: 'stopped', leases: [], waitingFor: undefined, updatedAt: this.clock.now() } }],
          after: async () => {
            this.activity.delete(task.assignee)
            // 已送出的才要告诉队员“不用做了”；在等锁的从没送过，不打扰。
            if ((task.delivery === 'delivered' || task.delivery === 'running') && assignee?.sessionId !== undefined) {
              await this.agents.send(refOf(assignee), `[任务单 #${task.id}] 这件不用做了：${task.title}。用户叫停了。`, { kind: 'notice' })
            }
            await this.notifyCaptain(sheet, `用户叫停了「${excerpt(task.title)}」${assignee !== undefined ? `（${named(assignee.name)}的活）` : ''}。`)
            await this.wakeQueue(sheet)
          },
        })
      }
      case 'task.reassign': {
        const task = this.requireTask(sheetId, envelope.payload.taskId)
        if (task.delivery === 'done') throw new KernelError('conflict', '这件活已经收尾了', '不用再换人')
        if (task.delivery === 'shelved') throw new KernelError('conflict', '这件活先放着，先让它重新排队再换人', '点“重新排队”')
        const to = this.store.nodes.get(envelope.payload.to)
        if (to === undefined || to.sheetId !== sheetId) throw new KernelError('unknown', '找不到这位队员了', '回到图纸再点一次')
        if (to.departedAt !== undefined) throw new KernelError('node-busy', `${named(to.name)}不在了`, '换个人')
        // 这位此刻够不着（接上来的 Bot 找不到它现在的对话）：活交到它手里也没人收，不说“还没出生，稍等”（A3）。
        this.requireReachable(to)
        if (to.sessionId === undefined) throw new KernelError('assembling', `${named(to.name)}还没上岗`, '稍等')
        const from = this.store.nodes.get(task.assignee)
        return () => ({
          kind: 'task.reassigned',
          by,
          said: say('你', '给一件活换了人', task.title, `「${excerpt(task.title)}」改交给${named(to.name)}了`),
          writes: [{ table: 'tasks', key: task.id, value: { ...task, assignee: to.id, delivery: 'waiting-lock', leases: [], waitingFor: undefined, promptMessageId: undefined, updatedAt: this.clock.now() } }],
          after: async () => {
            // 原队员若已经拿到手，告诉它这件交给别人了；它的锁在上面已经放掉。
            if ((task.delivery === 'delivered' || task.delivery === 'running') && from?.sessionId !== undefined && from.id !== to.id) {
              this.activity.delete(from.id)
              await this.agents.send(refOf(from), `[任务单 #${task.id}] 这件交给别人了，不用你做了：${task.title}。`, { kind: 'notice' })
            }
            await this.notifyCaptain(sheet, `用户把「${excerpt(task.title)}」改交给${named(to.name)}了。`)
            await this.wakeQueue(sheet)
          },
        })
      }
      case 'task.shelve': {
        const task = this.requireTask(sheetId, envelope.payload.taskId)
        // 只对在等锁的活有效；已送出的只能叫停。不悄悄改成别的动作。
        if (task.delivery !== 'waiting-lock') throw new KernelError('conflict', task.delivery === 'done' ? '这件活已经收尾了' : '这件活已经送到队员手里了，不能先放着，可以叫停', task.delivery === 'done' ? '' : '点“叫停”')
        const assignee = this.store.nodes.get(task.assignee)
        return () => ({
          kind: 'task.shelved',
          by,
          said: say('你', '让一件活先放着', task.title, `「${excerpt(task.title)}」先放着${assignee !== undefined ? `，${named(assignee.name)}去干别的了` : ''}`),
          writes: [{ table: 'tasks', key: task.id, value: { ...task, delivery: 'shelved', waitingFor: undefined, leases: [], updatedAt: this.clock.now() } }],
          after: async () => {
            await this.notifyCaptain(sheet, `用户让「${excerpt(task.title)}」先放着${assignee !== undefined ? `，${named(assignee.name)}可以去干别的` : ''}。要它回来就用 task.resume。`)
            await this.wakeQueue(sheet)
          },
        })
      }
      case 'task.resume': {
        const task = this.requireTask(sheetId, envelope.payload.taskId)
        if (task.delivery !== 'shelved') throw new KernelError('conflict', task.delivery === 'done' ? '这件活已经收尾了' : '这件活没在放着，不用重新排队', task.delivery === 'done' ? '' : '')
        return () => ({
          kind: 'task.resumed',
          by,
          said: say('你', '让一件活重新排队', task.title, `「${excerpt(task.title)}」重新排队了`),
          writes: [{ table: 'tasks', key: task.id, value: { ...task, delivery: 'waiting-lock', leases: [], updatedAt: this.clock.now() } }],
          after: async () => { await this.wakeQueue(sheet) },
        })
      }

      // ---------- 撤销与重做 ----------
      case 'undo': return this.planUndo(sheet, envelope.payload.changeId)
      case 'redo': return this.planRedo(sheet)

      default:
        // 其余的（试一次、商量、请走、回流、恢复到这一刻……）第一版还没做：如实回，不装成功。
        return undefined
    }
  }

  /** 钉的地方必须真的在（contracts §3.5）。界面给的标签不算数，内核自己认。 */
  private requireAnchor(sheetId: string, anchor: { kind: string; id?: string; label?: string }): AnchorRecord {
    if (anchor.kind === 'captain') {
      if (!this.ctx.nodesOf(sheetId).some((n) => n.kind === 'captain')) throw new KernelError('assembling', '这张图纸还没有队长', '稍等')
      return { kind: 'captain' }
    }
    if (anchor.id === undefined) throw new KernelError('unknown', '不知道批注要贴在哪', '回到图纸再贴一次')
    if (anchor.kind === 'node') { this.requireNode(sheetId, anchor.id); return { kind: 'node', id: anchor.id } }
    if (anchor.kind === 'edge') { this.requireEdge(sheetId, anchor.id); return { kind: 'edge', id: anchor.id } }
    if (anchor.kind === 'domain') { this.requireDomain(sheetId, anchor.id); return { kind: 'domain', id: anchor.id } }
    throw new KernelError('unknown', '不知道批注要贴在哪', '回到图纸再贴一次')
  }

  private anchorNamed(anchor: AnchorRecord): string {
    const label = anchorLabel(this.ctx, anchor)
    return label.startsWith('「') ? label : named(label)
  }

  /** 顺着箭头走下去，看 from 能不能走到 target（连成圈就不让连）。 */
  private reaches(sheetId: string, from: string, target: string): boolean {
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length > 0) {
      const current = stack.pop() as string
      if (current === target) return true
      if (seen.has(current)) continue
      seen.add(current)
      for (const edge of this.ctx.edgesOf(sheetId)) if (edge.from === current) stack.push(edge.to)
    }
    return false
  }

  private edgeShort(edge: Pick<EdgeRecord, 'from' | 'to'>): string {
    return `${named(this.store.nodes.get(edge.from)?.name ?? '一位队员')}→${named(this.store.nodes.get(edge.to)?.name ?? '一位队员')}`
  }

  private handoverText(edge: EdgeRecord, thing: Thing): string {
    const from = this.store.nodes.get(edge.from)
    const terms = edge.contract.terms.length > 0 ? `。约定：${edge.contract.terms.join('；')}` : ''
    return `${named(from?.name ?? '上游')}交来：${thing.what}${thing.detail === undefined ? '' : `（${thing.detail}）`}${terms}`
  }

  /** 钉在哪，谁收到（negotiation-runtime §4.4）。只发活着、没被请走的。 */
  private anchorRecipients(sheet: SheetRecord, anchor: AnchorRecord): NodeRecord[] {
    const live = (id: string): NodeRecord | undefined => {
      const node = this.store.nodes.get(id)
      return node !== undefined && node.sheetId === sheet.id && node.departedAt === undefined ? node : undefined
    }
    if (anchor.kind === 'captain') return this.ctx.nodesOf(sheet.id).filter((n) => n.kind === 'captain' && n.departedAt === undefined)
    if (anchor.kind === 'node') { const n = live(anchor.id ?? ''); return n === undefined ? [] : [n] }
    if (anchor.kind === 'edge') {
      const edge = anchor.id === undefined ? undefined : this.store.edges.get(anchor.id)
      if (edge === undefined) return []
      return [live(edge.from), live(edge.to)].filter((n): n is NodeRecord => n !== undefined)
    }
    const domain = anchor.id === undefined ? undefined : this.store.domains.get(anchor.id)
    if (domain === undefined) return []
    const members = domain.members.map((m) => live(m.nodeId)).filter((n): n is NodeRecord => n !== undefined)
    const owner = domain.ownerId === undefined ? undefined : live(domain.ownerId)
    return owner === undefined || members.some((m) => m.id === owner.id) ? members : [owner, ...members]
  }

  private async notifyAnchor(sheet: SheetRecord, anchor: AnchorRecord, text: string, annotationId: string): Promise<void> {
    for (const node of this.anchorRecipients(sheet, anchor)) {
      if (node.sessionId === undefined) continue
      await this.agents.send(refOf(node), text, { kind: 'annotation', id: annotationId })
    }
  }

  private async notifyEnds(edge: EdgeRecord, text: string): Promise<void> {
    for (const id of [edge.from, edge.to]) {
      const node = this.store.nodes.get(id)
      if (node === undefined || node.sessionId === undefined || node.departedAt !== undefined) continue
      await this.agents.send(refOf(node), text, { kind: 'notice' })
    }
  }

  /** 把线上攒着的活交到下游手里。交到的回出来，没交到的也回出来（它们还攒在线上）。 */
  private async deliverHoarded(edge: EdgeRecord): Promise<{ delivered: Thing[]; failed: Thing[] }> {
    const delivered: Thing[] = []
    const failed: Thing[] = []
    const to = this.store.nodes.get(edge.to)
    if (to === undefined || to.sessionId === undefined || edge.hoarded.length === 0) return { delivered, failed: edge.hoarded }
    for (const thing of edge.hoarded) {
      try {
        await this.agents.send(refOf(to), `${markerText({ kind: 'handover' })} ${this.handoverText(edge, thing)}`, { kind: 'handover' })
        delivered.push(thing)
      } catch (error) {
        failed.push(thing)
        this.log.warn(`kernel: could not deliver hoarded thing ${thing.key} on ${edge.id}: ${String(error)}`)
      }
    }
    return { delivered, failed }
  }

  /**
   * 撤销、重做要写回图纸记录的那一条：只带命令自己在图纸记录上改的那几位，值取 side 那一边
   * （撤销取“改之前”，重做取“改之后”）。没改图纸记录的改动回 undefined。
   *
   * 每笔改动落盘都带一整条图纸记录：有命令自己改的（改名 → name），也有不是它改的——记账的两位，
   * 和正在跑的那一轮这类运行时状态。整条写回去会把这些也倒回改之前的样子，所以以前干脆整张滤掉；
   * 可这样一来改名那一位也跟着没了：回执说“撤销了”、过程记录也记了，图纸上的名字没变，
   * 撤销的机会还被用掉（PR #25 上 Theseus 在内存和真宿主两头钉死的）。现在只放行命令自己改的那几位。
   * 值得是一条完整的图纸记录（在此刻的记录上改那几位）：commit 拿它直接盖上去，半条会把别的抹掉。
   */
  private sheetWriteOf(change: ChangeRecord, side: 'before' | 'after', sheet: SheetRecord): Write | undefined {
    const record = (w: Write | undefined): SheetRecord | undefined => (w === undefined || w.value === undefined ? undefined : w.value as SheetRecord)
    const before = record(change.before.find((w) => w.table === 'sheets'))
    const after = record(change.after.find((w) => w.table === 'sheets'))
    if (before === undefined || after === undefined) return undefined
    const changed = (Object.keys(after) as Array<keyof SheetRecord>).filter((key) => !SHEET_BOOKKEEPING.has(key) && JSON.stringify(after[key]) !== JSON.stringify(before[key]))
    if (changed.length === 0) return undefined
    const source = side === 'before' ? before : after
    return { table: 'sheets', key: sheet.id, value: { ...sheet, ...Object.fromEntries(changed.map((key) => [key, source[key]])) } satisfies SheetRecord }
  }

  /**
   * 撤销、重做要写的东西：别的表照 side 那一边写回去；图纸记录只带命令自己改的那几位（见 sheetWriteOf）。
   * 一条都没有就如实拒绝（nothingLeft）：不许回“撤销了”“恢复了”——那是报成功；
   * 也不许把那一笔标成“撤过了”——那会把撤销的机会用掉。抛在记任何东西之前，什么都没动。
   */
  private restorableWritesOf(change: ChangeRecord, side: 'before' | 'after', sheet: SheetRecord, nothingLeft: string): Write[] {
    const sheetWrite = this.sheetWriteOf(change, side, sheet)
    const writes: Write[] = [
      ...(sheetWrite === undefined ? [] : [sheetWrite]),
      ...change[side].filter((w) => w.table !== 'sheets').map((w) => ({ table: w.table, key: w.key, ...(w.value === undefined ? {} : { value: w.value }) })),
    ]
    if (writes.length === 0) throw new KernelError('unknown', nothingLeft, '')
    return writes
  }

  /** 撤销 = 再追加一条反着的：把每条记录写回改之前的样子。历史一笔不删。 */
  private planUndo(sheet: SheetRecord, changeId?: string): ((id: string) => Plan) | undefined {
    let target: ChangeRecord | undefined
    if (changeId === undefined) {
      // 不带编号：撤最近一条还没被撤的。最近那条如果本身是一次撤销，那“撤它”就是重做。
      const latest = allOf(this.store.changes)
        .filter((c) => c.sheetId === sheet.id && c.supersededBy === undefined && isUndoableKind(c.kind) && c.applied !== false)
        .sort((a, b) => b.seq - a.seq)[0]
      if (latest === undefined) throw new KernelError('unknown', '前面没有可以撤销的了', '')
      if (latest.undoOf !== undefined) return this.planRedo(sheet)
      target = latest
    } else {
      target = this.store.changes.get(changeId)
      if (target === undefined || target.sheetId !== sheet.id) throw new KernelError('unknown', '找不到这一处改动了', '刷新一下再试')
      if (!isUndoableKind(target.kind)) throw new KernelError('unknown', '这一步撤不了，只能再做一次', '')
      // 它之后又有别的大改：撤了会把后来的也带坏，不让撤（contracts §3.8）。
      const later = allOf(this.store.changes).some((c) => c.sheetId === sheet.id && c.seq > target!.seq && isMajor(c.kind) && c.supersededBy === undefined)
      if (later) throw new KernelError('conflict', '后来又改过了，撤不了这一条', '撤销最近的那一条，或者恢复到这一刻')
      if (target.supersededBy !== undefined || target.undoOf !== undefined) throw new KernelError('conflict', '这一处已经撤过了', '')
    }
    const finalTarget = target
    if (finalTarget.kind === 'annotation.created') {
      const key = finalTarget.after.find((w) => w.table === 'annotations')?.key
      const annotation = key === undefined ? undefined : this.store.annotations.get(key)
      if (annotation !== undefined && (annotation.status !== 'pending' || annotation.replies.length > 0)) {
        throw new KernelError('conflict', `${named(this.store.nodes.get(annotation.anchor.id ?? '')?.name ?? '队员')}已经在改了，撤不了这一条`, '要收就选“算了”')
      }
    }
    const writes = this.restorableWritesOf(finalTarget, 'before', sheet, '这一步没改东西，没什么可撤的')
    const said = say('你', '撤销了一步', '', `撤销了：${finalTarget.note}`)
    return (id) => ({
      kind: finalTarget.kind, by: { kind: 'user' }, said, writes, toast: said.text, undoOf: finalTarget.id,
      after: async () => { await this.store.changes.update(finalTarget.id, (c) => ({ ...c, supersededBy: id })) },
    })
  }

  /** 重做 = 把被撤的那一笔再写回去。 */
  private planRedo(sheet: SheetRecord): ((id: string) => Plan) | undefined {
    const lastUndo = allOf(this.store.changes).filter((c) => c.sheetId === sheet.id && c.undoOf !== undefined && c.supersededBy === undefined).sort((a, b) => b.seq - a.seq)[0]
    if (lastUndo === undefined) throw new KernelError('unknown', '没有刚撤销的那一步', '')
    const original = this.store.changes.get(lastUndo.undoOf as string)
    if (original === undefined) throw new KernelError('unknown', '找不到被撤销的那一处了', '刷新一下再试')
    const writes = this.restorableWritesOf(original, 'after', sheet, '这一步没留下可恢复的东西')
    const said = say('你', '重做了一步', '', `恢复了：${original.note}`)
    return (id) => ({
      kind: original.kind, by: { kind: 'user' }, said, writes, toast: said.text, undoOf: lastUndo.id,
      after: async () => { await this.store.changes.update(lastUndo.id, (c) => ({ ...c, supersededBy: id })) },
    })
  }

  // ================================================================
  // 队员那边的动静
  // ================================================================
  private onAgentStatus(sessionId: string, status: AgentStatus): void {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return
    if (!status.running) this.activity.delete(node.id)
    // 宿主报这位队员在干活：它身上那件没解决的事到此为止（W284 的 C），已投递的活转 running（W87）。
    // 只在“动起来了”的时候清：出错之后宿主紧接着报的就是“闲着”，那时清，页头下的说明当场就没了。
    if (status.running) {
      this.standing.delete(node.id)
      this.markRunning(node.sheetId, node.id)
    }
    // 队长干完一轮（running → idle）：记下时刻，督察的“静默”从这儿算（§3.9）。
    else {
      this.lastTurnEndAt.set(node.id, Date.parse(this.clock.now()))
      // 也记下“干完的时候图纸上跑的是哪一轮”（§2.1）。任何一次“不忙”的报告都算——宁可“刚下”的窗口早关一会儿
      // （按钮早点亮，用户顶多多点一次），也不要求“先见它忙过才算数”（宿主漏报一次“忙”，按钮就暗到保底时限）。
      this.turnEndedIn.set(node.id, this.store.sheets.get(node.sheetId)?.run?.id ?? '')
    }
    this.pushChange(node.sheetId)
    void this.pushConversation(node)
    // 顺手过一遍督察：几个数、一次比较，便宜。过线才记才报，不刷屏。
    const sheet = this.store.sheets.get(node.sheetId)
    if (sheet !== undefined) void this.superviseCaptain(sheet).catch((error: unknown) => {
      this.log.error(`kernel: could not supervise the captain of ${node.sheetId}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    })
  }

  private onAgentMessage(sessionId: string, message: ConversationMessage): void {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return
    if (message.seq !== undefined && message.seq > (this.lastSeq.get(node.id) ?? 0)) this.lastSeq.set(node.id, message.seq)
    // 用户说的由命令那一侧记；这里只记队员回话了，过程记录里看得到是谁在动。
    if (message.by !== 'node') return
    // 它说话了：身上那件没解决的事到此为止。
    this.standing.delete(node.id)
    const sheet = this.store.sheets.get(node.sheetId)
    if (sheet === undefined) return
    void this.onNegotiationReply(node, message).catch((error) => {
      this.log.error(`kernel: negotiation reply failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    })
    void this.commitFlow(sheet, { kind: 'node', id: node.id }, 'flow.node-said', say(named(node.name), '说了一句话', '', `${named(node.name)}回了一句话`), [])
    void this.pushConversation(node)
  }

  /**
   * 一位队员出错了。除了对话里的系统说明、过程记录、提示条（以前就有的），先在它身上立一个标记（W284 的 C）：
   * 图纸说“需要你”、底栏换那一句、页头下留一条不自己消失的说明，都从这个标记推。
   * `refusal` 有 = 宿主里没有可用的 AI：两句是定稿的整句，照原样给界面；这一路不另发提示条（“试一次”不因此暗掉，理由写在 canRunOf 那里）。
   * 按会话认人走 nodeOf（下面）：接上来的 Bot 换了一段对话，出错的那一段也认得出是它。
   */
  private onAgentError(sessionId: string, problem: string, refusal?: AgentRefusal): void {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return
    // 角标后面那一句不带名字（卡片上有）；对话里的系统说明、页头下的说明带名字，或者（没有可用的 AI）是定稿的整句。
    const text = refusal === undefined ? `${named(node.name)}遇到一个问题：${problem}` : refusal.message
    // 没有 AI 可用那一路：提示条不再另弹（回执、底栏、页头下的说明已经说了）。
    const isRefusal = refusal !== undefined
    // 同一件、中间没好过：标记已经有了，不重写、过程记录不再记一笔、提示条不再弹（没人来读也会一次次走到的，只有“叫不醒”那一种）。
    const known = this.standing.get(node.id)
    const fresh = known === undefined || known.notice.message !== text || known.refusal !== isRefusal
    if (fresh) {
      this.standing.set(node.id, {
        notice: refusal === undefined
          ? { reason: 'node-problem', message: text, whatYouCanDo: PROBLEM_HINT }
          : { reason: 'node-problem', message: refusal.message, ...(refusal.whatYouCanDo === undefined ? {} : { whatYouCanDo: refusal.whatYouCanDo }) },
        note: refusal === undefined ? `遇到一个问题：${problem}` : problem,
        refusal: isRefusal,
      })
    }
    // 标记先立、先推给图纸，下面的事一样都还没做：图纸说“需要你”、底栏换那一句、页头下留说明，不等任何人来问。
    this.pushChange(node.sheetId)
    if (!fresh) return
    const said = say(named(node.name), '遇到一个问题', '', `${named(node.name)}遇到一个问题：${problem}`)
    // 说明要排进对话的正确位置（说它那句话之后），先拿到位置再记。
    void this.noteSeqFor(node).then((seq) => {
      const notes = this.systemNotes.get(node.id) ?? []
      notes.push({ id: newId('s'), by: 'system', text: said.text, at: this.clock.now(), seq })
      this.systemNotes.set(node.id, notes)
      // 没有 AI 可用那一路不另发提示条：回执、底栏、页头下的说明已经说了；提示条几秒就没了，是几条里最不可靠的。
      if (!isRefusal) this.emit({ kind: 'error', sheetId: node.sheetId, error: { code: 'unknown', message: said.text, whatYouCanDo: PROBLEM_HINT } })
      const sheet = this.store.sheets.get(node.sheetId)
      if (sheet !== undefined) {
        void this.commitFlow(sheet, { kind: 'system' }, 'flow.problem', said, [])
        // 这位队员出错了：它身上的活都标没做成、锁放掉（§2.10 第 7 条）。
        // 放完锁队首能接上。出错时要出声，这件事也不能悄悄不做。
        void this.enqueue(sheet.id, () => this.finishTasksOf(sheet, node.id, 'failed', { kind: 'system' })).catch((error: unknown) => {
          this.log.error(`kernel: could not release the locks of ${node.id} after an error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
        })
      }
      void this.pushConversation(node)
    }).catch((error: unknown) => {
      this.log.error(`kernel: could not note a problem for ${node.id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    })
  }

  /** 这位队员从冷着被叫活了（适配层叫的）：叫得活，身上那件没解决的事就不是真的了。清掉，告诉界面。 */
  private onAgentReady(sessionId: string): void {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return
    if (this.standing.delete(node.id)) this.pushChange(node.sheetId)
  }

  /**
   * 有新话了，把这位队员的对话推给界面。目标一律是它实际的 node 编号（对账 §1.2）；
   * 兼容期再推旧 captain 别名，旧界面靠它识别队长。
   */
  private async pushConversation(node: NodeRecord): Promise<void> {
    const page = await this.conversationOf(node)
    const messages = page.messages.map(({ seq: _seq, ...m }) => m)
    const badge = projectSheet(this.ctx, node.sheetId)?.nodes.find((n) => n.id === node.id)?.badge
    const base = {
      kind: 'conversation' as const,
      sheetId: node.sheetId,
      conversationId: this.conversationIdOf(node),
      messages,
      requirements: node.requirements.map(({ text, at, fresh }) => ({ text, at, fresh })),
      ...(badge === undefined ? {} : { status: badge.state, statusNote: badge.note }),
    }
    this.emit({ ...base, target: { kind: 'node', id: node.id } })
    if (node.kind === 'captain') this.emit({ ...base, target: { kind: 'captain' } })
  }

  /** 流改动：只给过程记录看，不可撤销。也走图纸的队。 */
  private commitFlow(sheet: SheetRecord, by: ChangeActor, kind: ChangeKind, said: Said, writes: Write[]): Promise<ChangeRecord> {
    return this.enqueue(sheet.id, () => this.commitInQueue(sheet, () => ({ kind, by, said, writes }), false))
  }

  /** 和 commitFlow 同形，但**假设已在图纸的队里**（见 commitInQueue）。 */
  private commitFlowInQueue(sheet: SheetRecord, by: ChangeActor, kind: ChangeKind, said: Said, writes: Write[]): Promise<ChangeRecord> {
    return this.commitInQueue(sheet, () => ({ kind, by, said, writes }), false)
  }

  /** 队员那一侧触发的改动：和用户的是同一条流水、同一套撤销。必须在图纸的队里跑。 */
  private commitAs(sheet: SheetRecord, by: ChangeActor, kind: ChangeKind, said: Said, writes: Write[] | ((changeId: string) => Write[]), withPush = true): Promise<ChangeRecord> {
    return this.commitPlanAs(sheet, (id) => ({ kind, by, said, writes: typeof writes === 'function' ? writes(id) : writes }), withPush)
  }

  /**
   * 和 commitAs 一样，但整份计划（含“现在是什么状态”的核对）都在图纸的队里才做：
   * 排队期间状态变了（比如用户刚叫停了这场商量），计划当场抛出来，不拿进队前的旧样子写。
   */
  private commitPlanAs(sheet: SheetRecord, plan: (changeId: string) => { kind: ChangeKind; by: ChangeActor; said: Said; writes: Write[] }, withPush = true): Promise<ChangeRecord> {
    return this.enqueue(sheet.id, () => this.commitInQueue(sheet, plan, withPush))
  }

  /**
   * 记一笔、写各表、标做完——**假设此刻已经在图纸的队里**，不再进队。
   * 给那些自己管 enqueue 的调用方用（任务与锁：拿锁和记账要在同一个队列条目里）。
   * 在队外调它是错的：会和别人写到一半的改动撞车。
   */
  private async commitInQueue(sheet: SheetRecord, plan: (changeId: string) => { kind: ChangeKind; by: ChangeActor; said: Said; writes: Write[] }, withPush = true): Promise<ChangeRecord> {
    {
      const seq = await this.nextSeq()
      const id = `${sheet.id}_${seq}`
      const at = this.clock.now()
      const current = this.store.sheets.get(sheet.id) as SheetRecord
      const { kind, by, said, writes } = plan(id)
      const suppliedSheet = writes.find((w) => w.table === 'sheets')?.value as Partial<SheetRecord> | undefined
      const otherWrites = writes.filter((w) => w.table !== 'sheets')
      const merged = { ...current, ...suppliedSheet, version: current.version + (isMajor(kind) ? 1 : 0), updatedAt: at }
      // 显式写 undefined 的可选字段 = 把它拿掉（比如队长合上时清掉出生被拒的原因）。不剔的话内存里留着一个值为空的键，
      // 而 JSON 落盘会把它丢掉——内存测试和真宿主就成了两种样子。只动顶层、只动显式写了 undefined 的。
      for (const key of Object.keys(merged) as (keyof SheetRecord)[]) if (merged[key] === undefined) delete merged[key]
      const all = [...otherWrites, { table: 'sheets' as const, key: sheet.id, value: merged }]
      const change: ChangeRecord = { id, sheetId: sheet.id, seq, at, by, kind, before: await this.beforeOf(all), after: all, note: said.text, applied: false }
      await this.store.changes.put(id, change)
      await this.applyWrites(all)
      await this.store.changes.update(id, (c) => ({ ...c, applied: true }))
      this.rebuildIndexes()
      this.pushChange(sheet.id, undefined, withPush ? [{ id, note: said.text, undoable: isUndoableKind(kind), parts: said.parts }] : [])
      return change
    }
  }

  /** 队员在宿主里出生了：把它的会话编号记上（适配层调）。这是内部对照，不是队伍的改动，不进改动流。 */
  attachSession(nodeId: string, sessionId: string): Promise<void> {
    const node = this.store.nodes.get(nodeId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '找不到这位队员了', '回到总目录再点一次'))
    return this.enqueue(node.sheetId, async () => {
      const current = this.store.nodes.get(nodeId) as NodeRecord
      if (current.sessionId === sessionId) return
      await this.store.nodes.put(nodeId, { ...current, sessionId })
      this.rebuildIndexes()
      this.pushChange(current.sheetId)
    })
  }

  /**
   * 这支队伍出生被拒了：把原因记在图纸上（适配层调）。宿主里既没有配好的路线、也没有默认模型时，适配层不在宿主里
   * 建会话、直接拒（W242 定的）。只写日志不够——图纸会一直“正在组队”，底栏却写“一切正常”；记在图纸上，
   * 状态、底栏、名牌、总目录的“需要我”、说话和开始被拒时的回执都从它推。两句话都是人话，原样给界面。
   * 和 attachSession 一样是内部对照，不进改动流（它不是队伍的改动，也无处可撤）。每次启动都会再试一遍出生：
   * 配好模型、把插件关掉再打开，队伍生出来、队长合上（sealCaptain）时这一位就没了。
   */
  noteBirthRefused(sheetId: string, problem: { message: string; whatYouCanDo?: string }): Promise<void> {
    const sheet = this.store.sheets.get(sheetId)
    if (sheet === undefined) return Promise.reject(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    const birthRefused = { message: problem.message, ...(problem.whatYouCanDo === undefined ? {} : { whatYouCanDo: problem.whatYouCanDo }), at: this.clock.now() }
    return this.enqueue(sheetId, async () => {
      const current = this.store.sheets.get(sheetId) as SheetRecord
      // 两句都一样才不重写：每次启动都会走到这里，别把时刻和推送刷一遍。只比第一句不够——第二句改了字（定稿）得换上新那句。
      const kept = current.birthRefused
      if (kept !== undefined && kept.message === birthRefused.message && kept.whatYouCanDo === birthRefused.whatYouCanDo) return
      await this.store.sheets.put(sheetId, { ...current, birthRefused })
      this.rebuildIndexes()
      this.pushChange(sheetId)
    })
  }

  /** 这张图纸出生被拒时说的那两句（说话、开始被拒时回它）；没被拒是 undefined。 */
  private birthRefusalOf(sheet: SheetRecord): { message: string; whatYouCanDo?: string } | undefined {
    return sheet.birthRefused === undefined ? undefined : { message: sheet.birthRefused.message, ...(sheet.birthRefused.whatYouCanDo === undefined ? {} : { whatYouCanDo: sheet.birthRefused.whatYouCanDo }) }
  }

  /**
   * 这位队员此刻够不着时，口子说的那两句（适配层给的人话，原样回给界面）；够得着、或者口子不说这回事，是 undefined。
   *
   * 「还没出生，稍等」那道闸前先问它（「七位接上图纸」步 2 · A3）：接上来的 Bot 找不到时，等多久都不会自己出生，
   * 说“稍等”是骗人——和出生被拒同理（上面 birthRefusalOf）。只加判断、不改那道闸：口子不说 unreachable
   * （没装 DS Bot、出生出来的队员）＝ 以前，一个字不变。每次都现问、不存：名单后来对上了，它自己就好。
   */
  private lostOf(node: NodeRecord): { message: string; whatYouCanDo?: string } | undefined {
    return this.agents.status(refOf(node)).unreachable
  }

  /**
   * 这位队员此刻够不着：按口子那两句拒（needs-you）。够得着就不抛。
   * 内核自己的拒绝在命令那条路上不记日志（原样回给界面）——真话先写进过程记录：谁、因为什么。
   * 只有人来撞闸才走到这里（说话、开始、派活……），画图纸时不算，所以不会刷屏。
   */
  private requireReachable(node: NodeRecord): void {
    const lost = this.lostOf(node)
    if (lost === undefined) return
    this.log.warn(`kernel: ${node.kind} "${node.name}" (${node.id} on ${node.sheetId}) is unreachable now; refused: ${lost.message}`)
    throw new KernelError('needs-you', lost.message, lost.whatYouCanDo)
  }

  /**
   * 这个会话是哪位队员的。所有按会话认人的地方都从这儿走（以前各处直接查 nodeBySession）。
   *
   * 先按会话编号查（出生出来的队员、以及档案上记着的“上次住在哪”）；查不到、而且适配层填了口子，就把会话编号翻成
   * Bot 编号再查。带 botId 的队员换了一段之后，新段的编号档案上没有——只有现问才知道这一段是谁的。
   *
   * 两个口子不填 ＝ 只查第一步 ＝ 和以前一模一样。翻过来的结果不存：会话编号随时会换，存下来就是按旧编号认人。
   */
  private nodeOf(sessionId: string): NodeRecord | undefined {
    const bySession = this.nodeBySession.get(sessionId)
    if (bySession !== undefined) return bySession
    if (this.sessionBot === undefined) return undefined
    const botId = this.sessionBot(sessionId)
    if (botId === undefined) return undefined
    return this.nodeByBot.get(botId)
  }

  /** 这个会话是哪位队员的（适配层挂工具、认消息时用）。 */
  nodeOfSession(sessionId: string): NodeRef & { duty: string } | undefined {
    const node = this.nodeOf(sessionId)
    return node === undefined ? undefined : { ...refOf(node), duty: node.duty }
  }

  /**
   * 每张图纸里此刻冷着的队长（有会话编号、还在、图纸没停着），给适配层在启动时核一遍还叫不叫得醒（W284 的 B）。
   * 要不要真叫由适配层定——宿主里有路线可用就不用核。母体那张空壳图纸没有队长，不会有。
   */
  coldCaptains(): NodeRef[] {
    const captains: NodeRef[] = []
    for (const sheet of this.ctx.allSheets()) {
      if (sheet.id === MOTHER_ID || sheet.paused) continue
      const captain = this.ctx.nodesOf(sheet.id).find((n) => n.kind === 'captain' && n.departedAt === undefined && n.sessionId !== undefined)
      if (captain !== undefined && !this.agents.status(refOf(captain)).live) captains.push(refOf(captain))
    }
    return captains
  }

  /** 这位队员是什么种类（适配层在它刚出生、会话还没记进档案时，按编号问它该挂哪套工具）。 */
  nodeKind(nodeId: string): NodeRecord['kind'] | undefined {
    return this.store.nodes.get(nodeId)?.kind
  }

  // 两个只读查询，给外面（适配层、测试）看图纸上已存的记录。以前测试直接伸进私有的 ctx 拿，
  // 运行时能跑只是因为 JS 不拦——那样绕过了封装，也让 ctx 的私有性名存实亡。
  /** 这张图纸的连线，按存的顺序。 */
  edgesOf(sheetId: string): EdgeRecord[] {
    return this.ctx.edgesOf(sheetId)
  }

  /** 这张图纸的商量（含已取消的），按存的顺序。 */
  negotiationsOf(sheetId: string): NegotiationRecord[] {
    return this.ctx.negotiationsOf(sheetId)
  }

  /** 给队员写“你是谁、管什么、连线通到谁”的底稿（适配层放进它的系统提示里）。 */
  briefing(sessionId: string): Briefing | undefined {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return undefined
    return {
      name: node.name,
      kind: node.kind,
      duty: node.duty,
      charter: node.charter,
      bounds: node.bounds,
      requirements: node.requirements.map((r) => r.text),
      edges: this.ctx.edgesOf(node.sheetId).filter((e) => e.from === node.id).map((e) => ({ id: e.id, what: e.contract.what, terms: [...e.contract.terms], toName: this.store.nodes.get(e.to)?.name ?? '', state: e.state })),
    }
  }

  /** 一张图纸上的队长和队员（搬家、出生时用）。 */
  teamOf(sheetId: string): { sheet: SheetRecord; captain?: NodeRecord; members: NodeRecord[] } | undefined {
    const sheet = this.store.sheets.get(sheetId)
    if (sheet === undefined) return undefined
    const nodes = this.ctx.nodesOf(sheetId)
    return { sheet, captain: nodes.find((n) => n.kind === 'captain'), members: nodes.filter((n) => n.kind !== 'captain') }
  }

  /** 一支队伍搬进来（validate-pantheon §0.2 第 1–6 步）：只搬档案，不搬老对话。图纸已经有了就什么都不做。 */
  importTeam(spec: TeamSpec): Promise<SheetRecord> {
    if (!SAFE_SHEET_ID.test(spec.id)) return Promise.reject(new KernelError('unknown', '图纸的编号只能是小写字母和数字', '换一个编号'))
    const existing = this.store.sheets.get(spec.id)
    if (existing !== undefined) return Promise.resolve(existing)
    const now = this.clock.now()
    const columns = Math.max(1, Math.ceil(Math.sqrt(spec.members.length)))
    const rows = Math.max(1, Math.ceil(spec.members.length / columns))
    const frame = { x: 96, y: 120, w: Math.max(560, columns * 280 - 40), h: rows * 180 + 90 }
    return this.enqueue(spec.id, async () => {
      const seq = await this.nextSeq()
      const id = `${spec.id}_${seq}`
      const sheet: SheetRecord = { id: spec.id, name: spec.name, purpose: spec.purpose, createdAt: now, updatedAt: now, version: 1, order: spec.order ?? this.ctx.allSheets().filter((s) => s.id !== MOTHER_ID).length, paused: false, assembling: true }
      const captainId = `${spec.id}-lead`
      const captain: NodeRecord = { id: captainId, sheetId: spec.id, kind: 'captain', name: spec.captain.name, duty: spec.captain.duty, charter: spec.captain.charter, bounds: spec.captain.bounds, requirements: [], tools: spec.captain.tools ?? DEFAULT_TOOLS, modelRequest: spec.captain.modelRequest, cognition: [], assembling: true, accent: spec.captain.accent ?? 0, layout: { x: frame.x + frame.w / 2 - 80, y: 36 }, ...(spec.captain.cwd === undefined ? {} : { cwd: spec.captain.cwd }), ...(spec.captain.botId === undefined ? {} : { botId: spec.captain.botId }) }
      const writes: Write[] = [{ table: 'sheets', key: sheet.id, value: sheet }, { table: 'nodes', key: captain.id, value: captain }]
      const members: Member[] = []
      spec.members.forEach((member, i) => {
        const nodeId = `${spec.id}-m${i + 1}`
        members.push({ nodeId, since: now, changeId: id })
        const node: NodeRecord = { id: nodeId, sheetId: spec.id, kind: 'worker', name: member.name, duty: member.duty, charter: member.charter, bounds: member.bounds, requirements: [], tools: member.tools ?? DEFAULT_TOOLS, modelRequest: member.modelRequest, cognition: [], assembling: false, accent: member.accent ?? (((i % 4) + 1) as Accent), layout: { x: frame.x + 24 + (i % columns) * 280, y: frame.y + 30 + Math.floor(i / columns) * 180 }, ...(member.cwd === undefined ? {} : { cwd: member.cwd }), ...(member.botId === undefined ? {} : { botId: member.botId }) }
        writes.push({ table: 'nodes', key: nodeId, value: node })
      })
      writes.push(
        { table: 'domains', key: `${spec.id}-captain`, value: { id: `${spec.id}-captain`, sheetId: spec.id, name: spec.name, gives: '带队伍的规矩：分派、守上限、仲裁、带回决策', accent: 0, origin: { kind: 'derived', from: 'mother/lead' }, ownerId: captainId, members, settings: { sheet: { maxRounds: 5 }, node: {} }, locked: false, shape: 'frame', layout: frame } satisfies DomainRecord },
        ...INHERITED.map((circle): Write => ({ table: 'domains', key: `${spec.id}-${circle.key}`, value: { id: `${spec.id}-${circle.key}`, sheetId: spec.id, name: circle.name, gives: circle.gives, accent: circle.accent, origin: { kind: 'inherited', from: `mother/${circle.key}` }, members, settings: { sheet: {}, node: {} }, locked: true, shape: 'frame', layout: { x: frame.x - circle.inset, y: frame.y - circle.inset, w: frame.w + circle.inset * 2, h: frame.h + circle.inset * 2 } } satisfies DomainRecord })),
      )
      members.forEach((member, i) => {
        writes.push({ table: 'edges', key: `${spec.id}-task-${i + 1}`, value: { id: `${spec.id}-task-${i + 1}`, sheetId: spec.id, from: captainId, to: member.nodeId, state: 'connected', contract: { what: '任务单', terms: ['写明找谁、做什么、交回什么'], version: 1, changedBy: 'captain', changeId: id }, hoarded: [], annotations: [] } satisfies EdgeRecord })
      })
      const said = say('万神殿', '搬进来一支队伍', named(spec.name), `${named(spec.name)}这支队伍搬进来了`)
      const change: ChangeRecord = { id, sheetId: spec.id, seq, at: now, by: { kind: 'system' }, kind: 'sheet.imported', before: [], after: writes, note: said.text, applied: false }
      await this.store.changes.put(id, change)
      await this.applyWrites(writes)
      await this.store.changes.update(id, (c) => ({ ...c, applied: true }))
      this.rebuildIndexes()
      this.pushChange(spec.id, { id, note: said.text, undoable: false, parts: said.parts })
      return this.store.sheets.get(spec.id) as SheetRecord
    })
  }

  /** 队员都到齐了，队长“合上”（ADR-010）。出生被拒时记在图纸上的原因到这里清掉：队伍真的生出来了，那两句不再成立。 */
  sealCaptain(sheetId: string): Promise<void> {
    const sheet = this.store.sheets.get(sheetId)
    const captain = this.ctx.nodesOf(sheetId).find((n) => n.kind === 'captain')
    if (sheet === undefined || captain === undefined) return Promise.reject(new KernelError('unknown', '这张图纸还没有队长', '稍等'))
    const { birthRefused: _refused, ...born } = sheet
    return this.commitAs(sheet, { kind: 'system' }, 'captain.sealed', say('万神殿', '把队伍合上了', named(sheet.name), `${named(sheet.name)}组好了`),
      [{ table: 'sheets', key: sheet.id, value: { ...born, assembling: false, birthRefused: undefined } }, { table: 'nodes', key: captain.id, value: { ...captain, assembling: false } }]).then(() => undefined)
  }

  // ================================================================
  // 队员手里的工具回头调内核（适配层把工具挂到队员身上）
  // ================================================================
  /** 队员交来一件活。线断着就攒着，一样不丢；接着就送到下游手里。 */
  handOver(sessionId: string, edgeId: string, thing: Omit<Thing, 'from' | 'at'>): Promise<{ hoarded: boolean }> {
    const node = this.nodeOf(sessionId)
    const edge = this.store.edges.get(edgeId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说'))
    if (edge === undefined || edge.from !== node.id) return Promise.reject(new KernelError('edge-missing', '这根线不是从你这儿出去的', '看看连到哪了'))
    const sheet = this.store.sheets.get(edge.sheetId)
    if (sheet === undefined) return Promise.reject(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    const full: Thing = { ...thing, from: node.id, at: this.clock.now() }
    const to = this.store.nodes.get(edge.to)
    if (edge.state !== 'connected') {
      const said = say(named(node.name), '把一件活攒在线上', named(to?.name ?? '下游'), `线先断开着，${named(node.name)}交来的一件活攒在线上了`)
      return this.commitFlow(sheet, { kind: 'node', id: node.id }, 'flow.hoarded', said, [{ table: 'edges', key: edge.id, value: { ...edge, hoarded: [...edge.hoarded, full] } }]).then(() => ({ hoarded: true }))
    }
    // 下游这位此刻够不着（接上来的 Bot 找不到它现在的对话）：交过去没人收，不说“还没出生，稍等”（A3）。
    if (to !== undefined) this.requireReachable(to)
    if (to?.sessionId === undefined) return Promise.reject(new KernelError('assembling', '下游这位还没上岗', '稍等'))
    const said = say(named(node.name), '把一件活交了过去', named(to.name), `${named(node.name)}把${excerpt(full.what)}交给了${named(to.name)}`)
    return this.agents.send(refOf(to), `${markerText({ kind: 'handover' })} ${this.handoverText(edge, full)}`, { kind: 'handover' })
      .then(() => this.commitFlow(sheet, { kind: 'node', id: node.id }, 'flow.handed-over', said, []))
      // 交完放锁（§2.10 第 7 条“完工”）。只收口**声明了沿这根线交回去**的活——
      // 一件任务可能沿多根线交多件东西，交一件不等于任务完成；没声明这根线的不动。
      .then(async () => {
        await this.enqueue(sheet.id, async () => {
          for (const task of this.ctx.tasksOf(sheet.id).filter((t) => t.assignee === node.id && t.edgeId === edge.id && t.delivery !== 'done' && t.delivery !== 'shelved')) {
            await this.finishTask(sheet, task.id, 'handed-over', undefined, say(named(node.name), '做完了一件活', task.title, `${excerpt(task.title)}做完了，交给了${named(to.name)}`), { kind: 'node', id: node.id })
          }
        })
      })
      .then(() => ({ hoarded: false }))
  }

  /** 队员说：收到批注，我先回一句。 */
  async ackAnnotation(sessionId: string, annotationId: string, reply: string): Promise<AnnotationRecord> {
    const node = this.requireLiveNode(sessionId)
    const record = this.requireAnnotation(node.sheetId, annotationId)
    if (record.status !== 'pending') throw new KernelError('conflict', '这条批注已经在改了', '')
    const sheet = this.store.sheets.get(node.sheetId) as SheetRecord
    const said = say(named(node.name), '接了批注', excerpt(record.text), `${named(node.name)}在改：${excerpt(record.text)}`)
    await this.commitAs(sheet, { kind: 'node', id: node.id }, 'annotation.status', said, [{ table: 'annotations', key: record.id, value: { ...record, status: 'fixing', replies: [...record.replies, { by: node.id, at: this.clock.now(), text: reply }] } }])
    this.activity.set(node.id, `正在照批注改：${excerpt(record.text)}`)
    await this.pushConversation(node)
    return this.store.annotations.get(record.id) as AnnotationRecord
  }

  /** 队员说：照批注改好了。 */
  async resolveAnnotation(sessionId: string, annotationId: string, summary: string, changes: string[] = []): Promise<AnnotationRecord> {
    const node = this.requireLiveNode(sessionId)
    const record = this.requireAnnotation(node.sheetId, annotationId)
    if (record.status !== 'fixing' && record.status !== 'pending') throw new KernelError('conflict', '这条批注已经收尾了', '')
    for (const changeId of changes) if (this.store.changes.get(changeId) === undefined) throw new KernelError('unknown', '你说的一处改动找不到', '看看过程记录')
    const sheet = this.store.sheets.get(node.sheetId) as SheetRecord
    const said = say(named(node.name), '照批注改好了', excerpt(record.text), `${named(node.name)}改好了：${excerpt(summary)}`)
    await this.commitAs(sheet, { kind: 'node', id: node.id }, 'annotation.resolved', said, [{ table: 'annotations', key: record.id, value: { ...record, status: 'done', fix: summary, changes: [...record.changes, ...changes], replies: [...record.replies, { by: node.id, at: this.clock.now(), text: summary }] } }])
    this.activity.delete(node.id)
    // 改好了是明确的完工信号：它身上的活收口、锁放掉（§2.10 第 7 条）。
    await this.enqueue(sheet.id, () => this.finishTasksOf(sheet, node.id, 'handed-over', { kind: 'node', id: node.id }))
    await this.pushConversation(node)
    return this.store.annotations.get(record.id) as AnnotationRecord
  }

  private requireLiveNode(sessionId: string): NodeRecord {
    const node = this.nodeOf(sessionId)
    if (node === undefined) throw new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说')
    return node
  }

  // ================================================================
  // 商量中继（negotiation-runtime §3，ADR-006）：内核数轮、到点拦、往上转
  // ================================================================
  /** 进行中或刚收尾的商量，界面点气泡用。 */
  private liveNegotiations(sheetId: string): NegotiationRecord[] {
    return this.ctx.negotiationsOf(sheetId).filter((n) => n.status !== 'cancelled')
  }

  /** 商量的预算：先看这根线 to 队员"所在的框"的 maxRounds，没有用默认 5（negotiation-runtime §3.2）。 */
  private budgetFor(edge: EdgeRecord): number {
    const boxed = this.ctx.domainsOfNode(edge.to).find((d) => d.shape === 'frame')
    const value = boxed?.settings.sheet['maxRounds']
    return typeof value === 'number' && value >= 1 ? Math.floor(value) : 5
  }

  /** 队员接不了，开始一场商量（raise_issue 工具调它）。第 1 轮的上半句当场发给对方。 */
  raiseIssue(sessionId: string, edgeId: string, topic: string, want: string, promptMessageId: string): Promise<{ negotiationId: string }> {
    const node = this.nodeOf(sessionId)
    const edge = this.store.edges.get(edgeId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说'))
    if (edge === undefined || edge.to !== node.id) return Promise.reject(new KernelError('edge-missing', '这根线不是交到你手上的', '看看连到哪了'))
    const from = this.store.nodes.get(edge.from)
    if (from === undefined || from.departedAt !== undefined) return Promise.reject(new KernelError('node-busy', '上游那位不在了', '跟队长说'))
    // 上游此刻够不着（接上来的 Bot 找不到它现在的对话）：商量的话递不过去，不说“还没出生，稍等”（A3）。
    this.requireReachable(from)
    if (from.sessionId === undefined) return Promise.reject(new KernelError('assembling', `${named(from.name)}还没上岗`, '稍等'))
    const sheet = this.store.sheets.get(edge.sheetId) as SheetRecord
    const id = newId('n')
    const short = this.edgeShort(edge)
    const negotiation: NegotiationRecord = {
      id,
      sheetId: sheet.id,
      about: { kind: 'edge', id: edge.id, label: this.edgeShort(edge) },
      parties: [from.id, node.id],
      openedBy: node.id,
      topic,
      rounds: [{ n: 1, turns: [{ by: node.id, text: `关于${short}：${topic}。我要的是：${want}`, messageId: promptMessageId, at: this.clock.now() }], at: this.clock.now() }],
      budget: this.budgetFor(edge),
      awaitingNodeId: from.id,
      status: 'open',
      startedAt: this.clock.now(),
    }
    const said = say(named(node.name), '开了一场商量', short, `${named(node.name)}接不了${short}上的活，和${named(from.name)}商量起来了`)
    return this.commitAs(sheet, { kind: 'node', id: node.id }, 'negotiation.opened', said, [{ table: 'negotiations', key: id, value: negotiation }])
      .then(async (change) => {
        await this.forwardTurn(negotiation, from, `[商量 #${id} 第 1 轮 · 回复时请以「商量 ${id}」开头] 关于${short}：${topic}。我要的是：${want}`)
        return { negotiationId: id, changeId: change.id }
      })
  }

  /**
   * 队员说：谈成了（agree 工具调它）。带提案就写回线上的约定；带坑就记一条填好的坑。
   * 记账要确定信号，所以只认工具调用，不认话里的"行/好"（negotiation-runtime §3.4）。
   */
  agree(sessionId: string, negotiationId: string, proposal: { what?: string; terms?: string[]; pit?: string; fix?: string } = {}): Promise<{ changeId: string }> {
    const node = this.nodeOf(sessionId)
    const negotiation = this.store.negotiations.get(negotiationId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说'))
    if (negotiation === undefined || negotiation.sheetId !== node.sheetId) return Promise.reject(new KernelError('unknown', '这场商量不在了', '回到图纸再点一次'))
    if (!negotiation.parties.includes(node.id)) return Promise.reject(new KernelError('unknown', '你不是这场商量的那一方', ''))
    if (negotiation.status !== 'open') return Promise.reject(new KernelError('conflict', '这场商量已经收尾了', ''))
    const sheet = this.store.sheets.get(negotiation.sheetId) as SheetRecord
    const edge = negotiation.about.kind === 'edge' ? this.store.edges.get(negotiation.about.id) : undefined
    const agreedWhat = proposal.what ?? negotiation.rounds.flatMap((round) => round.turns).at(-1)?.text ?? negotiation.topic
    const said = say(named(node.name), '和对方商量好了', negotiation.topic, `${named(node.name)}和${named(this.store.nodes.get(negotiation.parties.find((p) => p !== node.id) ?? '')?.name ?? '对方')}商量好了：${excerpt(agreedWhat)}`)
    const pitId = proposal.pit !== undefined && proposal.fix !== undefined ? newId('a') : undefined
    return this.commitAs(sheet, { kind: 'negotiation', id: negotiation.id }, 'negotiation.agreed', said, (changeId) => {
      const writes: Write[] = [{ table: 'negotiations', key: negotiation.id, value: { ...negotiation, status: 'agreed' as const, awaitingNodeId: undefined, outcome: { kind: 'contract-change' as const, changeId } } }]
      if (edge !== undefined) {
        writes.push({ table: 'edges', key: edge.id, value: { ...edge, contract: { ...edge.contract, what: agreedWhat, terms: proposal.terms ?? edge.contract.terms, version: edge.contract.version + 1, changedBy: 'negotiation' as const, changeId } } })
      }
      if (pitId !== undefined && proposal.pit !== undefined && proposal.fix !== undefined) {
        writes.push({ table: 'annotations', key: pitId, value: { id: pitId, sheetId: sheet.id, kind: 'pit', anchor: { kind: 'edge', id: negotiation.about.id }, text: proposal.pit, fix: proposal.fix, author: 'user', createdAt: this.clock.now(), status: 'filled', replies: [], changes: [changeId] } satisfies AnnotationRecord })
      }
      return writes
    })
      .then(async (change) => {
        const newContract = edge !== undefined ? `以后这根线上交的是：${agreedWhat}${(proposal.terms ?? edge.contract.terms).length > 0 ? `。约定：${(proposal.terms ?? edge.contract.terms).join('；')}` : ''}` : ''
        await this.notifyParties(negotiation, `[商量 #${negotiation.id}] 商量好了。${newContract}接着干。`)
        await this.pushNegotiation(negotiation.id)
        return { changeId: change.id }
      })
  }

  /** 队长（树根）能处理的仲裁直接写回连线；只有用户知道的事由队长调用 DSH 的 ask_user_question。 */
  decideNegotiation(sessionId: string, negotiationId: string, decision: string, reason: string): Promise<{ changeId: string }> {
    const node = this.nodeOf(sessionId)
    if (node === undefined || node.kind !== 'captain') return Promise.reject(new KernelError('unknown', '只有队长能定这场商量', '把两边的主意交给队长'))
    const negotiation = this.store.negotiations.get(negotiationId)
    if (negotiation === undefined || negotiation.sheetId !== node.sheetId) return Promise.reject(new KernelError('unknown', '这场商量不在了', '回到图纸再点一次'))
    if (negotiation.status !== 'escalated') return Promise.reject(new KernelError('conflict', '这场商量还没升给队长', '等它们谈满次数'))
    const edge = negotiation.about.kind === 'edge' ? this.store.edges.get(negotiation.about.id) : undefined
    const sheet = this.store.sheets.get(node.sheetId) as SheetRecord
    const said = say(named(node.name), '定了这场商量', negotiation.topic, `${named(node.name)}定了这场商量：${excerpt(decision)}`)
    return this.commitAs(sheet, { kind: 'node', id: node.id }, 'negotiation.decided', said, (changeId) => {
      const writes: Write[] = [{ table: 'negotiations', key: negotiation.id, value: { ...negotiation, status: 'decided', outcome: { kind: edge === undefined ? 'external-question' : 'contract-change', changeId } } }]
      if (edge !== undefined) writes.push({ table: 'edges', key: edge.id, value: { ...edge, contract: { ...edge.contract, what: decision, version: edge.contract.version + 1, changedBy: 'negotiation', changeId } } })
      return writes
    }).then(async (change) => {
      await this.notifyParties(negotiation, `[商量 #${negotiation.id}] 队长定了：${decision}。理由：${reason}。接着干。`)
      this.pushNegotiation(negotiation.id)
      return { changeId: change.id }
    })
  }

  /** 队员回话落在会话里时，内核从这边接手记轮（negotiation-runtime §3.3）：
   * 只认 awaitingNodeId 那位、以「商量 #id」开头的话——确定信号，不靠猜。
   * 一轮 = 双方各一句；记满 budget 轮没人 agree → escalated，不再转发，报队长。
   * 读、核对、记全在图纸的队里做：排队期间用户叫停了，这句迟到的回话就丢掉，
   * 不拿进队前的旧样子把「叫停」写回去。
   */
  private async onNegotiationReply(node: NodeRecord, message: ConversationMessage): Promise<void> {
    const match = /^\s*商量\s*(n-[0-9a-f]+)/.exec(message.text)
    if (match === null) return
    const id = match[1]
    const known = this.store.negotiations.get(id)
    if (known === undefined || known.sheetId !== node.sheetId) return
    const body = message.text.replace(/^\s*商量\s*n-[0-9a-f]+[:：]?\s*/, '').trim() || message.text
    const sheet = this.store.sheets.get(known.sheetId) as SheetRecord
    let recorded: { current: NegotiationRecord; other: NodeRecord | undefined }
    try {
      recorded = await this.recordTurn(sheet, node, id, body, message.id)
    } catch (error) {
      // 迟到的回话：商量已收尾、轮不到它说、或刚被叫停——不改状态，过程记录里留一句。
      if (error instanceof KernelError) {
        this.log.info(`kernel: a late reply to negotiation ${id} was not recorded: ${error.message}`)
        return
      }
      throw error
    }
    const { current, other } = recorded
    if (current.status === 'escalated') {
      const captain = this.ctx.nodesOf(sheet.id).find((n) => n.kind === 'captain')
      const parties = current.parties.map((p) => this.store.nodes.get(p)).filter((n): n is NodeRecord => n !== undefined)
      const summaryFor = (nodeId: string): string => excerpt(current.rounds.flatMap((r) => r.turns).filter((t) => t.by === nodeId).at(-1)?.text ?? '', 80)
      const summary = `${parties.map((p) => `${named(p.name)}的主意：${summaryFor(p.id)}`).join('；')}。你能定吗？定不了，把问题带给用户。`
      if (captain?.sessionId !== undefined) {
        await this.agents.send(refOf(captain), `${markerText({ kind: 'task', id: current.id })} ${named(parties[0]?.name ?? '')}和${named(parties[1]?.name ?? '')}为${current.about.label}商量了${current.budget}轮没谈拢。${summary} 可用 negotiation_status 工具查详情。`, { kind: 'task', id: current.id })
      }
    } else if (other !== undefined && other.sessionId !== undefined) {
      await this.agents.send(refOf(other), `[商量 #${current.id} 第 ${current.rounds.length} 轮] ${body}`, { kind: 'negotiation', id: current.id, round: current.rounds.length })
    }
    await this.pushNegotiation(id)
  }

  /**
   * 把一句回话记成一轮（negotiation.round / negotiation.escalated）。
   * 核对（还在不在、轮到谁）和记都在图纸的队里；过了队这关，状态就是写下时的样子。
   */
  private async recordTurn(sheet: SheetRecord, node: NodeRecord, negotiationId: string, body: string, messageId: string): Promise<{ current: NegotiationRecord; other: NodeRecord | undefined }> {
    let other: NodeRecord | undefined
    await this.commitPlanAs(sheet, () => {
      const negotiation = this.store.negotiations.get(negotiationId)
      if (negotiation === undefined || negotiation.sheetId !== node.sheetId) throw new KernelError('unknown', '这场商量不在了', '回到图纸再点一次')
      if (negotiation.status !== 'open') throw new KernelError('conflict', '这场商量已经收尾了', '')
      if (negotiation.awaitingNodeId !== node.id) throw new KernelError('conflict', '这会儿轮不到它说', '')
      const at = this.clock.now()
      const lastRound = negotiation.rounds.at(-1)
      let rounds: RoundSchemaShape[]
      let base: Said
      if (lastRound !== undefined && lastRound.turns.length === 1 && lastRound.turns[0]?.by !== node.id) {
        // 补上这一轮的下半句。
        const first = this.store.nodes.get(lastRound.turns[0]?.by ?? '')
        rounds = negotiation.rounds.slice(0, -1).concat({ ...lastRound, turns: [...lastRound.turns, { by: node.id, text: body, messageId, at }] })
        base = say('它们', '商量了一句', negotiation.topic, `${named(node.name)}回了${first !== undefined ? named(first.name) : '对方'}一句`)
      } else {
        // 新一轮的上半句（一般只有升级后重启或回复迟到时出现）。
        rounds = [...negotiation.rounds, { n: negotiation.rounds.length + 1, turns: [{ by: node.id, text: body, messageId, at }], at }]
        base = say(named(node.name), '又开口商量了', negotiation.topic, `${named(node.name)}在商量里说了一句`)
      }
      const closed = rounds.length >= negotiation.budget && rounds.at(-1)?.turns.length === 2
      const nextAwaiting = closed ? undefined : this.store.nodes.get(negotiation.parties.find((p) => p !== node.id) ?? '')?.id
      // 下一位该说话的人：把它整份记录带上，出去好直接转发（别只带编号——编号上没有会话）。
      other = nextAwaiting === undefined ? undefined : this.store.nodes.get(nextAwaiting)
      const said = closed ? say(base.parts.who, base.parts.did, base.parts.what, `${base.text}；商量次数用完了，需要队长定`) : base
      return {
        kind: closed ? 'negotiation.escalated' as const : 'negotiation.round' as const,
        by: { kind: 'node' as const, id: node.id },
        said,
        writes: [{ table: 'negotiations' as const, key: negotiation.id, value: { ...negotiation, rounds, status: closed ? 'escalated' as const : 'open' as const, awaitingNodeId: nextAwaiting } }],
      }
    })
    const current = this.store.negotiations.get(negotiationId)
    if (current === undefined) throw new Error(`negotiation '${negotiationId}' disappeared after recording a round`)
    return { current, other }
  }

  /** 转发一轮的开场话给对方。 */
  private async forwardTurn(negotiation: NegotiationRecord, to: NodeRecord, text: string): Promise<void> {
    await this.agents.send(refOf(to), text, { kind: 'negotiation', id: negotiation.id, round: negotiation.rounds.length + 1 })
    await this.store.negotiations.update(negotiation.id, (n) => ({ ...n, awaitingNodeId: to.id }))
  }

  private async notifyParties(negotiation: NegotiationRecord, text: string): Promise<void> {
    for (const partyId of negotiation.parties) {
      const node = this.store.nodes.get(partyId)
      if (node === undefined || node.sessionId === undefined) continue
      await this.agents.send(refOf(node), text, { kind: 'notice' })
    }
  }

  /** 商量变了，推给界面（气泡和面板的数据源是 Negotiation.rounds，不读会话）。 */
  private pushNegotiation(id: string): void {
    const record = this.store.negotiations.get(id)
    if (record === undefined) return
    const view = projectNegotiation(this.ctx, record)
    this.emit({ kind: 'negotiation.turn', id, view, ...(record.status === 'open' && record.awaitingNodeId !== undefined ? { speaking: record.parties[0] === record.awaitingNodeId ? 'A' as const : 'B' as const } : { speaking: null }) })
    this.pushChange(record.sheetId)
  }

  /** 队长（仲裁）用：全队进行中的商量，谁跟谁、第几轮、上限、双方最后一句（negotiation.status 工具的数据）。 */
  negotiationStatus(sessionId: string, negotiationId?: string): Promise<Array<Record<string, unknown>>> {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说'))
    const sheet = this.store.sheets.get(node.sheetId)
    if (sheet === undefined) return Promise.reject(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    const list = this.liveNegotiations(sheet.id).filter((n) => negotiationId === undefined || n.id === negotiationId)
    return Promise.resolve(list.map((n) => ({
      id: n.id,
      parties: n.parties.map((p) => this.store.nodes.get(p)?.name ?? '?'),
      about: n.about.label,
      topic: n.topic,
      round: n.rounds.length,
      budget: n.budget,
      status: n.status,
      lastTurns: n.rounds.at(-1)?.turns.map((t) => `${this.store.nodes.get(t.by)?.name ?? '?'}：${excerpt(t.text, 60)}`) ?? [],
    })))
  }

  // ================================================================
  // 任务与锁（hypergraph-model §2.10、negotiation-runtime §2.5，W87）
  // 内核记账、内核拿锁、内核放锁——队员不自己拿锁，同“队员不自己数轮”。
  // ================================================================

  /** 这把 fact 锁占的是图上哪样东西，说成人话（给界面和队长看）。 */
  private factLabelOf(anchor: AnchorRecord): string {
    try {
      return anchorLabel(this.ctx, anchor)
    } catch {
      return '图上的一样东西'
    }
  }

  /**
   * 队长派一件活（task.assign 工具调它）。内核先拿锁、拿齐了再送（§2.10 第 2 条）。
   * 拿锁和记账都在图纸的队里做——队外读锁的状态再进队写，会把别人刚拿的锁覆盖掉。
   */
  assignTask(sessionId: string, input: { nodeId: string; title: string; brief: { what: string; forWhom: string; caresMost: string }; edgeId?: string; writeScope?: { facts?: AnchorRecord[]; workspace?: 'own' | 'shared' }; deadlineMs?: number; costCap?: number }): Promise<{ taskId: string; delivery: TaskRecord['delivery'] }> {
    const by = this.nodeOf(sessionId)
    if (by === undefined || by.kind !== 'captain') return Promise.reject(new KernelError('unknown', '只有队长能派活', '让队长来派'))
    const sheet = this.store.sheets.get(by.sheetId)
    if (sheet === undefined) return Promise.reject(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    return this.enqueue(sheet.id, async () => {
      const assignee = this.store.nodes.get(input.nodeId)
      if (assignee === undefined || assignee.sheetId !== sheet.id) throw new KernelError('unknown', '找不到这位队员了', '回到图纸再点一次')
      if (assignee.departedAt !== undefined) throw new KernelError('node-busy', `${named(assignee.name)}不在了`, '换个人')
      // 这位此刻够不着（接上来的 Bot 找不到它现在的对话）：任务单送不到，不说“还没出生，稍等”（A3）。
      this.requireReachable(assignee)
      if (assignee.sessionId === undefined) throw new KernelError('assembling', `${named(assignee.name)}还没上岗`, '稍等')
      const now = this.clock.now()
      const taskId = newId('t')
      const task: TaskRecord = {
        id: taskId,
        sheetId: sheet.id,
        by: by.id,
        assignee: assignee.id,
        title: input.title,
        brief: input.brief,
        ...(input.deadlineMs === undefined ? {} : { deadlineMs: input.deadlineMs }),
        ...(input.costCap === undefined ? {} : { costCap: input.costCap }),
        ...(input.edgeId === undefined ? {} : { edgeId: input.edgeId }),
        // 没声明的默认 facts: []、workspace: 'own'（§2.10 第 2 条）。
        writeScope: { facts: input.writeScope?.facts ?? [], workspace: input.writeScope?.workspace ?? 'own' },
        delivery: 'waiting-lock',
        leases: [],
        since: now,
        updatedAt: now,
      }
      // 件数不多，按 since 重排一遍就是队；不另存一份队（存了会和真相打架）。
      await this.commitFlowInQueue(sheet, { kind: 'node', id: by.id }, 'task.assigned', say(named(by.name), '派了一件活', named(assignee.name), `${named(by.name)}给${named(assignee.name)}派了一件活：${excerpt(task.title)}`), [{ table: 'tasks', key: taskId, value: task }])
      const current = await this.tryLocks(sheet, taskId)
      return { taskId, delivery: current.delivery }
    })
  }

  /**
   * 试着给一件活拿锁。拿齐 → delivered + 发任务单；拿不齐 → waiting-lock，写明在等谁、排第几。
   * 必须在图纸的队里调。
   */
  private async tryLocks(sheet: SheetRecord, taskId: string): Promise<TaskRecord> {
    const task = this.store.tasks.get(taskId)
    if (task === undefined || task.sheetId !== sheet.id) throw new KernelError('unknown', '这件活不在了', '回到图纸再点一次')
    if (task.delivery !== 'waiting-lock') return task
    const assignee = this.store.nodes.get(task.assignee)
    if (assignee?.sessionId === undefined) {
      // 派活时在、现在没了（被请走了）：如实标没做成，不悄悄留着。
      const failed: TaskRecord = { ...task, delivery: 'done', outcome: 'failed', note: `${named(assignee?.name ?? '这位队员')}不在了`, updatedAt: this.clock.now() }
      await this.commitFlowInQueue(sheet, { kind: 'system' }, 'task.done', say('万神殿', '一件活没做成', task.title, `${excerpt(task.title)}没做成：队员不在了`), [{ table: 'tasks', key: task.id, value: failed }])
      return failed
    }
    const tasks = this.ctx.tasksOf(sheet.id)
    const wanted = wantedLeases(task, {
      teammateTarget: assignee.sessionId,
      teammateLabel: named(assignee.name),
      factLabel: (a) => this.factLabelOf(a),
      // 名额：只在这位队员是冷的（要唤醒）时才要。上限读不到就不要这把锁（不拿假数字冒充）。
      wantsCapacity: this.agents.capacity !== undefined && !this.agents.status(refOf(assignee)).live,
    })
    const blocked = firstBlocked(wanted, heldIndex(tasks), tasks.filter((t) => t.id !== task.id), task, (id) => named(this.store.nodes.get(id)?.name ?? '一位队员'))
    if (blocked !== undefined) {
      const waiting: TaskRecord = {
        ...task,
        waitingFor: { kind: blocked.kind, target: blocked.target, holderName: blocked.holderName, position: blocked.position, since: task.updatedAt },
        updatedAt: task.updatedAt,
      }
      // 排队不另记一条改动：task.assigned 已经记过了，waitingFor 是它的样子，不是新事实。
      await this.store.tasks.put(task.id, waiting)
      this.pushChange(sheet.id)
      return waiting
    }
    // 一次全拿（§2.5）。此时锁绝不会被别人占着——我们在图纸的队里，held 是刚算的。
    // delivery 必须显式改：...task 会把 'waiting-lock' 原样抄过来，账上就会写“还在等”而人已经在干。
    const locked: TaskRecord = { ...task, delivery: 'delivered', leases: grant(wanted, task.id, this.clock.now()), waitingFor: undefined, updatedAt: this.clock.now() }
    await this.commitFlowInQueue(sheet, { kind: 'system' }, 'task.delivered', say('万神殿', '把一件活送到了', task.title, `${excerpt(task.title)}送到了${named(assignee.name)}手里`), [{ table: 'tasks', key: task.id, value: locked }])
    // 发任务单。宿主没确认收到就不算已投递（§2.5）：回执丢了，标没做成并写明原因。
    try {
      const sent = await this.agents.send(refOf(assignee), `${markerText({ kind: 'task', id: task.id })} ${task.title}\n做什么：${task.brief.what}\n给谁：${task.brief.forWhom}\n最在乎：${task.brief.caresMost}`, { kind: 'task', id: task.id })
      const delivered = await this.store.tasks.update(task.id, (t) => ({ ...t, promptMessageId: sent.messageId }))
      this.activity.set(assignee.id, `拿到了活：${excerpt(task.title)}`)
      this.pushChange(sheet.id)
      return delivered
    } catch (error) {
      this.log.error(`kernel: task ${task.id} was locked but the prompt did not reach ${assignee.name}: ${String(error)}`)
      const failed: TaskRecord = { ...locked, delivery: 'done', outcome: 'failed', note: '任务单没送到队员手里', leases: [], updatedAt: this.clock.now() }
      await this.commitFlowInQueue(sheet, { kind: 'system' }, 'task.done', say('万神殿', '一件活没送到', task.title, `${excerpt(task.title)}没送到${named(assignee.name)}手里`), [{ table: 'tasks', key: task.id, value: failed }])
      // 锁放了，队首可能能接上了。
      await this.wakeQueue(sheet)
      return failed
    }
  }

  /** 宿主报这位队员在干活：它身上已投递的活转 running（§2.5 最后一行）。 */
  private markRunning(sheetId: string, assigneeId: string): void {
    const sheet = this.store.sheets.get(sheetId)
    if (sheet === undefined) return
    void this.enqueue(sheetId, async () => {
      let changed = false
      for (const task of this.ctx.tasksOf(sheetId)) {
        if (task.assignee !== assigneeId || task.delivery !== 'delivered') continue
        const running: TaskRecord = { ...task, delivery: 'running', updatedAt: this.clock.now() }
        await this.commitFlowInQueue(sheet, { kind: 'node', id: assigneeId }, 'task.started', say(named(this.store.nodes.get(assigneeId)?.name ?? '队员'), '开始干活', task.title, `${named(this.store.nodes.get(assigneeId)?.name ?? '队员')}开始做：${excerpt(task.title)}`), [{ table: 'tasks', key: task.id, value: running }])
        changed = true
      }
      if (changed) this.pushChange(sheetId)
    }).catch((error) => {
      this.log.error(`kernel: could not mark tasks of ${assigneeId} as running: ${String(error)}`)
    })
  }

  /**
   * 放锁的四种时候（§2.10 第 7 条）：完工、叫停、换人、出错/被请走。都走这里。
   * 放完叫醒队首。必须在图纸的队里调。
   */
  private async finishTask(sheet: SheetRecord, taskId: string, outcome: 'handed-over' | 'stopped' | 'failed', note: string | undefined, said: Said, by: ChangeActor): Promise<void> {
    const task = this.store.tasks.get(taskId)
    if (task === undefined || task.sheetId !== sheet.id || task.delivery === 'done') return
    const done: TaskRecord = { ...task, delivery: 'done', outcome, ...(note === undefined ? {} : { note }), leases: [], waitingFor: undefined, updatedAt: this.clock.now() }
    await this.commitFlowInQueue(sheet, by, 'task.done', said, [{ table: 'tasks', key: task.id, value: done }])
    this.activity.delete(task.assignee)
    await this.wakeQueue(sheet)
  }

  /** 这位队员身上的活都收了（完工 / 出错 / 请走）：放掉它的全部锁。 */
  private async finishTasksOf(sheet: SheetRecord, assigneeId: string, outcome: 'handed-over' | 'stopped' | 'failed', by: ChangeActor): Promise<void> {
    for (const task of this.ctx.tasksOf(sheet.id).filter((t) => t.assignee === assigneeId && t.delivery !== 'done' && t.delivery !== 'shelved')) {
      const said = outcome === 'failed'
        ? say(named(this.store.nodes.get(assigneeId)?.name ?? '队员'), '一件活没做成', task.title, `${excerpt(task.title)}没做成`)
        : say(named(this.store.nodes.get(assigneeId)?.name ?? '队员'), '做完了一件活', task.title, `${excerpt(task.title)}做完了`)
      await this.finishTask(sheet, task.id, outcome, undefined, said, by)
    }
  }

  /** 有锁放出来了：按先来后到重试在等的活。拿齐的送去，拿不齐的更新排位。必须在图纸的队里调。 */
  private async wakeQueue(sheet: SheetRecord): Promise<void> {
    const waiting = this.ctx.tasksOf(sheet.id)
      .filter((t) => t.delivery === 'waiting-lock')
      .sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id))
    for (const task of waiting) await this.tryLocks(sheet, task.id)
    this.pushChange(sheet.id)
  }

  /** 用户动了某件活（叫停/换人/先放着/重新排队）：内核办了，也要告诉队长（contracts §3.9）。 */
  private async notifyCaptain(sheet: SheetRecord, text: string): Promise<void> {
    const captain = this.ctx.nodesOf(sheet.id).find((n) => n.kind === 'captain')
    if (captain?.sessionId === undefined) return
    await this.agents.send(refOf(captain), `${markerText({ kind: 'notice' })} ${text}`, { kind: 'notice' })
  }

  /** 队长用：这张图纸的锁和队——谁占着什么、谁在等、排第几（task.status 工具的数据）。 */
  taskStatus(sessionId: string): Promise<Array<Record<string, unknown>>> {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说'))
    const sheet = this.store.sheets.get(node.sheetId)
    if (sheet === undefined) return Promise.reject(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    const tasks = this.ctx.tasksOf(sheet.id)
    const nameOf = (id: string): string => named(this.store.nodes.get(id)?.name ?? '一位队员')
    return Promise.resolve([
      ...[...heldIndex(tasks).entries()].map(([key, holder]) => ({ lock: key, heldBy: nameOf(holder.assignee), task: holder.title })),
      ...tasks
        .filter((t) => t.delivery === 'waiting-lock' && t.waitingFor !== undefined)
        .map((t) => ({ waiting: t.title, who: nameOf(t.assignee), waitingFor: `${LEASE_KIND_LABEL[t.waitingFor!.kind]}`, holder: t.waitingFor!.holderName, position: t.waitingFor!.position })),
    ])
  }

  // ================================================================
  // 母体督察队长（negotiation-runtime §3.9，W87 第 3 块）
  // 内核记账、过线自动报；母体队长拿到数字再决定，不靠转述。
  // ================================================================

  /**
   * 这张图纸队长的三个数 + 级别。都从活的真相算，不另存：
   *   unreadReports    收件箱里此刻躺着的（宿主的 Inbox）
   *   openDelegations  派出去没完成的活（tasks 表）
   *   silenceSeconds   距上次干完一轮多久；正在跑是 0；读不到是 undefined（不算静默，不拿 0 冒充“刚干完”）
   */
  captainLoadOf(sheetId: string): CaptainLoad {
    const captain = this.ctx.nodesOf(sheetId).find((n) => n.kind === 'captain')
    if (captain === undefined) return { unreadReports: 0, openDelegations: 0, silenceSeconds: 0, level: 'ok' }
    const unread = this.agents.inboxSize === undefined ? 0 : (this.agents.inboxSize(refOf(captain)) ?? 0)
    const open = this.ctx.tasksOf(sheetId).filter((t) => t.delivery === 'waiting-lock' || t.delivery === 'delivered' || t.delivery === 'running').length
    let silence: number | undefined
    if (this.agents.status(refOf(captain)).running) silence = 0
    else {
      const last = this.lastTurnEndAt.get(captain.id)
      // 从没见过它干完一轮（比如刚重启、或它一直是冷的）：读不到就是 undefined，不编。
      if (last !== undefined) silence = Math.max(0, Math.floor((Date.parse(this.clock.now()) - last) / 1000))
    }
    return judgeCaptainLoad({ unreadReports: unread, openDelegations: open, silenceSeconds: silence })
  }

  /** 每张图纸队长的负荷，给母体（MotherView.captains）。 */
  captainLoads(): Array<CaptainLoad & { sheetId: string; name: string }> {
    return this.ctx.allSheets()
      .filter((s) => s.id !== MOTHER_ID)
      .map((s) => ({ sheetId: s.id, name: s.name, ...this.captainLoadOf(s.id) }))
  }

  /**
   * 队长的负荷变了：过线就记一条 captain.load、给母体队长发一条；不刷屏（§3.9）。
   * 报的是数字不是评价，怎么处置是母体队长的事。每次图纸有动静时调一遍，便宜的。
   */
  private async superviseCaptain(sheet: SheetRecord): Promise<void> {
    // 整段进图纸的队：判级、记 lastReported、记改动要在同一个队列条目里，
    // 不然两次状态事件并发会重复报。里面用的是 commitInQueue（已在队里）。
    await this.enqueue(sheet.id, async () => {
      const load = this.captainLoadOf(sheet.id)
      const last = this.loadReported.get(sheet.id)
      const now = Date.parse(this.clock.now())
      const verdict = shouldReport(load.level, last, now)
      if (verdict === 'quiet') return
      this.loadReported.set(sheet.id, { level: load.level, at: now })
      const captain = this.ctx.nodesOf(sheet.id).find((n) => n.kind === 'captain')
      const said = verdict === 'eased'
        ? say(named(captain?.name ?? '队长'), '缓过来了', sheet.name, `「${sheet.name}」的队长缓过来了`)
        : say(named(captain?.name ?? '队长'), '压不住了', sheet.name, describeCaptainLoad(sheet.name, load))
      // 记改动：流，不可撤销，进过程记录。
      // 节流靠内存里的 loadReported（上面）：重启后它是空的，仍过载的队长会再报一次——这是有意的，
      // 重启后母体队长该知道现状；改动流里留着以前报过的记录，但不拿它来去重。
      await this.commitInQueue(sheet, () => ({ kind: 'captain.load' as const, by: { kind: 'system' as const }, said, writes: [] }), false)
      // 过载和“缓解了”都要发给母体队长（§3.9“回到线下报一次‘缓解了’”）：它收到过“压不住了”，
      // 有权知道缓过来了——不然它会一直以为那队长还压着，可能白派个人去。
      // 给母体队长发一条。它在另一棵树里，宿主的 sendMessage 到不了，内核用自己的端口直接投递到它的会话。
      const mother = this.tryMotherCaptain()
      // 这位队长自己就是母体队长（§3.9 第 284 行、ADR-016 决定 5）：链子走到头了，它上面只有用户。
      // 不发给它自己——那条通知会落进被数的收件箱，越报越忙。它那张图纸标“需要你”是按数字算出来的
      //（project.ts），问用户是它自己的本事（它是树根）。这里只留一行过程记录。
      if (mother !== undefined && mother.id === captain?.id) {
        this.log.info(`kernel: the mother captain itself is ${verdict === 'eased' ? 'easing' : 'overloaded'} (${sheet.id}); no one above it to tell, its sheet is marked for the user`)
        return
      }
      if (mother?.sessionId === undefined) {
        this.log.error(`kernel: captain of "${sheet.id}" ${verdict === 'eased' ? 'eased' : 'is overloaded'} but the mother has no captain to tell: ${said.text}`)
        return
      }
      const text = verdict === 'eased'
        ? `${markerText({ kind: 'notice' })} [督察] 「${sheet.name}」的队长缓过来了。`
        : `${markerText({ kind: 'notice' })} [督察] ${describeCaptainLoad(sheet.name, load)} 可用 captain_load 工具看全貌。`
      try {
        await this.agents.send(refOf(mother), text, { kind: 'notice' })
      } catch (error) {
        // 账记了、人没通知到：要出声，不悄悄过去。
        this.log.error(`kernel: could not tell the mother captain about "${sheet.id}" (${verdict}): ${String(error)}`)
      }
    })
  }

  /** 母体图纸的队长是谁；找不到回 undefined、不抛。督察用：找不到母体队长该出声，但不该把状态事件带崩。 */
  private tryMotherCaptain(): NodeRecord | undefined {
    try {
      return this.motherCaptain()
    } catch {
      return undefined
    }
  }

  /**
   * 队长自己喊“我压不住了，卡在……”（escalate_load 工具）。同一条通道送到母体队长，不改账。
   * 喊的人自己就是母体队长时没有人可送（§3.9 第 284 行）：账照记，回 sent: false 并说清原因，让工具如实回话。
   */
  async escalateLoad(sessionId: string, reason: string): Promise<{ sent: boolean; because?: string }> {
    const node = this.nodeOf(sessionId)
    if (node === undefined || node.kind !== 'captain') return Promise.reject(new KernelError('unknown', '只有队长能喊压不住了', '跟队长说'))
    const sheet = this.store.sheets.get(node.sheetId)
    if (sheet === undefined) return Promise.reject(new KernelError('unknown', '这张图纸打不开了', '回到总目录再点一次'))
    const load = this.captainLoadOf(sheet.id)
    const said = say(named(node.name), '喊了压不住了', sheet.name, `${named(node.name)}说压不住了：${excerpt(reason)}`)
    await this.enqueue(sheet.id, () => this.commitInQueue(sheet, () => ({ kind: 'captain.load' as const, by: { kind: 'node' as const, id: node.id }, said, writes: [] }), false))
    const mother = this.tryMotherCaptain()
    if (mother?.sessionId === undefined) {
      this.log.error(`kernel: ${node.name} escalated load but the mother has no captain to tell: ${reason}`)
      return { sent: false }
    }
    // 喊的人就是母体队长：它上面只有用户，不送给它自己（§3.9 第 284 行）。账已经记在上面那一笔了。
    if (mother.id === node.id) {
      this.log.info(`kernel: the mother captain itself escalated load; no one above it to tell: ${reason}`)
      return { sent: false, because: '你自己就是母体队长，上面没有别的队长了。你的话记下了；请直接问用户。' }
    }
    await this.agents.send(refOf(mother), `${markerText({ kind: 'notice' })} [督察] ${named(node.name)}自己喊压不住了：${reason}。此刻${describeCaptainLoad(sheet.name, load)}`, { kind: 'notice' })
    return { sent: true }
  }

  /** 母体队长用：每张图纸队长的三个数（captain.load 工具的数据）。督察靠它，不靠转述。 */
  async captainLoadSheet(sessionId: string, sheetId?: string): Promise<Array<Record<string, unknown>>> {
    const node = this.nodeOf(sessionId)
    if (node === undefined) return Promise.reject(new KernelError('unknown', '你不是这张图纸上的队员', '跟队长说'))
    const isMotherCaptain = this.tryMotherCaptain()?.id === node.id
    if (!isMotherCaptain && node.kind !== 'captain') return Promise.reject(new KernelError('unknown', '只有队长能看负荷', '跟队长说'))
    // 母体队长看全貌；别的队长只看自己那张。只有母体队长自己那一行若已过线，才带一句提醒：上面只有用户了（§3.9 第 284 行）。
    // 普通队长过线不带——它上面还有母体队长，该走的是“喊压不住了”（escalateLoad）。
    const rows = isMotherCaptain ? this.captainLoads() : this.captainLoads().filter((r) => r.sheetId === node.sheetId)
    return rows.filter((r) => sheetId === undefined || r.sheetId === sheetId).map((r) => ({
      sheetId: r.sheetId, name: r.name, unreadReports: r.unreadReports, openDelegations: r.openDelegations,
      silenceSeconds: r.silenceSeconds, level: r.level,
      ...(isMotherCaptain && r.sheetId === node.sheetId && r.level === 'over' ? { note: '你自己就是母体队长，压不住时直接问用户。' } : {}),
      waiting: this.ctx.tasksOf(r.sheetId).filter((t) => t.delivery === 'waiting-lock').map((t) => ({ task: t.title, who: named(this.store.nodes.get(t.assignee)?.name ?? '一位队员'), for: t.waitingFor?.holderName ?? '', position: t.waitingFor?.position ?? 0 })),
      locks: [...heldIndex(this.ctx.tasksOf(r.sheetId)).entries()].map(([key, holder]) => ({ lock: key, heldBy: named(this.store.nodes.get(holder.assignee)?.name ?? '一位队员') })),
    }))
  }

  // ================================================================
  // 试一次（negotiation-runtime §2.1）
  // ================================================================

  /**
   * 递给队长的那句话，照 §2.1 的原文。没有提要求就说“没有”，不替用户编一句。
   * 样例（“样例：<...>”）要等附件那条做了才有来源，现在不编。
   */
  private runPrompt(sheet: SheetRecord, input: string): string {
    return `开始一轮。图纸：${sheet.name}。用户的要求：${input === '' ? '（这次没提具体要求，照这张图纸的目的来）' : input}。`
  }

  /**
   * 上一轮还没收尾吗？= 图纸上记着一轮，而且队长还在为它干活，或者还有活派出去没收回。
   * 队长把活都收回了、也没人在干活，就算收尾了——哪怕还没记 run.finished（那一笔是另一块）。
   *
   * 边界待 Daedalus 定（W119）；要改成“接着上一轮再嘱咐一句”，只动这里和 run.start 里那一处判断。
   */
  private runInProgress(sheet: SheetRecord): boolean {
    if (sheet.run === undefined) return false
    // 刚下、队长还没为它干完过一轮：当然在跑。少了这一条，点完到宿主报 running 之间那一小会儿按钮还是亮的，
    // 再点一下就给队长发第二句“开始一轮”。
    if (this.runJustStarted(sheet)) return true
    const nodes = this.ctx.nodesOf(sheet.id)
    const anyoneWorking = nodes.some((n) => this.agents.status(refOf(n)).running)
    const openTasks = this.ctx.tasksOf(sheet.id).some((t) => t.delivery === 'waiting-lock' || t.delivery === 'delivered' || t.delivery === 'running')
    const openNegotiations = this.ctx.negotiationsOf(sheet.id).some((n) => n.status === 'open' || n.status === 'escalated')
    return anyoneWorking || openTasks || openNegotiations
  }

  /** 现在能不能点“试一次”。不能的时候界面要暗掉，而且暗的理由要和内核拒绝的理由是同一个。 */
  canRunOf(sheet: SheetRecord): boolean {
    // 队长身上带着“没有可用的 AI”的标记（W284）不暗掉这一位：暗了，用户照第二句配好模型之后就没法“再试一次”，
    // 标记也就没人来清（它只在队长被叫活时清）。不暗：按下去，话送不到就回标记上那两句（送不到一个字不记）；配好了，这一下正好把队长叫活。
    if (sheet.id === MOTHER_ID || sheet.assembling || sheet.paused) return false
    // 队长此刻够不着（接上来的 Bot 找不到它现在的对话，A3）：开始的话送不到，内核会拒（run.start）——
    // 按钮跟着暗，暗的理由和内核拒绝的理由是同一个。
    const captain = this.ctx.nodesOf(sheet.id).find((n) => n.kind === 'captain' && n.departedAt === undefined)
    if (captain !== undefined && this.lostOf(captain) !== undefined) return false
    if (sheet.run === undefined) return true
    return !this.runInProgress(sheet)
  }

  /**
   * 这一轮刚下、队长还没为它干完过一轮。按事实算不按时间：队长干完一轮（宿主报不忙）之后就不算了。
   * 重启后“干完过没有”的记录是空的，这里回 true——如实的：重启后它确实还没为这一轮动过；跑得久的由保底时限收口。
   * 没有队长、或图纸停着的时候不算（那两种情况各有各的状态）。
   */
  runJustStarted(sheet: SheetRecord): boolean {
    if (sheet.run === undefined || sheet.paused) return false
    const captain = this.ctx.nodesOf(sheet.id).find((n) => n.kind === 'captain' && n.departedAt === undefined)
    if (captain === undefined) return false
    // 保底：过了时限宿主还没报过队长干完一轮，就不再算“刚下”。不然宿主不报，按钮就永远暗着。
    if (Date.parse(this.clock.now()) - Date.parse(sheet.run.startedAt) >= RUN_START_GRACE_MS) return false
    return this.turnEndedIn.get(captain.id) !== sheet.run.id
  }

  private nextAccent(sheetId: string): Accent {
    const used = new Set(this.ctx.nodesOf(sheetId).map((n) => n.accent))
    for (const accent of [1, 2, 3, 4, 0] as Accent[]) if (!used.has(accent)) return accent
    return (this.ctx.nodesOf(sheetId).length % 5) as Accent
  }
}

/** 队员默认会用的本事（hypergraph-model §2.8）。 */
const DEFAULT_TOOLS = ['fs.read', 'fs.write', 'web.search', 'web.fetch', 'skill.use', 'file.deliver']

/** 每张图纸从母体继承的三个圈（hypergraph-model §2.8）。 */
const INHERITED: Array<{ key: 'llm' | 'canvas' | 'toolbox'; name: string; gives: string; accent: Accent; inset: number }> = [
  { key: 'canvas', name: '画布', gives: '活在图纸上：被看见、被点到、接批注、可撤销', accent: 1, inset: 24 },
  { key: 'llm', name: '大模型管理', gives: '会想：用哪个 AI、用多聪明、最多商量几轮、花了多少记着账', accent: 0, inset: 12 },
  { key: 'toolbox', name: '工具箱', gives: '会动手：读文件、写文件、上网查、读网页、用工作台自带的技能、交出一份文件', accent: 2, inset: 0 },
]

export { KernelError, notDone }
