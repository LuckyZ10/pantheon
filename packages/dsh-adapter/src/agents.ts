/**
 * 队员的口子接到宿主上（ADR-001 的 Port：派出队员 / 发消息 / 看状态 / 读对话）。
 *
 * 队员在宿主里是两种 agent：队长是树根（`ctx.agents.create`，一个持久会话）；队员是队长派出来的孩子
 * （`ctx.subagents.startActivation`，provider `spawn`）。发消息：
 *   - 活着的：直接 `agent.followup(一条用户说的话)`——会话日志里记一条 UserMessage（ADR-012）；
 *   - 冷的队长：先 `ctx.agents.resume`（带着路线兜底）再发。它现在没有可用的 AI 就不叫醒，回那两句，事情记在它身上（W284 的 B）；
 *   - 冷的队员：先把它的队长叫活——宿主的规矩，子代理树根不活着就不收给孩子的话——再 `ctx.subagents.prompt`
 *     捎话（以用户的身份，原文和回执编号由宿主落进子会话）。
 * 队员做完一轮就冷下来，是 DSH 的规矩；要用时再叫。
 *
 * 接上来的队员（NodeRef 带 botId：图纸上的这位就是一位 Bot 本人，「七位接上图纸」步 2）另算：档案上的会话编号只是
 * 「上次见到它住在哪」。送话、读对话、看状态，都先问 DS Bot 的名单它此刻住在哪（每次现问），拿到了才动；
 * 问不到就拒、就画成够不着——**不退回档案上的旧编号，也不退回 Bot 编号本身**。送话和叫活走宿主的会话控制器。
 *
 * 路线（provider + model）只从 routeOf() 出：配置里的 modelRoute ＞ 宿主默认（活的取值器）；两样都没有，出生前就拒。
 * 显式配的那条两处都带：出生时在 setup 里记进会话，恢复时当兜底再带一次。只活在 agent 对象里不够——
 * 队长一步模型都没跑过就关了宿主，落盘的状态里就没有路线，下次恢复永远跑不起来，还会把送到的话吃掉。
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { KernelError, type AgentPort, type AgentRefusal, type AgentStatus, type ConversationMessage, type LoggerPort, type NodeRef } from '../../core/src/index.ts'
import type { DshAgent, DshContentBlock, DshContext, DshMessage, DshSessionEvent } from './dsh.ts'
import { ATTACHED_CAPTAIN_UNREACHABLE, BIRTH_HELD, BIRTH_REFUSED, attachedUnreachable } from './phrases.ts'
import type { ToolsIncomplete } from './tools.ts'

/** 本事的逻辑名 → 宿主里实际注册的工具名（hypergraph-model §5：逻辑名和实际名要对一遍，缺的标“缺”）。 */
const LOGICAL_TOOLS: Record<string, readonly string[]> = {
  'fs.read': ['read', 'read_file'],
  'fs.write': ['write', 'edit', 'create', 'str_replace_editor', 'write_file', 'edit_file'],
  'web.search': ['web_search'],
  'web.fetch': ['web_fetch'],
  'skill.use': ['skill'],
  'file.deliver': ['present_file', 'present'],
}

const textOf = (content: readonly DshContentBlock[]): string =>
  content.filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text ?? '').join('\n').trim()

const isoOf = (time: number): string => new Date(time < 1e12 ? time * 1000 : time).toISOString()

/** 宿主扔出来的错，连它的 code 一起写成一行（宿主的 RemoteError 把 code 单独放一个字段，message 里没有）。 */
const rawOf = (error: unknown): string => error instanceof Error ? `${error.message} ${String((error as { code?: unknown }).code ?? '')}` : String(error)

/** 宿主在真要发请求时才说“没有模型”（provider 或 model 是空的）。这是一类能照着做的错：第二句有定稿的。 */
const hasNoModel = (raw: string): boolean => /has no provider\/model/i.test(raw)

/**
 * 冷着的队员叫不醒时对用户说的两句（宿主拒收给孩子的话：树根叫不活、这棵树正在收拢、在场名额满了、会话读不了）。
 * 接上来的 Bot「名单说住在这段、宿主却叫不醒」时也说这两句（步 2 · A2：叫不醒照冷队员那两句翻）。
 */
const MEMBER_ASLEEP = { message: '这位队员现在叫不醒，这句话没送到', whatYouCanDo: '过一会儿再说一次；还不行就先跟队长说' } as const

/** 宿主的真话（英文、错误码）不给用户看；这里只挑认得的几种说成人话，真话进过程记录。 */
export function humanProblem(error: unknown): string {
  const raw = rawOf(error)
  // “没有模型”这条排在最前面：它下面那条“授权”是给真 401/403、没填 API key 的，
  // “没配模型”和“授权没配好”不是一回事，用户照着“授权”那句去找是找不到的。
  if (hasNoModel(raw)) return BIRTH_REFUSED.message
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|fetch failed|network/i.test(raw)) return '连不上 AI'
  if (/\b(401|403)\b|unauthorized|api.?key|credential/i.test(raw)) return 'AI 的授权还没配好'
  if (/quota|rate limit|429/i.test(raw)) return 'AI 那边忙，等一会儿'
  if (/context|too long|maximum/i.test(raw)) return '要它读的东西太多了'
  return '干到一半卡住了'
}

/** 一条会话事件变成对话里的一条；不是说话的（工具、思考、系统注入）不要。 */
function toMessage(event: DshSessionEvent): ConversationMessage | undefined {
  if (event.type === 'user/message') {
    const message = event.data as DshMessage
    // 宿主自己往会话里塞的“上下文”也是 user 角色，不是人说的；只认来源是用户的。
    if (message.source?.kind !== 'user') return undefined
    const text = textOf(message.content)
    return text === '' ? undefined : { id: message.id, by: 'user', text, at: isoOf(event.time), seq: event.seq }
  }
  if (event.type === 'assistant/message') {
    const message = (event.data as { message: DshMessage }).message
    const text = textOf(message.content)
    return text === '' ? undefined : { id: message.id, by: 'node', text, at: isoOf(event.time), seq: event.seq }
  }
  return undefined
}

export interface DshAgentsOptions {
  ctx: DshContext
  log: LoggerPort
  /** 树根的会话编号 → 它是哪张图纸的队长（叫醒冷队员时要知道树根是谁）。 */
  rootOfChild?: (child: NodeRef) => NodeRef | undefined
  /** 刚保留、还没写进档案的会话编号 → 队员编号。agent/created 比档案先到，先在这里认。 */
  pending?: Map<string, string>
  /**
   * 配置里给这支队显式指定的 AI 路线（modelRoute）：每一位队员都用它，也是队长出生时记进会话的那条。
   * 不配就用宿主默认（DeepSeek Harness「设置 → 模型」里选的那个）。宿主不会替我们造的 agent 配它的默认模型
   * （它的默认模型只给自己网页入口和 headless 建的会话读），所以 routeOf() 自己读、给宿主一份活的取值器。
   * 两样都没有，出生前就拒。
   */
  agentOptions?: { readonly provider: string; readonly model: string }
  /**
   * DS Bot 的名单：「这位 Bot 此刻住在哪个会话」（「七位接上图纸」步 2 · A2）。每次用都现问，不存。
   * 不给 ＝ 没装 DS Bot 的宿主 ＝ 带 botId 的队员一律够不着（今天没有一位队员带 botId，这条路没人走）。
   */
  botSession?: (botId: string) => string | undefined
  /**
   * 查到一位接上来的队员此刻住在哪、而档案上还没记会话（搬进来那天名单不知道它在哪）：让内核记上（A3）。
   * 内核那些「出生了没有」的旧判断认的就是档案——记上了它才算出生了，不用重启插件。回的承诺落定＝记上了。
   * 不给 ＝ 不记。
   */
  noteLocated?: (nodeId: string, sessionId: string) => Promise<void>
  /**
   * 出生被搁下的队员（A3；team.ts 的 bootstrapTeam 往里记，这里的 status 读）：要队长派出来，队长却是接上来的 Bot、
   * 出生那一刻够不着。同一个集合两边共用：调用方造一个，交给这里，也交给 bootstrapTeam。不给 ＝ 没有谁被搁下。
   */
  heldBirths?: Set<string>
  /**
   * 接上来的队员身上工具没挂全的账（tools.ts 的 MemberToolFailures：挂工具的往里记、挂上了划掉）。这里只读：status 报给内核，
   * 图上才画得出“需要你”。调用方造一个，交给这里，也交给挂工具的。不给 ＝ 不报。
   */
  toolFailures?: { get(nodeId: string): ToolsIncomplete | undefined }
  /** 调试时把宿主里的原始错误写到控制台（人话仍然只给界面）。 */
  debug?: boolean
}

/**
 * 适配层说「这位接上来的 Bot 此刻够不着」时挂在错上的两个 code：名单不知道它住在哪（unlocated）、名单知道、宿主却叫不醒那段
 * （unreachable）。调用方按 code 分辨、决定对用户怎么说；bootstrapTeam 拿它认“队长够不着、队员生不了”（team.ts）。
 */
export const UNREACHABLE_CODE = {
  /** 名单不知道这位 Bot 此刻住在哪。 */
  unlocated: 'pantheon/attached-unlocated',
  /** 名单知道它住在哪段，宿主却叫不醒那段。 */
  unreachable: 'pantheon/attached-unreachable',
} as const
/** 这个错是不是适配层说的「这位接上来的 Bot 此刻够不着」（code 是上面两个之一）。 */
export const isUnreachableCode = (code: unknown): boolean => typeof code === 'string' && (Object.values(UNREACHABLE_CODE) as string[]).includes(code)

/** createDshAgents 回的东西：队员口子，外加一件只给适配层入口用的事。 */
export interface DshAgents extends AgentPort {
  /** 启动时核一遍冷着的队长还叫不叫得醒（W284 的 B，见 createDshAgents 里的说明）。 */
  checkColdCaptains(captains: readonly NodeRef[], closing?: () => boolean): Promise<void>
}

export function createDshAgents(options: DshAgentsOptions): DshAgents {
  const { ctx, log } = options
  const never = new AbortController()
  const timeout = (ms: number): AbortSignal => AbortSignal.timeout(ms)

  const registry = (): NonNullable<DshContext['agents']> => {
    const agents = ctx.get('agents') as DshContext['agents'] | undefined
    if (agents === undefined) throw new Error('this host has no agent registry (dsh-agent)')
    return agents
  }
  const subagents = (): NonNullable<DshContext['subagents']> => {
    const value = ctx.get('subagents') as DshContext['subagents'] | undefined
    if (value === undefined) throw new Error('this host has no subagent runtime (dsh-subagent)')
    return value
  }

  /**
   * 宿主默认模型服务的最小形状（dsh-agent-default-model/src/index.ts：AgentDefaultModelConfig.currentSelection()）。
   * 字段按“可缺”看：它的配置引用对「没给」回的是 undefined，不是空串、也不抛
   * （cosmokit volatile.ts:10「including undefined for an absent value」）。照 string 写就会被类型骗过去。
   */
  type HostModelSelection = { readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string }
  /** 给宿主的路线：provider、model 一定有（出生前就判过）。 */
  type ModelSelection = { readonly provider: string; readonly model: string; readonly reasoningEffort?: string }
  /** 宿主的默认模型服务（dsh-agent-default-model）。可选读：不进 inject，没有它插件照样装得上。 */
  const hostDefaultModel = (): { currentSelection(): HostModelSelection } | undefined =>
    ctx.get('agentDefaultModel') as { currentSelection(): HostModelSelection } | undefined

  /** 一个字段算“有”：是字符串、去掉空格后不空。undefined、null、空串、空格、别的类型都算没有。 */
  const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

  /**
   * 宿主此刻的默认模型是不是空的（它自己发请求前就是这么判的：provider 或 model 为空 = 没有模型）。
   * 服务回不了、回了个缺字段的，都算空——不能在这上面炸：一炸就成了“别的错”，插件起不来。
   */
  const blankHostSelection = (defaults: { currentSelection(): HostModelSelection }): boolean => {
    let selection: HostModelSelection | undefined
    try {
      selection = defaults.currentSelection()
    } catch {
      return true
    }
    return selection === undefined || typeof selection !== 'object' || !filled(selection.provider) || !filled(selection.model)
  }

  /**
   * 这支队用哪条 AI 路线，只从这里出（W242 定：显式 modelRoute 为主，宿主默认只兜底）：
   *   1. 配了 modelRoute，就用它——固定的一条，以后不跟着宿主变；
   *   2. 没配，宿主有默认模型，就用宿主默认——给的是**活的取值器**（照宿主给自己配的 agent 的做法，
   *      session-controller agent.ts:453–461）：每次发请求都现问宿主，所以你在「设置 → 模型」里换了，队员跟着换；
   *   3. 两样都没有，回 undefined——调用方在出生前就拒，不在宿主里建会话。
   * 第 3 条不缓存：每次出生都现问。上一回被拒的队伍，配好模型、把插件关掉再打开，这一回就过得去。
   */
  const routeOf = (): ModelSelection | undefined => {
    if (options.agentOptions !== undefined) return options.agentOptions
    const defaults = hostDefaultModel()
    if (defaults === undefined || blankHostSelection(defaults)) return undefined
    // 出生这一刻两样都有才走到这里。取值器是活的：用户后来在宿主里换了一个，读出来的就是新的。
    // 用户后来把它清掉了（理论上界面上不让，可挡不住配置文件被改）：读到空就当没有，不让 undefined 混进宿主的路线里。
    const live = (): ModelSelection | undefined => {
      const now = defaults.currentSelection()
      return filled(now.provider) && filled(now.model) ? { provider: now.provider, model: now.model, reasoningEffort: now.reasoningEffort } : undefined
    }
    return {
      get provider() { return live()?.provider ?? '' },
      get model() { return live()?.model ?? '' },
      get reasoningEffort() { return live()?.reasoningEffort },
    }
  }

  /**
   * 把配好的路线记进这位队长的会话。照宿主给自己配的 agent 的做法（agent-loop index.ts applyConfiguredRoute），
   * 但只补空、不顶替：会话里记着别的路线（比如后来换过）就原样留着。没配路线、或这位 agent 没有 model（测试的占位）就什么都不做。
   * 出生时（会话是新的）和恢复时会话里没记过路线，这两种 current() 给的就是 options 兜底的那条，于是记进去；
   * 记过别的，current() 给的是记下的那条，对不上就不动。
   *
   * 只记显式配的那条（options.agentOptions）。用的是宿主默认时不记：那是一条活的取值器，照宿主给网页入口会话的规矩——
   * 会话里没记下选择、也没发过请求的，跟着默认变；发过请求的，宿主自己把用过的那条记在会话里（lastUsed）。
   */
  const recordRoute = (_agentCtx: DshContext, agent: DshAgent): void => {
    const route = options.agentOptions
    if (route === undefined || agent.model === undefined) return
    const previous = agent.model.current()
    if (previous !== undefined && (previous.provider !== route.provider || previous.model !== route.model)) return
    agent.model.select({ provider: route.provider, model: route.model, ...(previous?.reasoningEffort === undefined ? {} : { reasoningEffort: previous.reasoningEffort }) })
  }

  /** 宿主的会话控制器（dsh-api-session-controller，src/index.ts:179 登记的名字就是 sessionController）：按会话编号找到这位 agent，冷着的它自己叫活。可选读、不进 inject。 */
  interface HostSessionController {
    resolveAgent(sessionId: string): Promise<{ agent: DshAgent } | { error: { code?: string; message?: string } }>
  }

  /**
   * 接上来的队员（带 botId：图纸上的这位就是一位 Bot 本人）此刻住在哪个会话。**每次都现问名单。**
   *
   * 为什么不用档案上的会话编号：Bot 的对话会换段（压缩一次换一个），档案上的只是「上次见到它住在哪」。
   * 往旧段送话不报错、有回执、聊天窗里却什么都没有（Theseus 在真宿主上验过）——所以查不到就是查不到，
   * 绝不退回档案上的旧编号，也绝不退回 Bot 编号本身（Hermes 定）。名单把 Bot 编号本身当答案的那种兜底，
   * 读名单那一层已经当查不到处理了（roster.ts）。
   *
   * 回 undefined ＝ 不知道它此刻在哪。调用方各自出声：status 回 unreachable、send 拒并记日志、读对话回空。
   */
  const whereLives = (node: NodeRef): string | undefined => (node.botId === undefined ? undefined : options.botSession?.(node.botId))

  /** 接上来的队员够不着时说的那两句：队长点名「队长」，别的队员点名它自己（phrases.ts；字是 Athena 07 的 H 节）。 */
  const unreachableOf = (node: NodeRef) => (node.kind === 'captain' ? ATTACHED_CAPTAIN_UNREACHABLE : attachedUnreachable(node.name))

  /**
   * 查到了它此刻住在哪、档案上却还没记会话：让内核记上（只补空，不改已经记着的——那是“上次见到它住在哪”，不在这儿动）。
   * 名单后来对上了（比如用户刚在对话列表里把这位 Bot 点开了一次），下一次看图纸就走到这里，它自己恢复，不用重启插件。
   *
   * 画一次图纸会问同一位好几下（名牌、底栏、总目录各算一遍）：记上一回还没落定时不重复递。记不成（内核那边拒了）
   * 下一回再看图纸会再递——记不上就一直出声，不悄悄算出生了。
   */
  const noting = new Set<string>()
  const noteLocated = (node: NodeRef, now: string): void => {
    if (node.sessionId !== undefined || options.noteLocated === undefined || noting.has(node.nodeId)) return
    noting.add(node.nodeId)
    void options.noteLocated(node.nodeId, now).catch(() => {}).finally(() => { noting.delete(node.nodeId) })
  }

  /**
   * 出生被搁下的队员，它的队长此刻够不够不着。只认一种够不着：队长是接上来的 Bot、名单不知道它住在哪
   * （和下面 status 对队长的判断同一条规矩——那边改了，这边也要改）。别的情况（队长找得到、只是冷着）算够得着。
   */
  const captainLostOf = (child: NodeRef): boolean => {
    const captain = options.rootOfChild?.(child)
    return captain !== undefined && captain.botId !== undefined && whereLives(captain) === undefined
  }

  /**
   * 让宿主按当前会话找到一位接上来的 Bot；冷着的宿主自己叫活——和用户在对话列表里点开它是同一条路
   * （DS Bot 自己送话也走这条：src/host/delivery.js 的 resolveAgent）。
   *
   * 找不到不在这里翻人话：抛一个带 code 的错，宿主的真话（code、message）在里面，由调用方决定对用户怎么说、怎么记。
   */
  const wakeAttached = async (sessionId: string, who: string): Promise<DshAgent> => {
    const controller = ctx.get('sessionController') as HostSessionController | undefined
    if (controller === undefined) {
      throw Object.assign(new Error('this host has no session controller (dsh-api-session-controller); cannot reach an attached bot'), { code: 'pantheon/no-session-controller', who })
    }
    const found = await controller.resolveAgent(sessionId)
    if ('agent' in found) return found.agent
    const error = found.error as { code?: string; message?: string }
    throw Object.assign(new Error(`attached bot session ${sessionId} (${who}) could not be reached [${String(error.code)}]: ${String(error.message)}`), { code: UNREACHABLE_CODE.unreachable, hostCode: error.code })
  }

  /** 正在叫醒的树根：会话编号 → 那一次恢复。同一队长同时在叫的共用这一回（宿主对同一会话恢复两回会打架）。 */
  const waking = new Map<string, Promise<DshAgent>>()

  /** 内核挂上来的监听器（start() 时经 events.onError / onReady 挂的）。冷队长叫不醒时也走出错那一条：让内核把这件事记在它身上。 */
  let errorListener: ((sessionId: string, problem: string, refusal?: AgentRefusal) => void) | undefined
  let readyListener: ((sessionId: string) => void) | undefined

  /**
   * 刚因为“没有可用的 AI”拒过的队长（会话编号）。宿主默认还是空的、它的会话也动不了——再叫是同一个结果：
   * 直接回那两句，不再去宿主里走一遍恢复（每走一遍都从盘上读一回会话）。宿主默认有了，或者它叫活了，就从这里拿掉。
   */
  const refusedRoots = new Set<string>()

  /** 冷队长现在没有可用的 AI：告诉内核（走“队员出错”那条路）、留一行日志、抛那两句。 */
  const refuseRoot = (sessionId: string, why: string): KernelError => {
    refusedRoots.add(sessionId)
    errorListener?.(sessionId, BIRTH_REFUSED.message, { message: BIRTH_REFUSED.message, whatYouCanDo: BIRTH_REFUSED.whatYouCanDo })
    log.warn(`pantheon: root agent ${sessionId} has no usable AI; not woken (for ${why})`)
    return new KernelError('needs-you', BIRTH_REFUSED.message, BIRTH_REFUSED.whatYouCanDo)
  }

  /**
   * 把一位树根（队长）叫活：活着就原样给，冷着就恢复——带着路线兜底，和出生时那条记路线的 setup。`why` 只进日志。
   * 叫不醒分两种，出声的地方不一样：
   *   - 没有可用的 AI（会话里没记过路线、宿主默认也空）：不叫醒，回那两句，事情经错误监听器记在这位队长身上（W284 的 B）；
   *   - 别的错（会话读不了……）：照旧写错误日志、原样往上抛。
   *
   * 队长是接上来的 Bot 时（NodeRef 带 botId）另走一条，上面那两步都不经过：它此刻住在哪要现问名单，叫活交给宿主的会话控制器。
   * 不能走下面的 agents.resume——那会拿档案上的旧编号，把一段已经翻篇的对话叫成树根，之后给队员捎的话全挂在旧段上。
   * 这一条里也没有“没有可用的 AI 就拒”：接上来的 Bot 用它自己的模型，不走这儿配的路线。够不着照旧抛带 code 的错（调用方按 code 说话）。
   */
  const ensureRootLive = (node: NodeRef, why: string): Promise<DshAgent> => {
    if (node.botId !== undefined) {
      const now = whereLives(node)
      if (now === undefined) {
        return Promise.reject(Object.assign(new Error(`could not tell where attached bot ${node.botId} (${node.name} on ${node.sheetId}) lives now`), { code: UNREACHABLE_CODE.unlocated }))
      }
      noteLocated(node, now)
      const cold = registry().get(now) === undefined
      return wakeAttached(now, node.name).then((agent) => {
        if (cold) log.info(`pantheon: woke attached root agent ${now} (for ${why})`)
        return agent
      })
    }
    const sessionId = node.sessionId
    if (sessionId === undefined) return Promise.reject(new Error('root agent has no session yet'))
    const agents = registry()
    const live = agents.get(sessionId)
    if (live !== undefined) return Promise.resolve(live)
    const inflight = waking.get(sessionId)
    if (inflight !== undefined) return inflight
    // 刚拒过、宿主默认还是空的：同一个结果，不再叫。
    if (refusedRoots.has(sessionId) && routeOf() === undefined) return Promise.reject(refuseRoot(sessionId, why))
    // 这一回是不是我拒的（setup 里判的）。是：换成能照着做的两句往上抛，不记成内部错误。
    let refused = false
    const started = (async () => {
      try {
        if (ctx.get('sessionPersistence') === undefined) throw new Error('session persistence is not ready')
        // 路线和出生时同一条规矩出（routeOf：显式 modelRoute ＞ 宿主默认）。此刻两样都没有也照旧恢复：
        // 会话里可能记着路线（它跑过一步，宿主把用过的那条记下了），叫得醒就叫。有没有可用的 AI，setup 里按它真拿到的那条判。
        const route = routeOf()
        const handle = await agents.resume({
          resumeSessionId: sessionId,
          ...(route === undefined ? {} : { agentOptions: route }),
          setup: (agentCtx, agent) => {
            recordRoute(agentCtx, agent)
            // 会话里没记过路线、宿主默认也是空的：这位队长现在没有可用的 AI，一开口就撞「没有模型」。在登记之前拒——
            // 宿主的规矩（agent-loop index.ts:631–638）：setup 抛了就不登记、不跑收件箱、攒着的话留着，错原样往上抛。
            // 以前这里照样叫醒：图纸写着“一切正常”，跟它说话回“成功”，它在宿主里一路出错，用户只看到一条几秒就没了的提示条（W280 的 C4）。
            // 没有 model 的（测试的占位）不拒。
            if (agent.model === undefined || agent.model.current() !== undefined) return
            refused = true
            throw new KernelError('needs-you', BIRTH_REFUSED.message, BIRTH_REFUSED.whatYouCanDo)
          },
        })
        refusedRoots.delete(sessionId)
        readyListener?.(sessionId)
        log.info(`pantheon: woke root agent ${sessionId} (for ${why})`)
        return handle.agent
      } catch (error) {
        if (refused) throw refuseRoot(sessionId, why)
        log.error(`pantheon: could not wake root agent ${sessionId} (for ${why}): ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
        throw error
      }
    })().finally(() => { waking.delete(sessionId) })
    waking.set(sessionId, started)
    return started
  }

  const eventsOf = async (sessionId: string | undefined): Promise<readonly DshSessionEvent[]> => {
    if (sessionId === undefined) return []
    const agent = registry().get(sessionId)
    if (agent !== undefined) return agent.session.snapshotEvents()
    const session = ctx.sessions?.get(sessionId)
    if (session !== undefined) return session.snapshotEvents()
    const query = ctx.get('sessionQuery') as DshContext['sessionQuery'] | undefined
    if (query !== undefined) {
      try {
        return await query.inspectSession(sessionId, (session) => session?.snapshotEvents() ?? [], timeout(5000))
      } catch (error) {
        log.warn(`pantheon: could not read cold session ${sessionId}: ${String(error)}`)
      }
    }
    return []
  }

  const last = (events: readonly DshSessionEvent[], opts: { limit?: number; beforeSeq?: number } | undefined): ConversationMessage[] => {
    const limit = opts?.limit ?? 50
    const before = opts?.beforeSeq
    const messages: ConversationMessage[] = []
    for (const event of events) {
      if (before !== undefined && event.seq >= before) break
      const message = toMessage(event)
      if (message !== undefined) messages.push(message)
    }
    return messages.slice(-limit)
  }

  const stackOf = (error: unknown): string => (error instanceof Error ? (error.stack ?? error.message) : String(error))

  return {
    async send(node, text) {
      const blocks: DshContentBlock[] = [{ type: 'text', text }]
      const agents = registry()
      // 接上来的队员（图纸上的这位就是一位 Bot 本人）：先问名单它此刻住在哪，拿到了才送；问不到就拒。
      // 排在最前面：它档案上那个编号是旧段，下面两条路都不该走——走了就是把话送到一个没人看的地方。
      if (node.botId !== undefined) {
        const now = whereLives(node)
        if (now === undefined) {
          // 内核收到 KernelError 就原样回、不记日志——真话先写进过程记录。
          log.warn(`pantheon: could not tell where attached bot ${node.botId} (${node.name} on ${node.sheetId}) lives now; a message for it was not delivered`)
          throw new KernelError('needs-you', unreachableOf(node).message, unreachableOf(node).whatYouCanDo)
        }
        noteLocated(node, now)
        try {
          // 已经活在宿主里的直接给（不惊动控制器）；冷着的才请宿主叫活——和用户在对话列表里点开它是同一条路。
          const live = agents.get(now)
          let agent = live
          if (agent === undefined) {
            agent = await wakeAttached(now, node.name)
            log.info(`pantheon: woke attached root agent ${now} (for a message for it)`)
          }
          const message = createUserMessage({ content: blocks, source: { kind: 'user' } })
          agent.followup(message)
          return { messageId: message.id }
        } catch (error) {
          // 名单说它住在这段，宿主却叫不醒、读不了这段（或者这位 agent 收不下）：照今天冷队员那两句翻，真话进过程记录。
          const code = (error as { code?: unknown } | null)?.code
          log.warn(`pantheon: attached bot session ${now} (${node.name} on ${node.sheetId}) could not take a message [${String(code)}]: ${stackOf(error)}`)
          throw new KernelError('unknown', MEMBER_ASLEEP.message, MEMBER_ASLEEP.whatYouCanDo)
        }
      }
      // 树根，或者已经活着的：一条用户说的话，直接交给它。
      const live = node.sessionId === undefined ? undefined : agents.get(node.sessionId)
      if (node.kind === 'captain' || live !== undefined) {
        const agent = live ?? (await ensureRootLive(node, 'a message for it'))
        const message = createUserMessage({ content: blocks, source: { kind: 'user' } })
        agent.followup(message)
        return { messageId: message.id }
      }
      if (node.sessionId === undefined) throw new Error('this member has no session yet')
      // 冷队员用宿主的 user-source prompt 路径：原文与 MessageId 由宿主落进子会话，
      // 来源仍是 user；不经队长转述成 agent-message。
      // 宿主的规矩：子代理树根不活着，就不收给孩子的话（dsh-subagent manager.ts resolveCreationAncestry → delivery-unavailable）。
      // 所以先把它的队长叫活，再捎话。账上找不到队长就照旧直接捎——树根本来就活着的话宿主自己认得。
      const root = options.rootOfChild?.(node)
      // 队长是接上来的 Bot 时（refOf 带 botId）：ensureRootLive 会现问名单、走宿主的会话控制器，不拿档案上的旧编号去恢复。
      if (root !== undefined && (root.sessionId !== undefined || root.botId !== undefined)) {
        try {
          await ensureRootLive(root, `a message for member ${node.sessionId}`)
        } catch (error) {
          // 队长是接上来的 Bot、名单不知道它此刻住在哪：树根叫不活，给孩子的这句也送不到。照队长那两句回（A3）——
          // 不然往上走的是一句“遇到一个问题，过一会儿再看”，可等多久都不会自己好。别的错（名单知道、宿主叫不醒）照旧往上走。
          if ((error as { code?: unknown } | null)?.code !== UNREACHABLE_CODE.unlocated) throw error
          log.warn(`pantheon: a message for member ${node.sessionId} (${node.name} on ${node.sheetId}) was not delivered: its captain is an attached bot that cannot be located now`)
          throw new KernelError('needs-you', ATTACHED_CAPTAIN_UNREACHABLE.message, ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo)
        }
      }
      try {
        const receipt = await subagents().prompt({
          requestId: globalThis.crypto.randomUUID(),
          childSessionId: node.sessionId,
          delivery: 'queue',
          content: [{ type: 'text', text }],
        }, never.signal)
        return { messageId: receipt.messageId }
      } catch (error) {
        // 宿主拒收（树根叫不活、这棵树正在收拢、在场名额满了、会话读不了）：内核收到 KernelError 就原样回、不记日志，
        // 所以真话先写进过程记录，再翻成能照着做的人话。别的错照旧往上抛。
        const code = (error as { code?: unknown } | null)?.code
        if (code !== 'subagent/delivery-unavailable') throw error
        // 宿主的 RemoteError 把 code 单独放一个字段，message 里没有——所以 code 要自己写进这一行。
        log.warn(`pantheon: member ${node.sessionId} could not take a message [${String(code)}]: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
        throw new KernelError('unknown', MEMBER_ASLEEP.message, MEMBER_ASLEEP.whatYouCanDo)
      }
    },

    status(node): AgentStatus {
      // 接上来的队员：找不到它此刻住在哪，就够不着——live、running 都按 false，名牌画成“需要你”。
      // 不问宿主的注册表：档案上那个编号是旧段，那儿查到什么都不是它现在的样子。
      if (node.botId !== undefined) {
        const now = whereLives(node)
        if (now === undefined) return { live: false, running: false, unreachable: { ...unreachableOf(node) } }
        noteLocated(node, now)
        const attached = registry().get(now)
        const live = { live: attached !== undefined, running: attached?.status === 'running' }
        // 它身上万神殿的工具没挂全（挂的时候出了事、放行了，tools.ts）：照实说。活没活、忙不忙照旧按真的报——
        // 它够得着，图上的话送得到，它本人照常能说；只是图上的活它接不了。
        const toolsIncomplete = options.toolFailures?.get(node.nodeId)
        return toolsIncomplete === undefined ? live : { ...live, toolsIncomplete: { ...toolsIncomplete } }
      }
      // 出生被搁下的队员（队长是接上来的 Bot、出生那一刻够不着，没人派它出来）：够不着，照实说——不说“还没出生，稍等”，
      // 等多久都不会自己出生。队长够不够得着分两句说：够不着，先去对话列表里点开队长一次（它那两句在它的卡角标和底栏上，名牌不写长句）；够得着了，重启一次插件它才再试。
      if (node.sessionId === undefined && options.heldBirths?.has(node.nodeId)) {
        return { live: false, running: false, unreachable: { ...(captainLostOf(node) ? BIRTH_HELD.captainLost : BIRTH_HELD.captainBack) }, held: true }
      }
      if (node.sessionId === undefined) return { live: false, running: false }
      const agent = registry().get(node.sessionId)
      return { live: agent !== undefined, running: agent?.status === 'running' }
    },

    // 没读走的回报 = 收件箱里此刻躺着的（dsh-agent Inbox：nextTurn + nextStep）。读活的，不另存。
    inboxSize(node) {
      // 接上来的队员：只看它此刻住的那段；找不到就读不到（undefined＝不知道，不是 0）。
      const sessionId = node.botId === undefined ? node.sessionId : whereLives(node)
      if (sessionId === undefined) return undefined
      const agent = registry().get(sessionId)
      if (agent?.inbox === undefined) return undefined
      return agent.inbox.nextTurn.length + agent.inbox.nextStep.length
    },

    async conversation(node, opts) {
      // 接上来的队员：读它此刻住的那段。找不到就读不到——回空的，不退回去读档案上的旧段（旧段的话看着像它的，其实已经翻篇了）。
      const sessionId = node.botId === undefined ? node.sessionId : whereLives(node)
      return last(await eventsOf(sessionId), opts)
    },

    events: {
      onMessage(listener) {
        return ctx.on('session/event', (session: { id: string }, event: DshSessionEvent) => {
          const message = toMessage(event)
          if (message !== undefined) listener(session.id, message)
        })
      },
      onStatus(listener) {
        return ctx.on('agent/status', (payload: { agent: DshAgent; status: 'idle' | 'running' }) => {
          listener(payload.agent.id, { live: true, running: payload.status === 'running' })
        })
      },
      onError(listener) {
        errorListener = listener
        return ctx.on('agent/error', (payload: { agent: DshAgent; error: unknown }) => {
          if (options.debug) console.error('pantheon agent error', payload.error)
          log.warn(`pantheon: agent ${payload.agent.id} errored: ${payload.error instanceof Error ? (payload.error.stack ?? payload.error.message) : String(payload.error)}`)
          const problem = humanProblem(payload.error)
          // “没有模型”是能照着做的一类：把定稿的第二句一起交给内核——页头下的说明才不会对它说“过一会儿再看”。
          listener(payload.agent.id, problem, hasNoModel(rawOf(payload.error)) ? { message: problem, whatYouCanDo: BIRTH_REFUSED.whatYouCanDo } : undefined)
        })
      },
      onReady(listener) {
        readyListener = listener
        return () => { if (readyListener === listener) readyListener = undefined }
      },
    },

    /**
     * 启动时核一遍冷着的队长还叫不叫得醒（W284 的 B）。宿主里有路线可用（显式 modelRoute，或者宿主默认没空）就不核：那时要用才叫。
     * 两样都没有才一位一位试叫：会话里记着路线的叫得活（它跑过一步），没记过的拒——拒了的事经错误监听器交给内核，
     * 记在那位队长身上。没人碰图纸，页头下也已经说了。
     * `closing` 说插件在收了：不再叫下一位（叫醒了却没人在它身上挂工具，就是“起来了但没工具、没人知道”）。
     */
    async checkColdCaptains(captains: readonly NodeRef[], closing: () => boolean = () => false) {
      if (routeOf() !== undefined) return
      for (const captain of captains) {
        // 接上来的队长（带 botId）不核：这一步是为主线上「没有可用的 AI」的队长加的，它用自己的模型，没有那回事；
        // 要跟它说话时再叫（ensureRootLive 里带 botId 的那一条）。合主线时定的：两边各自的做法都留着，不多出第三种。
        if (captain.sessionId === undefined || captain.botId !== undefined || closing()) continue
        // 不往上抛：一位叫不醒，不该拦着核下一位。拒了的那件事内核已经记在它身上（refuseRoot 也写了日志）；别的错 ensureRootLive 自己写了错误日志。
        await ensureRootLive(captain, 'the startup check').catch(() => {})
      }
    },

    async availableTools() {
      const registered = new Set((ctx.tools?.definitions() ?? []).map((definition) => definition.name))
      return Object.entries(LOGICAL_TOOLS).filter(([, names]) => names.some((name) => registered.has(name))).map(([logical]) => logical)
    },

    async listSkills() {
      try {
        const skills = ctx.get('skills') as { list?: (...args: unknown[]) => unknown } | undefined
        const listed = skills?.list?.() as unknown
        if (!Array.isArray(listed)) return []
        return listed.map((item) => {
          const record = item as { name?: string; id?: string; description?: string }
          const id = String(record.name ?? record.id ?? '')
          return { id, name: id, description: String(record.description ?? '') }
        })
      } catch (error) {
        log.warn(`pantheon: could not list host skills: ${String(error)}`)
        return []
      }
    },

    async spawn(node, parent, charter) {
      // 路线只出一个函数：显式 modelRoute ＞ 宿主默认。两样都没有，出生前就拒——在宿主里建会话之前（先例 team.ts 的 bootstrapTeam）。
      // 以前没配 modelRoute 时谁都没模型：会话照建，等真要发请求才在宿主里报「has no provider/model」，图纸一直“正在组队”。
      const route = routeOf()
      if (route === undefined) throw new KernelError('needs-you', BIRTH_REFUSED.message, BIRTH_REFUSED.whatYouCanDo)
      const sessionId = globalThis.crypto.randomUUID()
      options.pending?.set(sessionId, node.nodeId)
      if (parent === undefined) {
        // 树根：一位队长，一个持久的会话。路线出生时就记进会话（setup 里，宿主给配置 agent 的做法；只记显式配的那条，见 recordRoute）。
        const handle = await registry().create({
          sessionId,
          ...(node.cwd === undefined ? {} : { meta: { cwd: node.cwd } }),
          agentOptions: route, setup: recordRoute,
        })
        return { sessionId: handle.agent.id }
      }
      const captain = await ensureRootLive(parent, 'spawning a member').catch((error: unknown) => {
        // 队长没叫活，这个编号在宿主里永远不会出现：别把它留在“刚保留”的账上（那儿只会等一个不会来的 agent/created）。
        options.pending?.delete(sessionId)
        throw error
      })
      const activation = await subagents().startActivation({
        provider: 'spawn',
        label: node.name,
        prompt: [{ type: 'text', text: charter }],
        parent: captain,
        signal: never.signal,
        // 结果不送回队长：队员说了什么，内核从会话里自己看（ADR-004 内核只投递和记账）。
        delivery: 'caller',
        childId: sessionId,
        ...(node.cwd === undefined ? {} : { cwd: node.cwd }),
        agentOptions: route,
      })
      return { sessionId: activation.childId }
    },
  }
}
