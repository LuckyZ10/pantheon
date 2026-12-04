/**
 * 「接上七位」那组测试的假宿主（W308，A 堆）。和 default-model.test.ts 的假宿主同一个架子，走的是真路：
 * 真的 Cordis Context、真的 apply()、真的通道路由、宿主真的工具服务（@deepseek-ai/dsh-tools）。
 * 假的只有宿主服务：agent 注册表、子代理、储物柜（内存）、通道（不起网络）、默认模型，以及这几条测试新加的两样——
 * DS Bot 的名单（#3028 请它提供的 dsBotRoster）和宿主的会话控制器（ctx.sessionController，接上来的 Bot 冷着时由它叫活）。
 *
 * 这个文件不是测试（文件名里没有 .test），只给 attach-bots.test.ts 用；在类型检查的范围里（dsh-plugin 的 tsconfig 把 test 目录整个收了）。
 *
 * 类型上同 tools-mount.test.ts：宿主的 ToolsService 只拿得到运行时（环境声明把那个模块名的类型整个遮住了）；
 * 下面 HostToolsService 是给测试用的最小形状；Context 和我们的 DshContext 碰面的地方只断言一次（asDsh）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { SystemPrompt, type AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import type { StorePort, TeamSpec } from '../../../core/src/index.ts'
import type { CommandReceipt, ReadOp } from '../../../contract/src/index.ts'
import { API_VERSION } from '../../../contract/src/schema.ts'
import { API_ACCEPT_HEADER, COMMAND_PATH, READ_PATHS } from '../../../contract/src/wire.ts'
import type { DshAgent, DshAgentRegistry, DshContext, DshDomain, DshDomainSpec, DshFetchRoute, DshKvTable, DshMessage, DshSessionEvent } from '../../src/dsh.ts'
import { apply, inject, name as pluginName, type PantheonConfig } from '../../src/index.ts'

// 宿主的 ToolsService 取运行时。类型这一层对它一无所知（环境声明把这个模块名的类型整个遮住了，见文件头），只能明写“按未知的转”。
const { ToolsService } = await import('@deepseek-ai/dsh-tools') as unknown as { ToolsService: new (ctx: Context) => HostToolsService }

/** 真的 Cordis Context，同时当我们的 DshContext 用（和 default-model.test.ts 同一处、同一条理由）。只在这一处断言。 */
const asDsh = (ctx: Context): Context & DshContext => ctx as Context & DshContext

/** 宿主 ToolsService 上这个假宿主真用到的几个成员（照 dsh-tools/src/index.ts 抄的最小形状）。 */
interface HostToolsService {
  register(definition: object): () => void
  /** 这位 agent（scope）看得见的工具；不带是全局那一层。 */
  definitions(scope?: object): readonly { readonly name: string }[]
  /** 宿主拼系统提示时要有一位“执行器”在场（真宿主里由别的插件给）。 */
  setExecutor(executor: { describe(): { schemas: never[]; knownNames: string[] }; execute(): Promise<never> }): () => void
}

/** 宿主默认模型服务的最小形状（dsh-agent-default-model：AgentDefaultModelConfig.currentSelection()）。 */
export interface HostDefaultModel {
  /** 宿主此刻记着的默认模型；undefined = 回不了。 */
  selection: { provider?: string; model?: string; reasoningEffort?: string } | undefined
}

/** registry.create / subagents.startActivation 被调的每一回：会话编号 + 收到的 agentOptions（可能带活取值器，读的时候才取值）。 */
export interface Born {
  sessionId: string
  route: () => { provider?: string; model?: string; reasoningEffort?: string } | undefined
}

/** 哪位 agent 收到了一句用户说的话（agent.followup）。 */
export interface Followup {
  sessionId: string
  text: string
  message: DshMessage
}

/**
 * 让一位 agent 的 ctx 里，工具服务出哪一种事（万神殿给它挂工具时挂不上；test/tools-mount.test.ts 里那三种的假宿主版）：
 *   'no-tools'：它的 ctx 里没有工具服务；'register-throws'：工具服务收不了（register 一调就抛）；'invisible'：收下了、它却看不见。
 */
export type MountFault = 'no-tools' | 'register-throws' | 'invisible'

/**
 * 假名单：DS Bot 的 dsBotRoster 的最小形状（两个方向）。`fallbackToSelf` 照 DS Bot 0.4.3 的 chatOf——
 * 查不到当前段时回 Bot 编号本身，不是空（store.js:1042）。万神殿不认这种回法，测试靠它验。
 */
export interface FakeRoster {
  /** 被问了几次（验“每次都现问”）。 */
  readonly asked: { botSession: number; sessionBot: number }
  /** Bot 编号 → 它此刻住在哪个会话。 */
  readonly bots: Map<string, string>
  /** 会话编号 → 是哪位 Bot。只有当前段在表上（换段后旧段就不在了）。 */
  readonly sessions: Map<string, string>
  /** 查不到当前段时回 Bot 编号本身（DS Bot 0.4.3 的做法）。 */
  fallbackToSelf: boolean
  sessionBot(sessionId: string): string | undefined
  botSession(botId: string): string | undefined
}

export function fakeRoster(bots: Record<string, string> = {}): FakeRoster {
  const self: FakeRoster = {
    asked: { botSession: 0, sessionBot: 0 },
    bots: new Map(Object.entries(bots)),
    sessions: new Map(Object.entries(bots).map(([botId, sessionId]) => [sessionId, botId])),
    fallbackToSelf: false,
    sessionBot(sessionId) { self.asked.sessionBot += 1; return self.sessions.get(sessionId) },
    botSession(botId) { self.asked.botSession += 1; return self.bots.get(botId) ?? (self.fallbackToSelf ? botId : undefined) },
  }
  return self
}

export interface FakeHostOptions {
  /** 宿主里有没有“默认模型”这个服务（默认有）。 */
  defaultModelService?: boolean
  /** 宿主里有没有会话控制器（ctx.sessionController；默认有）。 */
  sessionController?: boolean
}

export interface FakeHost {
  /** 宿主的默认模型服务；测试直接改它的 selection（= 用户在“设置 → 模型”里换了一个）。 */
  readonly defaults: HostDefaultModel
  /** registry.create 被调的每一回（万神殿自己造的队长）。 */
  readonly created: Born[]
  /** subagents.startActivation 被调的每一回（万神殿自己造的队员）。 */
  readonly activated: Born[]
  /** 宿主里活着的 agent，按会话编号。 */
  readonly live: Map<string, DshAgent>
  /** 插件经宿主 logger 写出来的每一行。 */
  readonly lines: string[]
  /** 哪位 agent 收到了一句用户说的话。 */
  readonly followups: Followup[]
  /** subagents.prompt 被调的每一回（给出生的冷队员捎话）：哪个子会话、说了什么。 */
  readonly prompts: Array<{ childSessionId: string; text: string }>
  /** 会话控制器被请去叫过哪些会话（每一回记一次）。 */
  readonly resolved: string[]
  /** 会话控制器叫活了的冷会话。 */
  readonly woke: string[]
  /** 这位 agent 此刻看得见的工具名。 */
  names(agent: DshAgent): string[]
  /**
   * 让这个会话的 agent 成了「万神殿挂不上工具」的：只把它 ctx 里的工具服务换成出事的那种，别的不动。
   * 这个会话的 agent 什么时候造出来都算（born、会话控制器叫活）；已经活着的也算——照「它一直活着、宿主那边后来才出事」，
   * 比如用户改了 DS Bot 的配置、又把万神殿关掉再打开。给 undefined ＝ 修好（立刻复原）。
   */
  unmountable(sessionId: string, fault: MountFault | undefined): void
  /** 别的插件（DS Bot）造了一位活着的 agent：进注册表、广播 agent/created。 */
  born(sessionId: string): DshAgent
  /** 一段落了盘、没活着的会话（会话控制器叫得活的那种）。 */
  cold(sessionId: string): void
  /** 这段会话在宿主里整个没了（用户删了那段对话）：日志和活着的 agent 都拿掉。之后会话控制器对它回 session/not-found。 */
  forget(sessionId: string): void
  /** 让一位活着的 agent 变成“正在干活”（宿主广播 agent/status 的样子）。 */
  running(agent: DshAgent): void
  /** 这段会话日志里此刻的话（谁说的、说了什么），照写进去的次序。 */
  saidOf(sessionId: string): Array<{ by: 'user' | 'node'; text: string }>
  /** 会话控制器对冷会话也叫不活（照宿主 resume 失败：回 gateway/internal，不抛）。 */
  readonly refuseWake: { on: boolean }
  /** 往一段会话的日志里落一条话（谁说的、说了什么）。 */
  say(sessionId: string, by: 'user' | 'node', text: string): void
  /**
   * DS Bot 这时候才加载：名单这时候才在。回一个「把 DS Bot 卸掉」的函数（名单跟着没了）。
   * 收的是 object：测试要能给一块形状不对的名单。
   */
  provideRoster(roster: object): () => Promise<void>
  /** 会话存储这时候才到（宿主里它可能比插件晚）：启动时核冷队长那一步等的就是它。 */
  providePersistence(): void
  /** 系统提示里 pantheon-member 那一节给这位 agent 现写的一份（照宿主每一步的做法拼：dsh-agent dispatch.ts:174，agent 和 scope 一起给）。 */
  promptOf(agent: DshAgent): Promise<string>
  /** 装插件（config 原样交给 apply），等到内核起来（读总目录，200 才算）。 */
  load(config?: PantheonConfig): Promise<void>
  /** 把插件关掉（用户关掉插件开关）。 */
  unload(): Promise<void>
  read<T>(op: ReadOp, args?: Record<string, string>): Promise<T>
  command(sheetId: string, type: string, payload: Record<string, unknown>): Promise<CommandReceipt>
}

const textOf = (content: readonly { type: string; text?: string }[]): string =>
  content.filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text ?? '').join('\n').trim()

export async function fakeHost(store: StorePort, options: FakeHostOptions = {}): Promise<FakeHost> {
  const root = new Context()
  root.systemPrompt = new SystemPrompt(root, { includeHarnessIdentity: false })
  // 宿主的工具服务只构造、不接返回值：它构造时自己登记成 ctx.tools，出生后的挂工具要用它。
  const tools = new ToolsService(root)
  // 拼系统提示（assemble）时工具服务要点一位“执行器”的名（真宿主里是别的插件给的）；没有它，拼都拼不出来。
  // 给一个对模型说“没有工具”的：这些测试不跑模型，执行永远不会发生。
  tools.setExecutor({ describe: () => ({ schemas: [], knownNames: [] }), execute: async () => { throw new Error('this fake host never executes tools') } })
  const ctx = asDsh(root)

  const lines: string[] = []
  root.logger.exporter({ export: (message) => { lines.push(`${message.type} ${message.args.map(String).join(' ')}`) } })

  const defaults: HostDefaultModel = { selection: undefined }
  const created: Born[] = []
  const activated: Born[] = []
  const agents = new Map<string, DshAgent>()
  const followups: Followup[] = []
  const prompts: Array<{ childSessionId: string; text: string }> = []
  const resolved: string[] = []
  const woke: string[] = []
  /** 落了盘的会话日志，按会话编号。 */
  const logs = new Map<string, { seq: number; events: DshSessionEvent[] }>()
  // 宿主广播 agent/created。宿主的 emit 是泛型，只收已声明的事件名（和 asDsh 同一条理由），只在这一处断言。
  const emitCreated = (agent: DshAgent): void => { (root as unknown as { emit(name: string, payload: { agent: DshAgent }): void }).emit('agent/created', { agent }) }
  const emitStatus = (agent: DshAgent): void => { (root as unknown as { emit(name: string, payload: { agent: DshAgent; status: 'idle' | 'running' }): void }).emit('agent/status', { agent, status: agent.status }) }

  const said = new Map<string, Array<{ by: 'user' | 'node'; text: string }>>()
  const remember = (sessionId: string, by: 'user' | 'node', text: string) => {
    const list = said.get(sessionId) ?? []
    list.push({ by, text })
    said.set(sessionId, list)
  }

  /**
   * 每位假 agent 可变的底座（按会话编号）。DshAgent.status 照宿主是只读的——宿主自己会改它（开始跑一轮），
   * 这里要改只能从底座上手，不去动 agent 的类型。
   */
  const bases = new Map<string, { status: 'idle' | 'running' }>()

  /** 哪些会话的 agent 挂不上工具（host.unmountable 记的），出的是哪一种事。 */
  const mountFaults = new Map<string, MountFault>()
  /** 出那一种事的「工具服务」：只有挂工具那一步会碰到的两个成员，照 MountFault 各造各的。 */
  const faultyTools = (fault: MountFault): unknown => {
    if (fault === 'no-tools') return undefined
    if (fault === 'register-throws') return { register: () => { throw new Error('the host refused to register a tool on this agent') } }
    return { register: (definition: object) => tools.register(definition), definitions: () => [] }
  }
  /**
   * 「工具服务现取」的 ctx：原型还是它自己原来的 ctx（别的服务照旧），只有 tools 每次现问 mountFaults——
   * 此刻记着哪种事就给哪种，没记 ＝ 宿主那一套。所以 host.unmountable 先设后设都算，修好了也立刻复原。
   */
  const withLiveTools = (scoped: DshContext, sessionId: string): DshContext =>
    Object.create(scoped, { tools: { get: () => { const fault = mountFaults.get(sessionId); return fault === undefined ? scoped.tools : faultyTools(fault) } } }) as DshContext
  /** 已经换成「现取」的 agent（一位只换一次，不套两层）。 */
  const liveTools = new WeakSet<DshAgent>()

  const makeAgent = (sessionId: string): DshAgent => {
    const base = {
      id: sessionId,
      status: 'idle' as 'idle' | 'running',
      session: { id: sessionId, get seq() { return logs.get(sessionId)?.seq ?? 0 }, snapshotEvents: () => logs.get(sessionId)?.events ?? [] },
      followup(message: DshMessage) {
        followups.push({ sessionId, text: textOf(message.content), message })
        remember(sessionId, 'user', textOf(message.content))
        // 照宿主：followup 会在会话日志里记一条 UserMessage（ADR-012）。
        const log = logs.get(sessionId) ?? { seq: 0, events: [] }
        log.events.push({ type: 'user/message', seq: ++log.seq, time: Date.now(), data: message })
        logs.set(sessionId, log)
      },
      steer() {},
      async whenIdle() {},
    }
    bases.set(sessionId, base)
    // 照宿主的约定：agent 自己就是它作用域的钥匙。所以 agent 得先存在，再铸它的 ctx、填回去。
    const scoped = asDsh(createScope(ctx, base).ctx)
    // 这个会话的 agent 挂不上工具（host.unmountable 记的）：只换它 ctx 里的工具服务，做法同 test/tools-mount.test.ts——
    // 出的那一种事各造各的；宿主那一套工具服务本身不动，别的 agent 看到的还是它。没记着出事的 agent，ctx 还是原来那一个（不多套一层）。
    const agentCtx = mountFaults.has(sessionId) ? withLiveTools(scoped, sessionId) : scoped
    const agent = Object.assign(base, { ctx: agentCtx })
    if (agentCtx !== scoped) liveTools.add(agent)
    return agent
  }

  const registry: DshAgentRegistry = {
    get: (id) => agents.get(id),
    list: () => [...agents.values()],
    async create(options) {
      const route = options.agentOptions
      created.push({ sessionId: options.sessionId, route: () => route })
      logs.set(options.sessionId, { seq: 0, events: [] })
      const agent = makeAgent(options.sessionId)
      agents.set(options.sessionId, agent)
      options.setup?.(agent.ctx, agent)
      // 宿主造好一位 agent 会广播 agent/created；插件的挂工具就监听这个。
      emitCreated(agent)
      return { agent, dispose: async () => { agents.delete(options.sessionId) } }
    },
    async resume() { throw new Error('this fake host wakes cold sessions only through sessionController') },
  }
  // 队员是队长派出来的（ctx.subagents.startActivation）。照宿主的做法：真造一位活着的子 agent、广播 agent/created，记下收到的 agentOptions。
  const subagents: NonNullable<DshContext['subagents']> = {
    async startActivation(spec) {
      const route = spec.agentOptions
      const sessionId = spec.childId ?? `child-${agents.size + 1}`
      activated.push({ sessionId, route: () => route })
      logs.set(sessionId, { seq: 0, events: [] })
      const agent = makeAgent(sessionId)
      agents.set(sessionId, agent)
      emitCreated(agent)
      return { childId: sessionId, dispose: async () => { agents.delete(sessionId) } }
    },
    async sendMessage() { throw new Error('this fake host never sends agent-to-agent messages') },
    // 给出生的冷队员捎话（宿主的 user-source 投递路径）：照宿主把这句话当一条用户说的话落进子会话的日志，回它的编号。
    // 子会话在宿主里不存在就像宿主那样拒收（delivery-unavailable）。
    async prompt(request) {
      const text = textOf(request.content)
      prompts.push({ childSessionId: request.childSessionId, text })
      const log = logs.get(request.childSessionId)
      if (log === undefined) throw Object.assign(new Error(`no such child session "${request.childSessionId}"`), { code: 'subagent/delivery-unavailable' })
      const message: DshMessage = { id: `m-${request.childSessionId}-${log.seq + 1}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
      log.events.push({ type: 'user/message', seq: ++log.seq, time: Date.now(), data: message })
      remember(request.childSessionId, 'user', text)
      return { messageId: message.id }
    },
  }
  // 宿主的会话控制器（dsh-api-session-controller src/agent.ts:151）：活的直接给；冷的自己叫活——照宿主的样子广播 agent/created；
  // 读不到的回 { error }，不抛（Theseus 在 W286 的真宿主上验过这条路：冷、热、并发、换段都成立）。
  // refuseWake.on 打开时，冷的也叫不活（照宿主 resume 失败的样子回 gateway/internal，不抛）。
  const state = { on: false }
  const sessionController = {
    async resolveAgent(sessionId: string): Promise<{ agent: DshAgent } | { error: { code: string; message: string } }> {
      resolved.push(sessionId)
      const live = agents.get(sessionId)
      if (live !== undefined) return { agent: live }
      if (!logs.has(sessionId)) return { error: { code: 'session/not-found', message: `session "${sessionId}" is not found` } }
      if (state.on) return { error: { code: 'gateway/internal', message: `resume failed for session "${sessionId}": the session writer is held elsewhere` } }
      const agent = makeAgent(sessionId)
      agents.set(sessionId, agent)
      woke.push(sessionId)
      emitCreated(agent)
      return { agent }
    },
  }

  const storageDomain: NonNullable<DshContext['storageDomain']> = {
    async open(spec: DshDomainSpec): Promise<DshDomain> {
      if (spec.name !== 'pantheon') throw new Error(`unexpected storage domain: ${String(spec.name)}`)
      return {
        table: (table) => store[table as keyof StorePort] as unknown as DshKvTable,
        close: async () => {},
      }
    },
  }

  const routes = new Map<string, DshFetchRoute>()
  const connection: NonNullable<DshContext['connection']> = {
    fetch: {
      register: (route) => {
        routes.set(route.path, route)
        return async () => { routes.delete(route.path) }
      },
    },
  }
  root.provide('storageDomain', storageDomain)
  root.provide('connection', connection)
  root.provide('sessions', { get: (id: string) => logs.has(id) ? { id, seq: logs.get(id)!.seq, snapshotEvents: () => logs.get(id)!.events } : undefined, flush: async () => true })
  root.provide('agents', registry)
  root.provide('subagents', subagents)
  // 宿主的默认模型服务：装了才有（插件不 inject 它——没有它插件照样装得上）。
  if (options.defaultModelService !== false) {
    root.provide('agentDefaultModel', { currentSelection: () => defaults.selection })
  }
  // 宿主的会话控制器：装了才有（插件不 inject 它）。
  if (options.sessionController !== false) root.provide('sessionController', sessionController)

  const plugin = { name: pluginName, inject, apply: (ctx: Context, config: unknown) => apply(asDsh(ctx), config) }
  let fiber: { dispose(): Promise<void> } | undefined
  const headers = { [API_ACCEPT_HEADER]: String(API_VERSION), 'content-type': 'application/json' }
  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const route = routes.get(path.split('?')[0]!)
    assert.ok(route !== undefined, `通道该挂着 ${path}`)
    return route.fetch(new Request(`http://host.test${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } }))
  }
  const body = async <T>(response: Response): Promise<T> => {
    const text = await response.text()
    // 断言信息带上插件日志的尾部：读失败时一眼看见真栈，不用再猜。
    assert.equal(response.status, 200, `该回 200；实际 ${response.status} ${text}\n插件日志：\n${lines.slice(-25).join('\n')}`)
    return JSON.parse(text) as T
  }
  const host: FakeHost = {
    defaults, created, activated, live: agents, lines, followups, prompts, resolved, woke, refuseWake: state,
    names: (agent) => tools.definitions(agent).map((tool) => tool.name),
    unmountable(sessionId, fault) {
      if (fault === undefined) mountFaults.delete(sessionId)
      else mountFaults.set(sessionId, fault)
      // 它已经活着、出生时没出事（ctx 还是原来那一个）：换成现取的那种，下一回挂工具才碰得到。适配层只在挂的那一刻读它手里的工具服务，不存。
      const agent = agents.get(sessionId)
      if (agent !== undefined && !liveTools.has(agent)) {
        (agent as unknown as { ctx: DshContext }).ctx = withLiveTools(agent.ctx, sessionId)
        liveTools.add(agent)
      }
    },
    born(sessionId) {
      if (!logs.has(sessionId)) logs.set(sessionId, { seq: 0, events: [] })
      const agent = makeAgent(sessionId)
      agents.set(sessionId, agent)
      emitCreated(agent)
      return agent
    },
    cold(sessionId) { if (!logs.has(sessionId)) logs.set(sessionId, { seq: 0, events: [] }) },
    forget(sessionId) {
      agents.delete(sessionId)
      logs.delete(sessionId)
      said.delete(sessionId)
      bases.delete(sessionId)
      mountFaults.delete(sessionId)
    },
    running(agent) {
      const base = bases.get(agent.id)
      if (base === undefined) throw new Error(`"${agent.id}" is not an agent this fake host made; call born() first`)
      base.status = 'running'
      emitStatus(agent)
    },
    saidOf(sessionId) { return [...(said.get(sessionId) ?? [])] },
    say(sessionId, by, text) {
      const log = logs.get(sessionId)
      if (log === undefined) throw new Error(`no session "${sessionId}" in this fake host; call cold() or born() first`)
      remember(sessionId, by, text)
      const message: DshMessage = { id: `m-${sessionId}-${log.seq + 1}`, role: by === 'user' ? 'user' : 'assistant', content: [{ type: 'text', text }], source: { kind: by === 'user' ? 'user' : 'agent' } }
      log.events.push({ type: by === 'user' ? 'user/message' : 'assistant/message', seq: ++log.seq, time: Date.now(), data: by === 'user' ? message : { message } })
    },
    provideRoster(roster) { return root.provide('dsBotRoster', roster) as () => Promise<void> },
    providePersistence() { root.provide('sessionPersistence', {}) },
    async promptOf(agent) {
      // 宿主拼系统提示时要 agent 和 scope 一起给（少了 scope，挂在这位 agent 作用域里的那一节会悄悄漏掉）。agent 是我们手写的形状，照未知的转一次。
      const assembly = await root.systemPrompt.assemble({ agent, scope: agent } as unknown as AssembleContext)
      const section = assembly.sections.find((candidate) => candidate.name === 'pantheon-member')
      assert.ok(section !== undefined, '系统提示里该有 pantheon-member 那一节')
      return section.text
    },
    async load(config = {}) {
      fiber = await root.plugin(plugin, config)
      await body(await call(`${READ_PATHS.listSheets}`))
    },
    async unload() {
      await fiber?.dispose()
      fiber = undefined
    },
    async read<T>(op: ReadOp, args: Record<string, string> = {}) {
      return body<T>(await call(`${READ_PATHS[op]}?${new URLSearchParams(args)}`))
    },
    async command(sheetId, type, payload) {
      return body<CommandReceipt>(await call(COMMAND_PATH, { method: 'POST', body: JSON.stringify({ commandId: `cmd-${type}-${Math.random()}`, sheetId, type, payload }) }))
    },
  }
  return host
}

/** 账上某张图纸的全部队员记录（事后从账上重读，不拿动作之前的旧对象）。 */
export function nodesOf(store: StorePort, sheetId: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const [, record] of store.nodes.entries()) if (record.sheetId === sheetId) out.push(record as unknown as Record<string, unknown>)
  return out
}

/** 一份队伍档案写到临时文件，交给插件（config.team 是个路径）。整个文件共用这一份，跑完删掉。 */
export function teamFile(spec: TeamSpec): { path: string; remove(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-attach-bots-'))
  const path = join(dir, 'team.json')
  writeFileSync(path, JSON.stringify(spec), 'utf8')
  return { path, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

/** 造一份带 botId 的 spec 给绊线和 A3 用（类型上 TeamMemberSpec 有 botId；这里经 JSON 落盘，走的是 readTeamSpec 那条真路）。 */
export function specWithBots(): TeamSpec {
  return {
    id: 'demo',
    name: '接上七位',
    purpose: '图纸上的队员接现在的 Bot 本人',
    captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '', botId: 'session-captain-0000' },
    members: [
      { name: '甲', duty: '管资料', charter: '你是甲。', bounds: '', botId: 'session-jia-1111' },
      { name: '乙', duty: '出图', charter: '你是乙。', bounds: '' },
    ],
  }
}
