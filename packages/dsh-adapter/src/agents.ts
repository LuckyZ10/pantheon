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
 * 路线（provider + model）只从 routeOf() 出：配置里的 modelRoute ＞ 宿主默认（活的取值器）；两样都没有，出生前就拒。
 * 显式配的那条两处都带：出生时在 setup 里记进会话，恢复时当兜底再带一次。只活在 agent 对象里不够——
 * 队长一步模型都没跑过就关了宿主，落盘的状态里就没有路线，下次恢复永远跑不起来，还会把送到的话吃掉。
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { KernelError, type AgentPort, type AgentRefusal, type AgentStatus, type ConversationMessage, type LoggerPort, type NodeRef } from '../../core/src/index.ts'
import type { DshAgent, DshContentBlock, DshContext, DshMessage, DshSessionEvent } from './dsh.ts'
import { BIRTH_REFUSED } from './phrases.ts'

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
  /** 调试时把宿主里的原始错误写到控制台（人话仍然只给界面）。 */
  debug?: boolean
}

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
   */
  const ensureRootLive = (sessionId: string | undefined, why: string): Promise<DshAgent> => {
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

  return {
    async send(node, text) {
      const blocks: DshContentBlock[] = [{ type: 'text', text }]
      const agents = registry()
      // 树根，或者已经活着的：一条用户说的话，直接交给它。
      const live = node.sessionId === undefined ? undefined : agents.get(node.sessionId)
      if (node.kind === 'captain' || live !== undefined) {
        const agent = live ?? (await ensureRootLive(node.sessionId, 'a message for it'))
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
      if (root?.sessionId !== undefined) await ensureRootLive(root.sessionId, `a message for member ${node.sessionId}`)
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
        throw new KernelError('unknown', '这位队员现在叫不醒，这句话没送到', '过一会儿再说一次；还不行就先跟队长说')
      }
    },

    status(node): AgentStatus {
      if (node.sessionId === undefined) return { live: false, running: false }
      const agent = registry().get(node.sessionId)
      return { live: agent !== undefined, running: agent?.status === 'running' }
    },

    // 没读走的回报 = 收件箱里此刻躺着的（dsh-agent Inbox：nextTurn + nextStep）。读活的，不另存。
    inboxSize(node) {
      if (node.sessionId === undefined) return undefined
      const agent = registry().get(node.sessionId)
      if (agent?.inbox === undefined) return undefined
      return agent.inbox.nextTurn.length + agent.inbox.nextStep.length
    },

    async conversation(node, opts) {
      return last(await eventsOf(node.sessionId), opts)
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
        if (captain.sessionId === undefined || closing()) continue
        // 不往上抛：一位叫不醒，不该拦着核下一位。拒了的那件事内核已经记在它身上（refuseRoot 也写了日志）；别的错 ensureRootLive 自己写了错误日志。
        await ensureRootLive(captain.sessionId, 'the startup check').catch(() => {})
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
      const captain = await ensureRootLive(parent.sessionId, 'spawning a member')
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
