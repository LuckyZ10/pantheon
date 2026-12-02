/**
 * 队员的口子接到宿主上（ADR-001 的 Port：派出队员 / 发消息 / 看状态 / 读对话）。
 *
 * 队员在宿主里是两种 agent：队长是树根（`ctx.agents.create`，一个持久会话）；队员是队长派出来的孩子
 * （`ctx.subagents.startActivation`，provider `spawn`）。发消息：
 *   - 活着的：直接 `agent.followup(一条用户说的话)`——会话日志里记一条 UserMessage（ADR-012）；
 *   - 冷的队长：先 `ctx.agents.resume`（带着路线兜底）再发；
 *   - 冷的队员：先把它的队长叫活——宿主的规矩，子代理树根不活着就不收给孩子的话——再 `ctx.subagents.prompt`
 *     捎话（以用户的身份，原文和回执编号由宿主落进子会话）。
 * 队员做完一轮就冷下来，是 DSH 的规矩；要用时再叫。
 *
 * 路线（provider + model）两处都带：出生时在 setup 里记进会话，恢复时当兜底再带一次。只活在 agent 对象里不够——
 * 队长一步模型都没跑过就关了宿主，落盘的状态里就没有路线，下次恢复永远跑不起来，还会把送到的话吃掉。
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { KernelError, type AgentPort, type AgentStatus, type ConversationMessage, type LoggerPort, type NodeRef } from '../../core/src/index.ts'
import type { DshAgent, DshContentBlock, DshContext, DshMessage, DshSessionEvent } from './dsh.ts'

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

/** 宿主的真话（英文、错误码）不给用户看；这里只挑认得的几种说成人话，真话进过程记录。 */
export function humanProblem(error: unknown): string {
  const raw = error instanceof Error ? `${error.message} ${String((error as { code?: unknown }).code ?? '')}` : String(error)
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|fetch failed|network/i.test(raw)) return '连不上 AI'
  if (/\b(401|403)\b|unauthorized|api.?key|credential|no provider/i.test(raw)) return 'AI 的授权还没配好'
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
   * 给这支队生的每一位队员指定 AI 路线，也是队长会话里记下的那条。
   * 宿主不会替我们造的 agent 配默认模型（它的默认模型只给自己网页入口和 headless 建的会话读）——
   * 不配的话谁都没模型，暖路径也一样；没配时怎么办（(C)）另行决定。
   */
  agentOptions?: { readonly provider: string; readonly model: string }
  /** 调试时把宿主里的原始错误写到控制台（人话仍然只给界面）。 */
  debug?: boolean
}

export function createDshAgents(options: DshAgentsOptions): AgentPort {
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
   * 把配好的路线记进这位队长的会话。照宿主给自己配的 agent 的做法（agent-loop index.ts applyConfiguredRoute），
   * 但只补空、不顶替：会话里记着别的路线（比如后来换过）就原样留着。没配路线、或这位 agent 没有 model（测试的占位）就什么都不做。
   * 出生时（会话是新的）和恢复时会话里没记过路线，这两种 current() 给的就是 options 兜底的那条，于是记进去；
   * 记过别的，current() 给的是记下的那条，对不上就不动。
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

  /** 把一位树根（队长）叫活：活着就原样给，冷着就恢复——带着路线兜底，和出生时那条记路线的 setup。`why` 只进日志。 */
  const ensureRootLive = (sessionId: string | undefined, why: string): Promise<DshAgent> => {
    if (sessionId === undefined) return Promise.reject(new Error('root agent has no session yet'))
    const agents = registry()
    const live = agents.get(sessionId)
    if (live !== undefined) return Promise.resolve(live)
    const inflight = waking.get(sessionId)
    if (inflight !== undefined) return inflight
    const started = (async () => {
      try {
        if (ctx.get('sessionPersistence') === undefined) throw new Error('session persistence is not ready')
        const handle = await agents.resume({
          resumeSessionId: sessionId,
          ...(options.agentOptions === undefined ? {} : { agentOptions: options.agentOptions, setup: recordRoute }),
        })
        log.info(`pantheon: woke root agent ${sessionId} (for ${why})`)
        return handle.agent
      } catch (error) {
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
        return ctx.on('agent/error', (payload: { agent: DshAgent; error: unknown }) => {
          if (options.debug) console.error('pantheon agent error', payload.error)
          log.warn(`pantheon: agent ${payload.agent.id} errored: ${payload.error instanceof Error ? (payload.error.stack ?? payload.error.message) : String(payload.error)}`)
          listener(payload.agent.id, humanProblem(payload.error))
        })
      },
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
      const sessionId = globalThis.crypto.randomUUID()
      options.pending?.set(sessionId, node.nodeId)
      if (parent === undefined) {
        // 树根：一位队长，一个持久的会话。路线出生时就记进会话（setup 里，宿主给配置 agent 的做法）。
        const handle = await registry().create({
          sessionId,
          ...(node.cwd === undefined ? {} : { meta: { cwd: node.cwd } }),
          ...(options.agentOptions === undefined ? {} : { agentOptions: options.agentOptions, setup: recordRoute }),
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
        ...(options.agentOptions === undefined ? {} : { agentOptions: options.agentOptions }),
      })
      return { sessionId: activation.childId }
    },
  }
}
