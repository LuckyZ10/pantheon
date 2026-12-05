/**
 * 内核和外面世界之间的几个口子。内核自己不发消息、不看时钟、不写日志，
 * 都从这里出去；DSH 适配层把它们接到宿主上，测试给假的。
 * （ADR-001：内核的接口用“端口”表达。）
 */
import type { NodeRecord } from './model.ts'

export type NodeKind = NodeRecord['kind']

/** 内核眼里的一个队员：够发消息、够认人就行。 */
export interface NodeRef {
  sheetId: string
  nodeId: string
  sessionId?: string
  kind: NodeKind
  name: string
  /** 工作目录（生它的时候用）。 */
  cwd?: string
  /**
   * 这位队员接的是一位 Bot 本人（「七位接上图纸」步 2）。有它，上面的 sessionId 只是「上次见到它住在哪」——
   * Bot 的对话会换段，换了的旧段送话不报错、却没人看得到。适配层送话、读对话之前先问 DS Bot 的名单它此刻住在哪。
   * 内核只把它原样带出去（refOf），自己一处都不读。
   */
  botId?: string
}

/** 给队员的话开头带的记号（contracts.md 第 10 节）。队员回报时带同一个编号。 */
export type Marker =
  | { kind: 'talk' }
  | { kind: 'annotation'; id: string }
  | { kind: 'negotiation'; id: string; round: number }
  | { kind: 'cognition'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'handover' }
  | { kind: 'notice' }

/** 把记号写成开头的那几个字。 */
export function markerText(marker: Marker): string {
  switch (marker.kind) {
    case 'talk': return '[对话]'
    case 'annotation': return `[批注 #${marker.id}]`
    case 'negotiation': return `[商量 #${marker.id} 第 ${marker.round} 轮]`
    case 'cognition': return `[理解更新 #${marker.id}]`
    case 'task': return `[任务单 #${marker.id}]`
    case 'handover': return '[交来]'
    case 'notice': return '[通知]'
  }
}

/** 对话里的一条。`seq` 是它在会话日志里的位置，用来翻更早的。 */
export interface ConversationMessage {
  id: string
  by: 'user' | 'node' | 'system'
  text: string
  at: string
  seq?: number
}

export interface AgentStatus {
  /** 现在是不是活的（在宿主里挂着）。重启之后都是冷的，要用时再叫醒。 */
  live: boolean
  /** 在不在干活。 */
  running: boolean
  /**
   * 这位队员此刻够不着，这两句说怎么回事（人话，图上原样给用户看：名牌只用第一句；说话、开始被拒时的回执两句都给）。
   * 有它＝图上画成“需要你”，不画成“在商量 / 在改 / 在干活 / 等着接活”——它什么都收不到，画成在忙就是骗人。
   * live、running 都按 false 看。
   * 今天只有接上来的 Bot 会这样：找不到它此刻住在哪段对话。冷着不算够不着（冷着叫得醒）。
   */
  unreachable?: { message: string; whatYouCanDo?: string }
  /**
   * 这位不是“找不到”，是“还没出生、出生被搁下了”（它的队长是接上来的 Bot、出生那一刻够不着，没人派它出来）。
   * 图上照旧画成“需要你”、名牌写 unreachable 那两句——可底栏不和“找不到”混在一起数：照着“找不到”去对话列表里
   * 找一位没出生的队员，是找不到的。一定和 unreachable 一起给。
   */
  held?: true
  /**
   * 接上来的队员（Bot 本人）身上，万神殿给它的工具没挂全（「七位接上图纸」步 2；Hermes 12-04 定：出声，但放行——
   * 这位 Bot 是用户自己的，不能因为万神殿的工具挂不上，就让它叫不醒）。这两句说怎么回事，图上原样给用户看。
   * 有它＝图上画成“需要你”；**可 live、running 照实报**——它够得着、收得到话、它本人照常能说，只是图上的活它接不了。
   * 和 unreachable 不是一回事，不同时给：够不着的时候只说够不着（那是要紧的）。
   */
  toolsIncomplete?: { message: string; whatYouCanDo?: string }
}

/** 适配层交来的、能照着做的两句：宿主里没有可用的 AI（出生前被拒、冷队长叫不醒、活着的队员一发请求就撞「没有模型」都是它）。 */
export interface AgentRefusal {
  message: string
  whatYouCanDo?: string
}

/** 宿主那边的队员。 */
export interface AgentPort {
  /** 把一句话送到这位队员的会话里（记一条用户说的话），叫它接话。回这条话的编号。 */
  send(node: NodeRef, text: string, marker: Marker): Promise<{ messageId: string }>
  /** 这位队员现在的样子。 */
  status(node: NodeRef): AgentStatus
  /** 这位队员最近的对话，按时间从旧到新。 */
  conversation(node: NodeRef, opts?: { limit?: number; beforeSeq?: number }): Promise<ConversationMessage[]>
  /** 队员那边有动静。 */
  events: {
    /** 会话里多了一条话（用户说的、它说的）。 */
    onMessage(listener: (sessionId: string, message: ConversationMessage) => void): () => void
    /** 开始干活 / 干完了。 */
    onStatus(listener: (sessionId: string, status: AgentStatus) => void): () => void
    /**
     * 遇到一个问题（人话一句，不给用户看的真话自己留着）。第三样有，就是“没有可用的 AI”那一类：
     * 两句都是定稿的整句，内核照原样放到图纸页头下。
     */
    onError(listener: (sessionId: string, problem: string, refusal?: AgentRefusal) => void): () => void
    /** 这位队员从冷着被叫活了（适配层叫的）。它身上“出过错”的标记到此为止。 */
    onReady?(listener: (sessionId: string) => void): () => void
  }
  /** 宿主现在有的本事（逻辑名）。没有的，图上标“缺”。 */
  availableTools(): Promise<string[]>
  /** 宿主自带的 skill。母体第一次启动时扫一遍。 */
  listSkills(): Promise<Array<{ id: string; name: string; description: string }>>
  /** 生一位队员：在宿主里建它的会话，把它的要求（charter）当第一条话交给它。没有这个本事就不给。 */
  spawn?(node: NodeRef, parent: NodeRef | undefined, charter: string): Promise<{ sessionId: string }>
  /**
   * 在场名额：宿主一棵树里同时活着的队员上限（hypergraph-model §2.10 第 5 条）。
   * 读不到就回 undefined——内核据此不排 capacity 锁，不拿假数字冒充上限。
   */
  capacity?(): number | undefined
  /**
   * 这位队员的收件箱里此刻躺着几条没处理的（negotiation-runtime §3.9 的 unreadReports）。
   * 直接读活的收件箱，不另存、不重放——存一份就会和真相打架。读不到回 undefined。
   */
  inboxSize?(node: NodeRef): number | undefined
}

export interface ClockPort {
  /** 现在，ISO 时间。 */
  now(): string
  /**
   * 过了 ms 毫秒响一次，返回“别响了”的办法。不给就用宿主的（不拖住进程退出）。
   * 内核里凡是“到点要自己做点什么”的都走这里，多久照 now() 算——
   * 测试把 now 和它一起拨快，就不用等真的过去。
   */
  after?(ms: number, ring: () => void): () => void
}

export interface LoggerPort {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

/** 一个什么都没有的队员口子：队员都是纸上的，发了也没人收。测试和“还没接宿主”时用。 */
export function createSilentAgents(): AgentPort {
  const noop = (): void => {}
  return {
    async send() { return { messageId: '' } },
    status() { return { live: false, running: false } },
    async conversation() { return [] },
    events: { onMessage: () => noop, onStatus: () => noop, onError: () => noop },
    async availableTools() { return [] },
    async listSkills() { return [] },
    async spawn() { throw new KernelError('assembling', '现在没法让队员上岗', '过一会儿再试') },
  }
}

/** 内核没做成一件事时抛它。三样都是人话，宿主原样交给界面。 */
export class KernelError extends Error {
  readonly code: 'not-connected' | 'edge-missing' | 'node-busy' | 'budget-exhausted' | 'needs-you' | 'locked' | 'conflict' | 'assembling' | 'unknown'
  readonly whatYouCanDo?: string
  constructor(code: KernelError['code'], message: string, whatYouCanDo?: string) {
    super(message)
    this.name = 'KernelError'
    this.code = code
    this.whatYouCanDo = whatYouCanDo
  }
}

export const notDone = (): KernelError => new KernelError('unknown', '这一步还没做好', '过一会儿再试')
