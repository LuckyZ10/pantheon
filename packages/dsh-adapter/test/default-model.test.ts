/**
 * 不配 modelRoute 就用宿主默认模型；两样都没有，出生前就拒（W242 定，Daedalus；W250 修）。
 *
 * 以前 agents.ts 的注释写“不配就用宿主默认”，其实不成立：宿主（DSH 0.2.2-rc.5）的默认模型只有它自己的网页入口和 headless 读，
 * 经 ctx.agents.create 造的 agent 谁都不给配。于是不配 modelRoute 时会话照建，等真要发请求才在宿主里报
 * “has no provider/model”；图纸一直“正在组队”，底栏却写“一切正常”，用户没有任何办法知道该去配模型。
 *
 * 这里走的是真路（和 reload-order.test.ts 同一个架子）：真的 Cordis Context、真的 apply()、真的通道路由。
 * 假的只有宿主服务：agent 注册表（记下 create 被调了几回、收到的 agentOptions 是什么）、储物柜（内存）、通道（不起网络）、
 * 以及可选的“默认模型”服务（dsh-agent-default-model 的最小形状：一个 currentSelection()）。
 *
 * 三条路各一条，外加“配好之后活过来”：
 *   1. 配了 modelRoute：用它，而且是固定的一条——宿主默认后来变了也不跟；
 *   2. 没配、宿主默认有：用宿主默认，拿到的是**活的取值器**（宿主给自己配的 agent 就是这么做的，session-controller agent.ts:453–461）；
 *   3. 两样都没有：create 一次都没被调（宿主里没建会话）；插件没哑（这一抛不进 ready）；图纸说“需要你”、底栏写那句、
 *      名牌照旧是圈名（长句不进名牌）、总目录数上它；跟它说话、点名牌、开始，回的都是那两句；
 *   4. 被拒之后配一个默认模型、把插件关掉再打开：队伍活过来，记着的原因清掉。
 *
 * 类型上同 tools-mount.test.ts：宿主的 ToolsService 只拿得到运行时（环境声明把那个模块名的类型整个遮住了），
 * 下面 HostToolsService 是给测试用的最小形状；Context 和我们的 DshContext 碰面的地方只断言一次（asDsh）。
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
import type { CommandReceipt, ReadOp, SheetSummary, SheetView } from '../../contract/src/index.ts'
import { API_VERSION } from '../../contract/src/schema.ts'
import { API_ACCEPT_HEADER, COMMAND_PATH, READ_PATHS } from '../../contract/src/wire.ts'
import type { DshAgent, DshAgentRegistry, DshContext, DshDomain, DshDomainSpec, DshFetchRoute, DshKvTable, DshMessage } from '../src/dsh.ts'
import { apply, inject, name as pluginName, type PantheonConfig } from '../src/index.ts'
import { BIRTH_REFUSED } from '../src/phrases.ts'

// 宿主的 ToolsService 取运行时。类型这一层对它一无所知（环境声明把这个模块名的类型整个遮住了，见文件头），只能明写“按未知的转”。
const { ToolsService } = await import('@deepseek-ai/dsh-tools') as unknown as { ToolsService: new (ctx: Context) => HostToolsService }

/** 真的 Cordis Context，同时当我们的 DshContext 用（和 reload-order.test.ts 同一处、同一条理由）。只在这一处断言。 */
const asDsh = (ctx: Context): Context & DshContext => ctx as Context & DshContext

/** 宿主 ToolsService 上这个测试真用到的几个成员（照 dsh-tools/src/index.ts 抄的最小形状）。 */
interface HostToolsService {
  register(definition: object): () => void
}

const SPEC: TeamSpec = {
  id: 'demo',
  name: '做 PPT',
  purpose: '做一份汇报用的 PPT',
  captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '' },
  members: [{ name: '甲', duty: '管资料', charter: '你是甲。', bounds: '' }],
}

/** 一份队伍档案：写成临时文件交给插件（config.team 是个路径）。整个文件共用这一份，跑完删掉。 */
const teamFile = join(mkdtempSync(join(tmpdir(), 'pantheon-default-model-')), 'team.json')
writeFileSync(teamFile, JSON.stringify(SPEC), 'utf8')
after(() => { rmSync(dirname(teamFile), { recursive: true, force: true }) })

/**
 * 宿主默认模型服务的最小形状（dsh-agent-default-model/src/index.ts：AgentDefaultModelConfig.currentSelection()）。
 * 字段可缺：宿主的配置引用对「没给」回的就是 undefined（cosmokit volatile.ts:10「including undefined for an absent value」），
 * 服务在、组合时没给 provider/model 就是这种样子。
 */
interface HostDefaultModel {
  /** 宿主此刻记着的默认模型；undefined = 这个服务不在或回不了。 */
  selection: { provider?: string; model?: string; reasoningEffort?: string } | undefined
}

/** create 被调时收到的 agentOptions 原样（可能带活取值器，所以读的时候才取值）。 */
interface Created {
  sessionId: string
  route: () => { provider?: string; model?: string; reasoningEffort?: string } | undefined
}

interface FakeHost {
  /** 宿主的默认模型服务；测试直接改它的 selection（= 用户在“设置 → 模型”里换了一个）。 */
  readonly defaults: HostDefaultModel
  /** registry.create 被调的每一回。 */
  readonly created: Created[]
  /** subagents.startActivation 被调的每一回：会话编号 + 收到的 agentOptions。 */
  readonly activated: Created[]
  /** 宿主里活着的 agent，按会话编号。 */
  readonly live: Map<string, DshAgent>
  /** 插件经宿主 logger 写出来的每一行。 */
  readonly lines: string[]
  /** 那支队伍此刻的整张图纸。 */
  sheet(): Promise<SheetView>
  /** 装插件（config 原样交给 apply），等到内核起来（读总目录，200 才算）。 */
  load(config?: PantheonConfig): Promise<void>
  /** 把插件关掉（用户关掉插件开关）。 */
  unload(): Promise<void>
  read<T>(op: ReadOp, args?: Record<string, string>): Promise<T>
  command(type: string, payload: Record<string, unknown>): Promise<CommandReceipt>
}

async function fakeHost(store: StorePort, options: { defaultModelService?: boolean } = {}): Promise<FakeHost> {
  const root = new Context()
  root.systemPrompt = new SystemPrompt(root, { includeHarnessIdentity: false })
  // 宿主的工具服务只构造、不接返回值：它构造时自己登记成 ctx.tools，出生后的挂工具要用它。
  new ToolsService(root)
  const ctx = asDsh(root)

  const lines: string[] = []
  root.logger.exporter({ export: (message) => { lines.push(`${message.type} ${message.args.map(String).join(' ')}`) } })

  const defaults: HostDefaultModel = { selection: undefined }
  const created: Created[] = []
  const activated: Created[] = []
  const agents = new Map<string, DshAgent>()
  // 宿主广播 agent/created。宿主的 emit 是泛型，只收已声明的事件名（和 asDsh 同一条理由），只在这一处断言。
  const emitCreated = (agent: DshAgent): void => { (root as unknown as { emit(name: string, payload: { agent: DshAgent }): void }).emit('agent/created', { agent }) }

  const registry: DshAgentRegistry = {
    get: (id) => agents.get(id),
    list: () => [...agents.values()],
    async create(options) {
      const route = options.agentOptions
      created.push({ sessionId: options.sessionId, route: () => route })
      // 照宿主的约定：agent 自己就是它作用域的钥匙。所以 agent 得先存在，再铸它的 ctx、填回去。
      const base = {
        id: options.sessionId,
        status: 'idle' as const,
        session: { id: options.sessionId, seq: 0, snapshotEvents: () => [] },
        followup(_message: DshMessage) {},
        steer() {},
        async whenIdle() {},
      }
      const agent = Object.assign(base, { ctx: asDsh(createScope(ctx, base).ctx) })
      agents.set(options.sessionId, agent)
      options.setup?.(agent.ctx, agent)
      // 宿主造好一位 agent 会广播 agent/created；插件的挂工具就监听这个。
      emitCreated(agent)
      return { agent, dispose: async () => { agents.delete(options.sessionId) } }
    },
    async resume() { throw new Error('this test never wakes a cold agent') },
  }
  // 队员是队长派出来的（ctx.subagents.startActivation）。照宿主的做法：真造一位活着的子 agent、广播 agent/created，记下收到的 agentOptions。
  const subagents: NonNullable<DshContext['subagents']> = {
    async startActivation(spec) {
      const route = spec.agentOptions
      const sessionId = spec.childId ?? `child-${agents.size + 1}`
      activated.push({ sessionId, route: () => route })
      const base = {
        id: sessionId,
        status: 'idle' as const,
        session: { id: sessionId, seq: 0, snapshotEvents: () => [] },
        followup(_message: DshMessage) {},
        steer() {},
        async whenIdle() {},
      }
      const agent = Object.assign(base, { ctx: asDsh(createScope(ctx, base).ctx) })
      agents.set(sessionId, agent)
      emitCreated(agent)
      return { childId: sessionId, dispose: async () => { agents.delete(sessionId) } }
    },
    async sendMessage() { throw new Error('this test never wakes a cold member') },
    async prompt() { throw new Error('this test never prompts a member') },
  }

  const state = { closed: 0 }
  const storageDomain: NonNullable<DshContext['storageDomain']> = {
    async open(spec: DshDomainSpec): Promise<DshDomain> {
      if (spec.name !== 'pantheon') throw new Error(`unexpected storage domain: ${String(spec.name)}`)
      return {
        table: (table) => store[table as keyof StorePort] as unknown as DshKvTable,
        close: async () => { state.closed += 1 },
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
  if (options.defaultModelService !== false) {
    root.provide('agentDefaultModel', { currentSelection: () => defaults.selection })
  }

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
    // 断言信息带上插件日志的尾部（含 debug 栈）：读失败时一眼看见真栈，不用再猜。
    assert.equal(response.status, 200, `该回 200；实际 ${response.status} ${text}\n插件日志：\n${lines.slice(-25).join('\n')}`)
    return JSON.parse(text) as T
  }
  const host: FakeHost = {
    defaults, created, activated, live: agents, lines,
    async load(config = {}) {
      fiber = await root.plugin(plugin, config)
      await body(await call(`${READ_PATHS.listSheets}`))
    },
    async unload() {
      await fiber?.dispose()
      fiber = undefined
    },
    // getSheet 的参数名是 id，不是 sheetId（内核如实回“不知道你说的是哪张图纸”）——只在这里写一遍。
    sheet: () => host.read<SheetView>('getSheet', { id: SPEC.id }),
    async read<T>(op: ReadOp, args: Record<string, string> = {}) {
      return body<T>(await call(`${READ_PATHS[op]}?${new URLSearchParams(args)}`))
    },
    async command(type: string, payload: Record<string, unknown>) {
      return body<CommandReceipt>(await call(COMMAND_PATH, { method: 'POST', body: JSON.stringify({ commandId: `cmd-${type}-${Math.random()}`, sheetId: SPEC.id, type, payload }) }))
    },
  }
  return host
}

/** 通道里读出来那支队伍在总目录上的那一张。 */
const demoRow = (sheets: SheetSummary[]): SheetSummary | undefined => sheets.find((s) => s.id === SPEC.id)

/** 去掉 Cordis 的 scope 层：agent.ctx.tools 到底看得见什么不重要，这里只保证造得出一位活着的 agent。 */
test('路 1：配了 modelRoute 就用它，而且是固定的一条——宿主默认后来变了也不跟', async () => {
  const host = await fakeHost(createMemoryStore())
  host.defaults.selection = { provider: 'host-default', model: 'host-a' }
  await host.load({ team: teamFile, modelRoute: { provider: 'mine', model: 'm1' } })
  try {
    assert.ok(host.created.length >= 1, `队长该在宿主里出生；实际 create 被调 ${host.created.length} 回\n插件日志：\n${host.lines.join('\n')}`)
    const seen = new Set<string>()
    for (const born of host.created) {
      const route = born.route()
      assert.ok(route !== undefined, '每一位出生都该带着路线')
      seen.add(`${route.provider}/${route.model}`)
    }
    assert.deepEqual([...seen], ['mine/m1'], '队长和队员用的都是显式配的那条')
    assert.ok(host.activated.length >= 1, '队员该由队长派出来')
    for (const born of host.activated) assert.equal(`${born.route()?.provider}/${born.route()?.model}`, 'mine/m1')
    // 用户后来在宿主里换了默认模型：这支队伍不跟——它配的是固定的那条。
    host.defaults.selection = { provider: 'host-default', model: 'host-b' }
    for (const born of [...host.created, ...host.activated]) assert.equal(`${born.route()?.provider}/${born.route()?.model}`, 'mine/m1', '显式的路线不跟着宿主默认变')
  } finally {
    await host.unload()
  }
})

test('路 2：没配 modelRoute、宿主有默认模型 → 用宿主默认，而且是活的：宿主换了默认，它跟着换', async () => {
  const host = await fakeHost(createMemoryStore())
  host.defaults.selection = { provider: 'host-default', model: 'host-a', reasoningEffort: 'high' }
  await host.load({ team: teamFile })
  try {
    assert.ok(host.created.length >= 1, `队长该在宿主里出生；实际 create 被调 ${host.created.length} 回\n插件日志：\n${host.lines.join('\n')}`)
    assert.ok(host.activated.length >= 1, '队员该由队长派出来')
    for (const born of host.created) {
      const route = born.route()
      assert.ok(route !== undefined, '队长出生该带着路线')
      assert.equal(`${route.provider}/${route.model}`, 'host-default/host-a', '生下来用的是宿主此刻的默认')
      assert.equal(route.reasoningEffort, 'high', '宿主默认带着推理档位的，原样带上')
    }
    for (const born of host.activated) {
      const route = born.route()
      assert.ok(route !== undefined, '队员出生该带着路线')
      assert.equal(`${route?.provider}/${route?.model}`, 'host-default/host-a', '队员用的也是宿主默认')
    }
    // 用户在“设置 → 模型”里换了一个。活取值器每次读都现问宿主——已出生的 agent 手里那份也跟着变。
    host.defaults.selection = { provider: 'host-default', model: 'host-b' }
    for (const born of [...host.created, ...host.activated]) assert.equal(born.route()?.model, 'host-b', '宿主换了默认，agentOptions 读出来的就是新的')
  } finally {
    await host.unload()
  }
})

test('路 3：没配 modelRoute、宿主也没有默认模型 → 出生前就拒：宿主里没建会话，插件没哑，图纸上说为什么', async () => {
  const store = createMemoryStore()
  const host = await fakeHost(store)
  // debug 打开：通道里的内部错误带栈写进宿主日志（config.debug），断言信息里就看得见真栈。
  await host.load({ team: teamFile, debug: true })
  try {
    // 宿主里一个会话都没建。
    assert.equal(host.created.length, 0, 'create 不该被调')
    assert.equal(host.live.size, 0, '宿主里不该有活着的 agent')
    assert.equal(host.activated.length, 0, '队员不该被派出来')
    // 这一抛没进 ready：内核起来了，读写都通。
    assert.ok(host.lines.includes('info pantheon: kernel ready'), `插件该照常起来；实际：\n${host.lines.join('\n')}`)
    assert.ok(!host.lines.some((line) => line.startsWith('error pantheon: could not start')), `出生被拒不该让插件起不来；实际：\n${host.lines.join('\n')}`)
    // 原因记在图纸档案上（不只日志）。
    const sheet = store.sheets.get(SPEC.id)
    assert.ok(sheet !== undefined, '图纸该建好')
    assert.equal(sheet.birthRefused?.message, BIRTH_REFUSED.message, '档案上记着“现在怎么了”')
    assert.equal(sheet.birthRefused?.whatYouCanDo, BIRTH_REFUSED.whatYouCanDo, '档案上记着“你能做什么”')
    assert.equal(sheet.assembling, true, '队伍没生出来，还是“在组队”')
    // 日志里也有那一行。
    assert.ok(host.lines.some((line) => line === `warn pantheon: team "${SPEC.id}" was not born: ${BIRTH_REFUSED.message} · ${BIRTH_REFUSED.whatYouCanDo}`), `该有一行“没出生”的警告；实际：\n${host.lines.join('\n')}`)
    // 底栏、总目录；名牌不换字。
    const view = await host.sheet()
    assert.equal(view.sheet.status, 'needs-you', '图纸说“需要你”，不是“正在组队”')
    assert.equal(view.statusLine, BIRTH_REFUSED.message, '底栏写那一句')
    assert.equal(view.canRun, false, '“试一次”暗着')
    assert.ok(view.captain.ownerId !== undefined, '队长那个圈该在')
    assert.notEqual(view.captain.name, BIRTH_REFUSED.message, '名牌不写那一句：长句进名牌会被卡片压住（Athena 定稿，W280）')
    const row = demoRow(await host.read<SheetSummary[]>('listSheets'))
    assert.ok(row !== undefined)
    assert.equal(row.counts.needsYou, 1, '总目录“需要我”数上它')
    assert.equal(row.status, 'needs-you')
    // 跟队长说话、跟队员说话、点名牌、开始：回的都是那两句。
    const captain = view.nodes.find((n) => n.kind === 'captain')!
    const member = view.nodes.find((n) => n.kind !== 'captain')!
    const said = [
      await host.command('node.talk', { nodeId: captain.id, text: '在吗' }),
      await host.command('node.talk', { nodeId: member.id, text: '在吗' }),
      await host.command('domain.talk', { domainId: view.captain.id, text: '在吗' }),
      await host.command('run.start', { id: SPEC.id, input: '做一份 PPT' }),
    ]
    said.forEach((receipt, i) => {
      assert.equal(receipt.ok, false, `第 ${i + 1} 条该被拒`)
      assert.equal(receipt.error.code, 'needs-you', `第 ${i + 1} 条的拒绝理由该是“需要你”`)
      assert.equal(receipt.error.message, BIRTH_REFUSED.message, `第 ${i + 1} 条回的那一句`)
      assert.equal(receipt.error.whatYouCanDo, BIRTH_REFUSED.whatYouCanDo, `第 ${i + 1} 条回的“你能做什么”`)
    })
    // 说了四回，被拒了四回：宿主里还是一个会话都没有，谁也没收到话。
    assert.equal(host.created.length, 0)
    assert.equal(host.live.size, 0)
  } finally {
    await host.unload()
  }
})

test('宿主里连“默认模型”这个服务都没有：一样是出生前就拒，插件照常起来', async () => {
  const host = await fakeHost(createMemoryStore(), { defaultModelService: false })
  await host.load({ team: teamFile })
  try {
    assert.equal(host.created.length, 0)
    assert.ok(host.lines.includes('info pantheon: kernel ready'), `插件该照常起来；实际：\n${host.lines.join('\n')}`)
    const view = await host.sheet()
    assert.equal(view.statusLine, BIRTH_REFUSED.message)
  } finally {
    await host.unload()
  }
})

test('宿主有“默认模型”服务、可里面没给全（两个字段都没有 / 只有 provider / 空串）：也算没有，出生前就拒，插件照常起来', async () => {
  // 宿主对「没给」回的是 undefined，不是空串、也不是抛（cosmokit volatile.ts:10）。判「有没有」的时候不能在这上面炸。
  for (const [what, selection] of [
    ['两个字段都没有', {}],
    ['只有 provider', { provider: 'host-default' }],
    ['只有 model', { model: 'host-a' }],
    ['都是空串', { provider: '', model: '' }],
    ['只有空格', { provider: '  ', model: ' ' }],
  ] as const) {
    const store = createMemoryStore()
    const host = await fakeHost(store)
    // 服务在，currentSelection() 照宿主的样子回一份缺字段的。
    ;(host as { defaults: { selection: unknown } }).defaults.selection = selection
    await host.load({ team: teamFile })
    try {
      assert.equal(host.created.length, 0, `${what}：create 不该被调`)
      assert.ok(host.lines.includes('info pantheon: kernel ready'), `${what}：插件该照常起来；实际：\n${host.lines.join('\n')}`)
      assert.ok(!host.lines.some((line) => line.startsWith('error pantheon: could not start')), `${what}：这一抛不该让插件起不来；实际：\n${host.lines.join('\n')}`)
      assert.equal(store.sheets.get(SPEC.id)?.birthRefused?.message, BIRTH_REFUSED.message, `${what}：原因记在档案上`)
      assert.equal((await host.sheet()).statusLine, BIRTH_REFUSED.message, `${what}：底栏写那一句`)
    } finally {
      await host.unload()
    }
  }
})

test('被拒之后：配一个默认模型、把插件关掉再打开 → 队伍活过来，记着的原因清掉', async () => {
  const store = createMemoryStore()
  const host = await fakeHost(store)
  await host.load({ team: teamFile })
  const refused = await host.sheet()
  assert.equal(refused.statusLine, BIRTH_REFUSED.message, '头一回：被拒')
  await host.unload()

  // 用户去“设置 → 模型”里选了一个，然后把插件关掉再打开。
  host.defaults.selection = { provider: 'host-default', model: 'host-a' }
  await host.load({ team: teamFile })
  try {
    // 这一回只出生了这一回的：队长经 registry.create（树根），队员由队长派出来（subagents.startActivation）。头一回谁都没生。
    assert.equal(host.created.length, 1, `队长该出生一回；实际 create 被调 ${host.created.length} 回\n插件日志：\n${host.lines.join('\n')}`)
    assert.equal(host.activated.length, 1, '队员该被派出来一回')
    assert.equal(`${host.created[0]!.route()?.provider}/${host.created[0]!.route()?.model}`, 'host-default/host-a', '用的是新配的宿主默认')
    const sheet = store.sheets.get(SPEC.id)!
    assert.equal(sheet.assembling, false, '队伍组好了')
    assert.equal(sheet.birthRefused, undefined, '记着的原因清掉了')
    const view = await host.sheet()
    assert.notEqual(view.statusLine, BIRTH_REFUSED.message, '底栏不再写那一句')
    assert.equal(view.captain.name, refused.captain.name, '名牌前后是同一块牌子：被拒的时候也不换字')
    assert.equal(view.sheet.status, 'idle', '图纸一切正常')
    assert.equal(demoRow(await host.read<SheetSummary[]>('listSheets'))?.counts.needsYou, 0, '总目录不再数它')
    // 现在说话不再被拒：话送到了队长手里。
    const captain = view.nodes.find((n) => n.kind === 'captain')!
    const receipt = await host.command('node.talk', { nodeId: captain.id, text: '在吗' })
    assert.equal(receipt.ok, true, `该说得通了；实际：${JSON.stringify(receipt)}\n插件日志：\n${host.lines.join('\n')}`)
  } finally {
    await host.unload()
  }
})

test('那两句是 Athena 逐字定的（07 号《没配 AI 的时候，图纸上怎么说》C 节；W280）：字变了得是有意识地变', () => {
  // 界面整句由后台给、界面照抄，定稿权在 Athena（phrases.ts 文件头）。这条不测逻辑，是让“顺手改了字”出声：要改，连着这里一起改。
  assert.deepEqual(BIRTH_REFUSED, {
    message: '这支队伍还没配 AI，现在干不了活',
    whatYouCanDo: '去「设置 → 模型」里配好 AI；再点左边一栏的「插件」，把万神殿关掉，再打开',
  })
})
