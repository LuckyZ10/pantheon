/**
 * 这里碰 DSH 的接口。整个 Pantheon 只有这一个包碰（ADR-002）。
 *
 * 下面这些类型是照 DeepSeek Harness 0.2.2-rc.5 的源码抄出来的“最小结构”——只写我们真用到的那几个成员，
 * 每一条后面注着出处。DSH 还在 0.x，接口说变就变；变了只改这个文件和用它的人。
 * 它们不是 DSH 的官方类型声明，只是让这份代码自己能说清楚“我要什么”。
 */

/** dsh-llm/src/types.ts ContentBlock：我们只看文字。 */
export interface DshContentBlock {
  readonly type: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
}

/** dsh-llm/src/message.ts：所有会话消息的公共样子。 */
export interface DshMessage {
  readonly id: string
  readonly role: 'user' | 'assistant' | 'system' | 'tool' | 'developer'
  readonly content: readonly DshContentBlock[]
  readonly source: { readonly kind: string }
}

/** dsh-session/src/index.ts SessionEvent。 */
export interface DshSessionEvent {
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data: unknown
}

/** dsh-session/src/index.ts Session（只列用到的）。snapshotEvents 在 DSH 里标了“废弃、新调用禁止”， */
/*  但功能还在、ds-bot 全在用；哪天真拿掉，只改 agents.ts 一处（见 lessons）。 */
export interface DshSession {
  readonly id: string
  readonly seq: number
  snapshotEvents(fromSeq?: number, toSeqExclusive?: number): readonly DshSessionEvent[]
}

/** dsh-agent/src/types.ts ModelSelection：一步用的 AI 路线（provider + model，思考力度可不带）。 */
export interface DshModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}
/**
 * dsh-agent/src/runtime-types.ts Model（agent.model）：这位 agent 下一步用的路线。
 * current() = 会话里记下的选择（pending ?? lastUsed）> 活的 agentOptions；两处都没有回 undefined。
 * select() 把一条选择记进会话（追加 `model/selection` 事件）；和记下的一模一样是空操作，只有 options 兜底时一定记。
 */
export interface DshModel {
  current(): DshModelSelection | undefined
  select(selection: DshModelSelection): void
}

/** dsh-agent/src/runtime-types.ts Agent（只列用到的）。 */
export interface DshAgent {
  readonly id: string
  readonly status: 'idle' | 'running'
  readonly session: DshSession
  readonly ctx: DshContext
  /** 路线的读和记（agent.ts:150 在构造里就挂上，setup 跑的时候已经有）。测试的占位 agent 可以不带。 */
  readonly model?: DshModel
  /** 待处理的输入（dsh-agent Inbox）：nextTurn 等各自一轮、nextStep 等下一个步边界。督察队长时数它（§3.9）。 */
  readonly inbox?: { readonly nextTurn: readonly unknown[]; readonly nextStep: readonly unknown[] }
  followup(message: DshMessage): void
  steer(message: DshMessage): void
  whenIdle(): Promise<void>
}

/** dsh-agent/src/index.ts CreateAgentOptions / ResumeAgentOptions（只列用到的）。 */
export interface DshCreateAgentOptions {
  readonly sessionId: string
  readonly meta?: { readonly cwd?: string }
  readonly agentOptions?: { readonly provider?: string; readonly model?: string }
  readonly setup?: (agentCtx: DshContext, agent: DshAgent) => unknown
}
export interface DshResumeAgentOptions {
  readonly resumeSessionId: string
  /** 路线兜底：会话里没记下选择时才用（记下的优先）。不带的话，没跑过模型步的队长恢复后就没有模型。 */
  readonly agentOptions?: { readonly provider?: string; readonly model?: string }
  readonly setup?: (agentCtx: DshContext, agent: DshAgent) => unknown
}

/** dsh-agent/src/index.ts AgentRegistry（ctx.agents）。 */
export interface DshAgentRegistry {
  get(id: string): DshAgent | undefined
  list(): DshAgent[]
  create(options: DshCreateAgentOptions): Promise<{ agent: DshAgent; dispose(): Promise<void> }>
  resume(options: DshResumeAgentOptions): Promise<{ agent: DshAgent; dispose(): Promise<void> }>
}

/** dsh-session/src/index.ts SessionStore（ctx.sessions，只列用到的）。 */
export interface DshSessionStore {
  get(id: string): DshSession | undefined
  flush(session: DshSession): Promise<boolean>
}

/** dsh-subagent/src/types.ts + src/index.ts SubagentRuntime（ctx.subagents，只列用到的）。 */
export interface DshSubagentActivationSpec {
  readonly provider: string
  readonly label: string
  readonly prompt: readonly DshContentBlock[]
  readonly parent: DshAgent
  readonly signal: AbortSignal
  readonly delivery: 'parent' | 'caller'
  readonly childId?: string
  readonly cwd?: string
  readonly agentOptions?: { readonly provider?: string; readonly model?: string }
}
export interface DshSubagentActivation {
  readonly childId: string
  readonly messageId?: string
  dispose(): Promise<void>
}
export interface DshSubagentPromptRequest {
  readonly requestId: string
  readonly childSessionId: string
  readonly delivery: 'queue' | 'steer'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
}
export interface DshSubagents {
  startActivation(spec: DshSubagentActivationSpec): Promise<DshSubagentActivation>
  sendMessage(sender: DshAgent, targetId: string, content: readonly DshContentBlock[], options: { readonly signal: AbortSignal }): Promise<string>
  /** DSH 的用户来源投递路径；即使目标冷着，也会恢复后写入 user/message，再队列唤醒。 */
  prompt(request: DshSubagentPromptRequest, signal: AbortSignal): Promise<{ readonly messageId: string }>
}

/** dsh-tools/src/index.ts ToolDefinition 要的 output（ds-bot 同样的写法）。 */
export interface DshToolOutput {
  readonly schema: Record<string, unknown>
  readonly render: (args: unknown, value: unknown) => readonly DshContentBlock[]
}
export interface DshToolExec {
  readonly agent?: DshAgent
  readonly callId: string
  readonly signal?: AbortSignal
}
export interface DshToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: DshToolOutput
  execute(args: Record<string, unknown>, exec: DshToolExec): Promise<unknown>
}
export interface DshToolsService {
  register(definition: DshToolDefinition): () => void
  restrict(filter: { allow?: readonly string[]; deny?: readonly string[] }): () => void
  /**
   * 某个作用域此刻看得见的工具。scope 是“看的那一方”——宿主的文档写的是 the viewing scope (the agent)，
   * 所以问“这位 agent 看得见什么”就把它自己传进去（dsh-tools/src/index.ts：view(scope) 按钥匙身份找这一层）。
   * 不带是全局那一层——挂在 agent 作用域里的工具不在里面。
   */
  definitions(scope?: object): readonly { readonly name: string }[]
}

/** dsh-system-prompt/src/index.ts PromptSection。 */
export interface DshPromptSection {
  readonly name: string
  readonly order: number
  readonly interpolate?: boolean
  readonly text: string | ((context: { agent?: DshAgent }) => string)
}

/** dsh-storage-domain/src/domain.ts KvTable（和内核的 KvTablePort 同形）。 */
export interface DshKvTable<K extends string = string, V = unknown> {
  get(key: K): V | undefined
  entries(): IterableIterator<[K, V]>
  keys(): IterableIterator<K>
  readonly size: number
  put(key: K, value: V): Promise<void>
  delete(key: K): Promise<boolean>
  update(key: K, fn: (current: V) => V): Promise<V>
}
/** dsh-storage-domain/src/spec.ts DomainSpec。 */
export interface DshDomainSpec {
  readonly name: string
  readonly version: number
  readonly layout?: 'single' | 'per-record'
  readonly tables: Record<string, { readonly valueSchema: { parse(value: unknown): unknown } }>
}
export interface DshDomain {
  table(name: string): DshKvTable
  close(): Promise<void>
}

/** dsh-client-connection/src/rpc.ts ConnectionFetchRoute。 */
export interface DshFetchRoute {
  readonly path: string
  readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
  readonly requestBody: 'buffered' | 'streaming'
  readonly fetch: (request: Request) => Promise<Response>
}

/** 社区里查冷会话的办法（ds-bot coordination.js：`ctx.sessionQuery.inspectSession`）。有就用，没有就算了。 */
export interface DshSessionQuery {
  inspectSession(sessionId: string, read: (session: DshSession | undefined) => readonly DshSessionEvent[], signal: AbortSignal): Promise<readonly DshSessionEvent[]>
}

/** Cordis 的 Context，只列用到的。 */
export interface DshContext {
  readonly logger?: { info(message: string): void; warn(message: string): void; error(message: string): void }
  get(name: string): unknown
  effect(setup: () => unknown, label?: string): unknown
  on(name: string, listener: (...args: any[]) => unknown): () => void
  inject(names: readonly string[], callback: (ctx: DshContext) => unknown): unknown
  agents?: DshAgentRegistry
  sessions?: DshSessionStore
  tools?: DshToolsService
  systemPrompt?: { section(section: DshPromptSection): () => void }
  subagents?: DshSubagents
  skills?: { list?: (...args: unknown[]) => unknown }
  sessionQuery?: DshSessionQuery
  storageDomain?: { open(spec: DshDomainSpec): Promise<DshDomain> }
  connection?: { fetch: { register(route: DshFetchRoute): () => Promise<void> } }
}
