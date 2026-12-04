/**
 * 冷恢复时的安静错（W280 的 C4 笔记；W284 修 B + C）。
 *
 * 病：队伍是用宿主默认模型生的。宿主关掉、用户在配置层把宿主默认清掉、再开——图纸写着“一切正常 · 3 位队员等着接活”，
 * 底栏也是“一切正常”。跟队员说话回“成功”、队员还回了话；可队长其实叫不醒：宿主里它一路撞「没有模型」，
 * 这件事只走了一条 4.5 秒就没了的提示条，图纸状态从头到尾不知道。用户没有任何办法知道该去配模型。
 *
 * 这里走的就是真路（和 default-model.test.ts 同一个架子）：真的 Cordis Context、真的 apply()、真的通道路由、真的推送流。
 * 假的只有宿主，而且宿主能“重启”：会话里记下的路线、攒着的收件箱放在一份跨宿主共享的账上，关了宿主它还在。
 *   - registry.create / resume 都照宿主的规矩（agent-loop index.ts:631–638）：造好 agent 先跑 setup，再登记；
 *     setup 抛了就不登记，收件箱原样留着（宿主的注释：Failed initialization must not release queued input into a new turn）。
 *   - 路线照宿主的 AgentModel（model-selection.ts）：会话里记下的 ＞ agentOptions 兜底；都没有，current() 回 undefined。
 *   - subagents.prompt 照宿主的规矩（dsh-subagent manager.ts → control.ts rejectPrompt）：树根不活着就不收。
 *
 * 七步照 C4 笔记：出生（宿主默认）→ 硬关 → 宿主默认被清掉 → 重启 → 没人碰之前图纸就该说“需要你”→
 * 跟队员、跟队长说话回的都是那两句，谁的话都没送到、队长没被叫醒 → 这件事推给了界面。
 * 外加五条：不重启当场配回去、跟队员说话就好；配回去按“试一次”也好；会话里记着路线的队长不误拒；会话存储晚到也核；活着的队员出错图纸也知道。
 * 内核这一侧（标记怎么立、怎么清、怎么投影）的测试在 core/test/kernel.test.ts 和 birth-refused.test.ts。
 *
 * 常驻说明的字是占位的：没模型那一类照抄 Athena 已定稿的两句（phrases.ts），一般出错那一类借代码里现有的两句。定稿权在 Athena。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { createMemoryStore, type StorePort, type TeamSpec } from '../../core/src/index.ts'
import type { CommandReceipt, Push, ReadOp, SheetSummary, SheetView } from '../../contract/src/index.ts'
import { API_VERSION } from '../../contract/src/schema.ts'
import { API_ACCEPT_HEADER, COMMAND_PATH, EVENTS_PATH, parseSseChunks, READ_PATHS } from '../../contract/src/wire.ts'
import type { DshAgent, DshAgentRegistry, DshContentBlock, DshContext, DshDomain, DshDomainSpec, DshFetchRoute, DshKvTable, DshMessage, DshModel, DshModelSelection, DshResumeAgentOptions, DshSubagents } from '../src/dsh.ts'
import { apply, inject, name as pluginName, type PantheonConfig } from '../src/index.ts'
import { BIRTH_REFUSED } from '../src/phrases.ts'

// 宿主的 ToolsService 取运行时。类型这一层对它一无所知（环境声明把这个模块名的类型整个遮住了，和 default-model.test.ts 同一条理由）。
const { ToolsService } = await import('@deepseek-ai/dsh-tools') as unknown as { ToolsService: new (ctx: Context) => { register(definition: object): () => void } }

/** 真的 Cordis Context，同时当我们的 DshContext 用。只在这一处断言。 */
const asDsh = (ctx: Context): Context & DshContext => ctx as Context & DshContext

const SPEC: TeamSpec = {
  id: 'demo',
  name: '做 PPT',
  purpose: '做一份汇报用的 PPT',
  captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '' },
  members: [
    { name: '甲', duty: '管资料', charter: '你是甲。', bounds: '' },
    { name: '乙', duty: '做版式', charter: '你是乙。', bounds: '' },
  ],
}

/** 一份队伍档案：写成临时文件交给插件（config.team 是个路径）。整个文件共用这一份，跑完删掉。 */
const teamFile = join(mkdtempSync(join(tmpdir(), 'pantheon-quiet-error-')), 'team.json')
writeFileSync(teamFile, JSON.stringify(SPEC), 'utf8')
after(() => { rmSync(dirname(teamFile), { recursive: true, force: true }) })

/** 宿主默认模型服务的最小形状（dsh-agent-default-model：AgentDefaultModelConfig.currentSelection()）。字段可缺。 */
type Selection = { provider?: string; model?: string; reasoningEffort?: string }
/** 头一回出生用的宿主默认。 */
const HOST = { provider: 'host-default', model: 'host-a' } as const satisfies Selection
/** 硬关那一刻队长收件箱里攒着的一句话。 */
const HOARDED = '关机前刚送到、队长还没来得及看的一句话'

type Route = { readonly provider?: string; readonly model?: string }

const textOf = (content: readonly DshContentBlock[]): string => content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('')

// ---------- 假宿主 ----------

/** 跨宿主共享的账：宿主关了它还在——落盘的就是这些。 */
interface Disk {
  /** 每个会话里记下的路线（model/selection 事件），按会话编号。 */
  readonly sessions: Map<string, DshModelSelection[]>
  /** 每个会话攒着的话（收件箱），按会话编号。 */
  readonly inbox: Map<string, string[]>
  /** 这支队伍队长的会话编号（出生那一回记下）。 */
  root: string | undefined
  /** 队员们的会话编号，按队伍档案里的次序（出生那一回记下）。 */
  members: string[]
}

type FakeAgent = Omit<DshAgent, 'ctx'> & { readonly model: DshModel }

function fakeAgent(disk: Disk, sessionId: string, route: Route | undefined): FakeAgent {
  const recorded = (): DshModelSelection[] => {
    const list = disk.sessions.get(sessionId)
    if (list !== undefined) return list
    const fresh: DshModelSelection[] = []
    disk.sessions.set(sessionId, fresh)
    return fresh
  }
  return {
    id: sessionId,
    status: 'idle',
    session: { id: sessionId, seq: 0, snapshotEvents: () => [] },
    model: {
      // 记下的（pending ?? lastUsed）＞ agentOptions 兜底（活的取值器每次都现读）；两处都没有回 undefined。
      current: () => {
        const last = recorded().at(-1)
        if (last !== undefined) return last
        const provider = route?.provider
        const model = route?.model
        return provider !== undefined && model !== undefined && provider !== '' && model !== '' ? { provider, model } : undefined
      },
      select: (selection) => { recorded().push({ ...selection }) },
    },
    followup(message) { disk.inbox.set(sessionId, [...(disk.inbox.get(sessionId) ?? []), textOf(message.content)]) },
    steer() {},
    async whenIdle() {},
  }
}

/** 推送流：照界面那样一条一条读帧。 */
interface Stream {
  /** 一直读到 `enough` 说够了（最多等 ms 毫秒），回到那一刻为止收到的每一条推送。 */
  until(enough: (pushes: Push[]) => boolean, ms?: number): Promise<Push[]>
}

interface Boot {
  /** 宿主此刻的默认模型；测试直接改它（= 用户在“设置 → 模型”里换了或清了）。 */
  readonly defaults: { selection: Selection | undefined }
  /** 宿主里此刻活着的 agent，按会话编号（重启后是新的、空的一本）。 */
  readonly live: Map<string, DshAgent>
  /** registry.create 建出来的会话编号，按次序（头一个是队长）。 */
  readonly created: string[]
  /** 队员出生的会话编号，按队伍档案里的次序。 */
  readonly activated: string[]
  /** 每一回 resume 收到的选项。 */
  readonly resumes: DshResumeAgentOptions[]
  /** 宿主被叫过的次序：`create` / `resume` / `live` / `prompt`，各带会话编号。`live` = 真把谁登记成活着的。 */
  readonly calls: string[]
  /** 插件经宿主 logger 写出来的每一行。 */
  readonly lines: string[]
  /** 装插件（config 原样交给 apply），先订上推送流，再等内核起来（读总目录，200 才算）。 */
  load(config?: PantheonConfig): Promise<void>
  /** 把插件关掉（用户关掉插件开关，或者宿主退出）。 */
  unload(): Promise<void>
  /** 推送流（load 的时候开的）。 */
  stream(): Stream
  /** 会话存储这时候才好（宿主里它比插件晚到）。 */
  providePersistence(): void
  /** 宿主广播：这位 agent 出错了。 */
  emitError(sessionId: string, error: unknown): void
  /** 宿主广播：这位 agent 开始干活 / 干完了。 */
  emitStatus(sessionId: string, status: 'idle' | 'running'): void
  read<T>(op: ReadOp, args?: Record<string, string>): Promise<T>
  command(type: string, payload: Record<string, unknown>): Promise<CommandReceipt>
}

/** 等一个 Promise 最多 ms 毫秒；过了回 undefined（钟随手清掉，不拖住进程）。 */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (error: unknown) => { clearTimeout(timer); reject(error) })
  })
}

async function openStream(route: DshFetchRoute | undefined, headers: Record<string, string>, lines: string[]): Promise<Stream & { close(): Promise<void> }> {
  assert.ok(route !== undefined, `推送流该挂在 ${EVENTS_PATH}`)
  const response = await route.fetch(new Request(`http://host.test${EVENTS_PATH}`, { headers }))
  assert.equal(response.status, 200, `推送流该回 200；实际 ${response.status}`)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const parse = parseSseChunks()
  const pushes: Push[] = []
  let saidHello = false
  const take = async (): Promise<boolean> => {
    const chunk = await reader.read()
    if (chunk.done) return false
    for (const frame of parse.feed(decoder.decode(chunk.value))) {
      if (frame.event === 'hello') saidHello = true
      else if (frame.event === 'push') pushes.push(JSON.parse(frame.data) as Push)
    }
    return true
  }
  return {
    async until(enough, ms = 3000) {
      const deadline = Date.now() + ms
      while (!enough(pushes)) {
        const more = await within(take(), Math.max(1, deadline - Date.now()))
        assert.ok(saidHello, '第一帧该是 hello')
        // 等不到就说清楚界面此刻被画成什么样（最后一条图纸推送里的状态和底栏那句）。
        const last = pushes.findLast((p): p is Extract<Push, { kind: 'sheet.changed' }> => p.kind === 'sheet.changed' && p.sheetId === SPEC.id)
        const shown = last === undefined ? '（还没推过图纸）' : `${last.view.sheet.status} · ${last.view.statusLine}`
        assert.ok(more === true, `推送流里等不到要的那一条；到现在收到的推送种类：${pushes.map((p) => p.kind).join(', ') || '（一条都没有）'}\n界面此刻的样子：${shown}\n插件日志：\n${lines.slice(-25).join('\n')}`)
      }
      return [...pushes]
    },
    async close() { await reader.cancel() },
  }
}

/** 开一回宿主：一本新的活 agent 账、一份共享的盘（disk）和储物柜（store）。 */
async function boot(disk: Disk, store: StorePort, options: { selection?: Selection; persistence?: 'early' | 'late' } = {}): Promise<Boot> {
  const root = new Context()
  root.systemPrompt = new SystemPrompt(root, { includeHarnessIdentity: false })
  // 宿主的工具服务只构造、不接返回值：它构造时自己登记成 ctx.tools，出生后的挂工具要用它。
  new ToolsService(root)
  const ctx = asDsh(root)

  const lines: string[] = []
  root.logger.exporter({ export: (message) => { lines.push(`${message.type} ${message.args.map(String).join(' ')}`) } })

  const defaults = { selection: options.selection as Selection | undefined }
  const live = new Map<string, DshAgent>()
  const created: string[] = []
  const resumes: DshResumeAgentOptions[] = []
  const calls: string[] = []
  const emit = (name: string, payload: unknown): void => { (root as unknown as { emit(event: string, data: unknown): void }).emit(name, payload) }
  /** 照宿主的约定：agent 自己就是它作用域的钥匙。所以 agent 得先存在，再铸它的 ctx、填回去。 */
  const born = (bare: FakeAgent): DshAgent => Object.assign(bare, { ctx: asDsh(createScope(ctx, bare).ctx) })
  /** 登记成活着的、广播 agent/created（插件的挂工具就监听这个）。 */
  const register = (agent: DshAgent): void => {
    live.set(agent.id, agent)
    calls.push(`live ${agent.id}`)
    emit('agent/created', { agent })
  }

  const registry: DshAgentRegistry = {
    get: (id) => live.get(id),
    list: () => [...live.values()],
    async create(options) {
      calls.push(`create ${options.sessionId}`)
      created.push(options.sessionId)
      const agent = born(fakeAgent(disk, options.sessionId, options.agentOptions))
      // 先跑 setup 再登记。setup 抛了：不登记、收件箱留着、错误原样往上抛。
      await options.setup?.(agent.ctx, agent)
      register(agent)
      return { agent, dispose: async () => { live.delete(options.sessionId) } }
    },
    async resume(options) {
      resumes.push(options)
      calls.push(`resume ${options.resumeSessionId}`)
      const agent = born(fakeAgent(disk, options.resumeSessionId, options.agentOptions))
      await options.setup?.(agent.ctx, agent)
      register(agent)
      return { agent, dispose: async () => { live.delete(options.resumeSessionId) } }
    },
  }
  // 队员是队长派出来的（ctx.subagents.startActivation）。
  const activated: string[] = []
  const subagents: DshSubagents = {
    async startActivation(spec) {
      const sessionId = spec.childId ?? `member-${created.length}-${activated.length + 1}`
      activated.push(sessionId)
      const bare = fakeAgent(disk, sessionId, spec.agentOptions)
      // 它跑过开场白：宿主把用过的那条记进它的会话（lastUsed）。
      const used = bare.model.current()
      if (used !== undefined) bare.model.select({ provider: used.provider, model: used.model })
      register(born(bare))
      return { childId: sessionId, dispose: async () => { live.delete(sessionId) } }
    },
    async sendMessage() { throw new Error('this test never speaks as the captain') },
    async prompt(request) {
      calls.push(`prompt ${request.childSessionId}`)
      // 宿主的规矩：树根不活着就不收，真话留在 cause 里，外面只看 code。
      if (disk.root === undefined || !live.has(disk.root)) {
        throw Object.assign(new Error('subagent follow-up is temporarily unavailable'), { code: 'subagent/delivery-unavailable', details: { childSessionId: request.childSessionId } })
      }
      // 孩子冷着：宿主自己照描述文件里的路线恢复它。
      let member = live.get(request.childSessionId)
      if (member === undefined) {
        member = born(fakeAgent(disk, request.childSessionId, undefined))
        register(member)
      }
      const message: DshMessage = { id: `m-${calls.length}`, role: 'user', content: request.content, source: { kind: 'user' } }
      member.followup(message)
      return { messageId: message.id }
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
  root.provide('sessions', { get: () => undefined, flush: async () => true } satisfies NonNullable<DshContext['sessions']>)
  root.provide('agents', registry)
  root.provide('subagents', subagents)
  // 宿主的默认模型服务：装了才有（插件不 inject 它——没有它插件照样装得上）。
  root.provide('agentDefaultModel', { currentSelection: () => defaults.selection })
  if (options.persistence !== 'late') root.provide('sessionPersistence', {})

  const plugin = { name: pluginName, inject, apply: (ctx: Context, config: unknown) => apply(asDsh(ctx), config) }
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
  let fiber: { dispose(): Promise<void> } | undefined
  let stream: Stream & { close(): Promise<void> } | undefined
  const host: Boot = {
    defaults, live, created, activated, resumes, calls, lines,
    async load(config = {}) {
      fiber = await root.plugin(plugin, config)
      // 先订上推送流（内核还没起来），启动那一下推的每一帧都收得到——界面也是这么连的。
      stream = await openStream(routes.get(EVENTS_PATH), headers, lines)
      await body(await call(READ_PATHS.listSheets))
    },
    async unload() {
      await stream?.close()
      stream = undefined
      await fiber?.dispose()
      fiber = undefined
    },
    stream: () => {
      assert.ok(stream !== undefined, '推送流在 load 的时候才开')
      return stream
    },
    providePersistence() { root.provide('sessionPersistence', {}) },
    emitError(sessionId, error) {
      const agent = live.get(sessionId)
      assert.ok(agent !== undefined, `宿主里没有活着的 ${sessionId}，报不了它的错`)
      emit('agent/error', { agent, error })
    },
    emitStatus(sessionId, status) {
      const agent = live.get(sessionId)
      assert.ok(agent !== undefined, `宿主里没有活着的 ${sessionId}，报不了它的状态`)
      // 照宿主：先改 agent 自己的 status，再广播。
      Object.assign(agent, { status })
      emit('agent/status', { agent, status })
    },
    async read<T>(op: ReadOp, args: Record<string, string> = {}) {
      return body<T>(await call(`${READ_PATHS[op]}?${new URLSearchParams(args)}`))
    },
    async command(type: string, payload: Record<string, unknown>) {
      return body<CommandReceipt>(await call(COMMAND_PATH, { method: 'POST', body: JSON.stringify({ commandId: `cmd-${type}-${Math.random()}`, sheetId: SPEC.id, type, payload }) }))
    },
  }
  return host
}

// ---------- 小工具 ----------

/** 等到 `done` 成真（最多等 ms 毫秒，隔几毫秒看一眼；`done` 可以是异步的）；到点还不成，把 `what` 连同插件日志一起报出来。 */
async function eventually(done: () => boolean | Promise<boolean>, what: string, lines: string[], ms = 3000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await done())) {
    if (Date.now() > deadline) assert.fail(`${what}\n插件日志：\n${lines.slice(-25).join('\n')}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const sheetOf = (host: Boot): Promise<SheetView> => host.read<SheetView>('getSheet', { id: SPEC.id })
const rowOf = async (host: Boot): Promise<SheetSummary | undefined> => (await host.read<SheetSummary[]>('listSheets')).find((s) => s.id === SPEC.id)
const refusal = (receipt: CommandReceipt) => (receipt.ok ? undefined : receipt.error)
const REFUSED = { code: 'needs-you', message: BIRTH_REFUSED.message, whatYouCanDo: BIRTH_REFUSED.whatYouCanDo } as const
/** 一条推送是不是“这张图纸变成了某个样子（有人带着说明 / 没人带着说明）”的那一帧 sheet.changed。 */
const sheetChangedTo = (status: SheetView['sheet']['status'], standing: boolean) => (push: Push): boolean =>
  push.kind === 'sheet.changed' && push.sheetId === SPEC.id && push.view.sheet.status === status && (push.view.standingNotice !== undefined) === standing
/** 收到的推送里有没有那么一帧。 */
const changedTo = (status: SheetView['sheet']['status'], standing: boolean) => (got: Push[]): boolean => got.some(sheetChangedTo(status, standing))
/** 这张图纸的过程记录里记了几笔“出问题”。 */
const problemsIn = (store: StorePort): number => [...store.changes.entries()].filter(([, change]) => change.kind === 'flow.problem').length

/** 第 1–4 步：出生（用的是宿主默认）→ 硬关（队长收件箱里攒着一句）→ 宿主默认被清掉 → 重启。回第二回的宿主。 */
async function restartedEmpty(options: { persistence?: 'early' | 'late'; captainRan?: boolean } = {}): Promise<{ disk: Disk; store: StorePort; second: Boot }> {
  const disk: Disk = { sessions: new Map(), inbox: new Map(), root: undefined, members: [] }
  const store = createMemoryStore()
  // 第 1 步：出生。
  const first = await boot(disk, store, { selection: HOST })
  await first.load({ team: teamFile })
  try {
    const [root] = first.created
    assert.ok(root !== undefined, `队长该在宿主里出生；实际 create 被调 ${first.created.length} 回\n插件日志：\n${first.lines.join('\n')}`)
    disk.root = root
    assert.equal(first.activated.length, SPEC.members.length, '队员一位一位由队长派出来')
    disk.members = [...first.activated]
    if (options.captainRan === true) {
      // 队长跑过一步模型：宿主把用过的那条记进了它的会话（lastUsed）。
      first.live.get(root)!.model!.select({ provider: HOST.provider, model: HOST.model })
    } else {
      assert.equal(disk.sessions.get(root), undefined, '队长是用宿主默认生的、一步没跑过：会话里没记下路线')
    }
    // 第 2 步：硬关——关的那一刻队长收件箱里攒着一句话。
    disk.inbox.set(root, [HOARDED])
  } finally {
    await first.unload()
  }
  // 第 3 步：配置层把宿主默认改回“关”（新宿主没有默认模型）。第 4 步：重启。
  const second = await boot(disk, store, { persistence: options.persistence ?? 'early' })
  await second.load({ team: teamFile })
  return { disk, store, second }
}

// ---------- 七步 ----------

test('C4 七步：宿主默认被清掉后重启——没人碰之前图纸就说“需要你”；跟队员、跟队长说话回的都是那两句，谁的话都没送到', async () => {
  const { disk, store, second } = await restartedEmpty()
  try {
    const root = disk.root!
    // 第 4 步之后：内核一起来就核了一遍冷着的队长还叫不叫得醒。叫不醒这件事推给了界面，不用等人来问。
    const pushes = await second.stream().until(changedTo('needs-you', true))
    assert.equal(pushes.some((p) => p.kind === 'error'), false, '这一类不另发提示条：页头下的说明和回执已经说了')
    const view = await sheetOf(second)
    assert.equal(view.sheet.status, 'needs-you', '图纸说“需要你”，不是“一切正常”')
    assert.equal(view.statusLine, BIRTH_REFUSED.message, '底栏写那一句（和说明条第一行是同一句）')
    assert.deepEqual(view.standingNotice, { reason: 'node-problem', message: BIRTH_REFUSED.message, whatYouCanDo: BIRTH_REFUSED.whatYouCanDo }, '页头正下方那条常驻说明')
    const captain = view.nodes.find((n) => n.kind === 'captain')!
    const yi = view.nodes.find((n) => n.name === '乙')!
    assert.equal(captain.badge.state, 'needs-you', '队长卡角标说“需要你”')
    assert.equal(captain.badge.note, BIRTH_REFUSED.message)
    // “试一次”不暗：暗了，用户照第二句配好模型之后就没法“再试一次”，标记也就没人来清（它只在队长被叫活时清）。按下去回什么，见下面第 4 条和“按试一次”那条。
    assert.equal(view.canRun, true)
    const row = await rowOf(second)
    assert.equal(row?.status, 'needs-you')
    assert.equal(row?.counts.needsYou, 1, '总目录“需要我”数上它')
    // 队长试叫了一回、没叫活：宿主里一个活着的都没有，它攒着的那句话原样留着。
    assert.equal(second.resumes.length, 1, `启动时该试叫一回；实际 resume 被调 ${second.resumes.length} 回`)
    assert.equal(second.calls.filter((c) => c.startsWith('live ')).length, 0, '谁都没被登记成活着的')
    assert.equal(second.live.size, 0)
    assert.deepEqual(disk.inbox.get(root), [HOARDED], '队长攒着的话没被读走、也没丢')

    // 第 5、6 步：跟队员乙说话、跟队长说话、点队长的名牌、开始——回的都是那两句，不是“成功”。
    const said = [
      await second.command('node.talk', { nodeId: yi.id, text: '在吗' }),
      await second.command('node.talk', { nodeId: captain.id, text: '在吗' }),
      await second.command('domain.talk', { domainId: view.captain.id, text: '在吗' }),
      await second.command('run.start', { id: SPEC.id, input: '做一份 PPT' }),
    ]
    said.forEach((receipt, i) => assert.deepEqual(refusal(receipt), REFUSED, `第 ${i + 1} 条该被拒、回那两句；实际：${JSON.stringify(receipt)}`))
    // 谁的话都没送到：队员那儿没收到，话没往队员那儿送，队长还是没被叫活，它攒着的那句还在。
    assert.equal(second.calls.filter((c) => c.startsWith('prompt ')).length, 0, '队长叫不活，话不该往队员那儿送')
    assert.equal(disk.inbox.get(disk.members[1]!), undefined, '乙什么都没收到')
    assert.equal(second.live.size, 0)
    assert.deepEqual(disk.inbox.get(root), [HOARDED])
    // 被拒了四回，过程记录和队长的对话里这件事各只记一笔（同一句、中间没好过，不重写）。对话里那句照内核的老规矩带名字（「队长」遇到一个问题：…）。
    assert.equal(problemsIn(store), 1, `过程记录里只该有一笔“出问题”；实际 ${problemsIn(store)}`)
    const talk = () => second.read<{ messages: Array<{ by: string; text: string }> }>('getConversation', { sheetId: SPEC.id, target: JSON.stringify({ kind: 'node', id: captain.id }) })
    const systemNotes = async (): Promise<string[]> => (await talk()).messages.filter((m) => m.by === 'system').map((m) => m.text)
    // 说明是内核记下位置之后才排进对话的：等它出现，再等一小会儿确认没有第二条。
    await eventually(async () => (await systemNotes()).length > 0, '队长的对话里该有一条系统说明', second.lines)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(await systemNotes(), [`「队长」遇到一个问题：${BIRTH_REFUSED.message}`])
    // 这是一件“需要你”的事，不是内核坏了：日志里不按内部错误带栈地报。
    assert.equal(second.lines.some((line) => line.startsWith('error pantheon: could not wake root agent')), false, `叫不醒是意料之中的拒绝，不该记成内部错误；实际：\n${second.lines.join('\n')}`)
  } finally {
    await second.unload()
  }

  // 照第二句做：配好 AI，把插件关掉再打开。队伍活过来，说明没了。
  const third = await boot(disk, store, { selection: HOST })
  await third.load({ team: teamFile })
  try {
    const view = await sheetOf(third)
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.standingNotice, undefined, '说明没了')
    assert.notEqual(view.statusLine, BIRTH_REFUSED.message)
    assert.equal(view.canRun, true)
    assert.equal((await rowOf(third))?.counts.needsYou, 0)
    assert.equal(third.live.size, 0, '有路线的时候启动不去叫醒它：队长还是冷着，等人来跟它说话')
    // 现在跟队员说话：队长叫得活了，话送到了。
    const yi = view.nodes.find((n) => n.name === '乙')!
    const receipt = await third.command('node.talk', { nodeId: yi.id, text: '在吗' })
    assert.equal(receipt.ok, true, `该说得通了；实际：${JSON.stringify(receipt)}\n插件日志：\n${third.lines.join('\n')}`)
    assert.equal(third.live.has(disk.root!), true)
    assert.ok((disk.inbox.get(disk.members[1]!) ?? []).some((text) => text.includes('在吗')), '话到了乙手里')
  } finally {
    await third.unload()
  }
})

test('不重启、当场把宿主默认配回去：再跟队员说话，队长叫得活了，它身上那个标记当场清掉、推给界面', async () => {
  const { disk, second } = await restartedEmpty()
  try {
    await second.stream().until(changedTo('needs-you', true))
    const refused = await sheetOf(second)
    assert.equal(refused.sheet.status, 'needs-you')
    // 用户在“设置 → 模型”里选了一个（活取值器每次都现读，不用重启插件）。
    second.defaults.selection = HOST
    const yi = refused.nodes.find((n) => n.name === '乙')!
    const receipt = await second.command('node.talk', { nodeId: yi.id, text: '在吗' })
    assert.equal(receipt.ok, true, `该说得通了；实际：${JSON.stringify(receipt)}\n插件日志：\n${second.lines.join('\n')}`)
    await second.stream().until(changedTo('idle', false))
    const view = await sheetOf(second)
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.standingNotice, undefined)
    assert.equal(view.canRun, true)
    assert.equal(view.nodes.find((n) => n.kind === 'captain')!.badge.state, 'idle')
    assert.equal((await rowOf(second))?.counts.needsYou, 0)
    assert.equal(second.live.has(disk.root!), true)
  } finally {
    await second.unload()
  }
})

test('不重启、当场把宿主默认配回去：按“试一次”，队长叫得活了、说明当场清掉，这一轮照常开始', async () => {
  const { disk, store, second } = await restartedEmpty()
  try {
    await second.stream().until(changedTo('needs-you', true))
    // 还没配：按下去回的还是那两句（同一个结果，不再往宿主里走恢复），一个字不记。
    const still = await second.command('run.start', { id: SPEC.id, input: '做一份 PPT' })
    assert.deepEqual(refusal(still), REFUSED, `还没配 AI，开始该被拒、回那两句；实际：${JSON.stringify(still)}`)
    assert.equal(second.resumes.length, 1, `刚拒过、宿主默认还空着，不该再去恢复会话；实际 resume 被调 ${second.resumes.length} 回`)
    // 用户在“设置 → 模型”里选了一个（活取值器每次都现读，不用重启插件）。再按一次：队长叫得活，标记当场清，话送到了。
    second.defaults.selection = HOST
    const receipt = await second.command('run.start', { id: SPEC.id, input: '做一份 PPT' })
    assert.equal(receipt.ok, true, `该开始了；实际：${JSON.stringify(receipt)}\n插件日志：\n${second.lines.join('\n')}`)
    assert.equal(second.live.has(disk.root!), true, '队长被叫活了')
    assert.ok((disk.inbox.get(disk.root!) ?? []).some((text) => text.includes('做一份 PPT')), '“开始一轮”的话到了队长手里')
    const view = await sheetOf(second)
    assert.equal(view.standingNotice, undefined, '说明当场没了')
    assert.equal(view.sheet.status, 'working', '刚开始一轮：队长在读要求，图纸在“正在工作”')
    assert.equal(view.nodes.find((n) => n.kind === 'captain')!.badge.state, 'working')
    assert.equal((await rowOf(second))?.counts.needsYou, 0)
    assert.equal(problemsIn(store), 1, `这一路只记一笔“出问题”；实际 ${problemsIn(store)}`)
  } finally {
    await second.unload()
  }
})

test('会话里记着路线的队长不误拒：宿主默认空了，它照旧叫得活、身上不留标记（启动时会被试叫一回）', async () => {
  const { disk, store, second } = await restartedEmpty({ captainRan: true })
  try {
    // 代价如实写在这里：启动时它被叫醒了一回（核它还叫不叫得醒，只有真叫一回才知道）。等那一下落地。
    await eventually(() => second.live.has(disk.root!), '队长该被试叫活', second.lines)
    const view = await sheetOf(second)
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.standingNotice, undefined, '叫得活的队长不该带标记')
    assert.notEqual(view.statusLine, BIRTH_REFUSED.message)
    assert.equal(view.canRun, true)
    assert.equal(view.nodes.find((n) => n.kind === 'captain')!.badge.state, 'idle')
    assert.equal((await rowOf(second))?.counts.needsYou, 0)
    assert.equal(problemsIn(store), 0, '过程记录里不该有“出问题”')
    // 代价如实写在这里：启动时它被叫醒了一回（核它还叫不叫得醒，只有真叫一回才知道）。
    assert.equal(second.live.has(disk.root!), true, '队长被试叫活了')
    assert.equal(second.calls.filter((c) => c.startsWith('live ')).length, 1)
  } finally {
    await second.unload()
  }
})

test('会话存储比插件晚到：等它到了再核，没人碰图纸也自己变成“需要你”', async () => {
  const { second } = await restartedEmpty({ persistence: 'late' })
  try {
    assert.equal(second.resumes.length, 0, '会话存储没好，不该去叫')
    second.providePersistence()
    await second.stream().until(changedTo('needs-you', true))
    const view = await sheetOf(second)
    assert.equal(view.sheet.status, 'needs-you')
    assert.deepEqual(view.standingNotice, { reason: 'node-problem', message: BIRTH_REFUSED.message, whatYouCanDo: BIRTH_REFUSED.whatYouCanDo })
    assert.equal(second.live.size, 0)
  } finally {
    await second.unload()
  }
})

// ---------- C：活着的队员出错，图纸也知道 ----------

test('活着的队员出了错：图纸知道“这位队员身上刚出过错”，说明留在页头下，不只是一闪而过的提示条；它又动起来才清', async () => {
  const disk: Disk = { sessions: new Map(), inbox: new Map(), root: undefined, members: [] }
  const host = await boot(disk, createMemoryStore(), { selection: HOST })
  await host.load({ team: teamFile })
  try {
    disk.root = host.created[0]!
    disk.members = [...host.activated]
    const yi = disk.members[1]!
    const before = await sheetOf(host)
    assert.equal(before.sheet.status, 'idle')
    assert.equal(before.standingNotice, undefined)
    // 宿主报这位队员出错了（和以前一模一样的事件、一模一样的翻译）。图纸那一下先到（标记一立就推），出错推送随后到。
    host.emitError(yi, new Error('fetch failed'))
    const PROBLEM = '「乙」遇到一个问题：连不上 AI'
    const pushes = await host.stream().until((got) => changedTo('needs-you', true)(got) && got.some((p) => p.kind === 'error' && p.error.message === PROBLEM))
    const view = await sheetOf(host)
    const member = view.nodes.find((n) => n.name === '乙')!
    assert.equal(member.badge.state, 'needs-you', '乙的角标')
    assert.equal(member.badge.note, '遇到一个问题：连不上 AI')
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal(view.statusLine, PROBLEM, '底栏不再写“一切正常”')
    assert.deepEqual(view.standingNotice, { reason: 'node-problem', message: PROBLEM, whatYouCanDo: '过一会儿再看；还在的话，看看过程记录' })
    assert.equal(view.canRun, true, '队员出一回错不该暗掉“试一次”：它可能只是网络抖了一下')
    assert.equal((await rowOf(host))?.counts.needsYou, 1)
    // 提示条照旧有（以前就有的那一条不拿掉）；图纸那一下排在它前面。
    assert.ok(pushes.findIndex(sheetChangedTo('needs-you', true)) < pushes.findIndex((p) => p.kind === 'error'), `图纸该先于提示条说话；实际次序：${pushes.map((p) => p.kind).join(', ')}`)
    // 它又动起来了（宿主报 running）：标记当场清、推给界面。
    host.emitStatus(yi, 'running')
    await host.stream().until(changedTo('working', false))
    const back = await sheetOf(host)
    assert.equal(back.sheet.status, 'working')
    assert.equal(back.standingNotice, undefined, '它又动起来了，说明自己没了')
    assert.equal(back.nodes.find((n) => n.name === '乙')!.badge.state, 'working')
    assert.equal((await rowOf(host))?.counts.needsYou, 0)
  } finally {
    await host.unload()
  }
})
