/**
 * 插件重载的真实次序（PR #30 上 Theseus 的验证审 W209 拦下来的那一条）。
 *
 * 以前那条“重载补挂”是这样写的：先起新内核（k2.start()），再补挂——正好绕开了真宿主里的次序。
 * 真宿主里是 DSH 把 index.ts 的 apply() 从头再跑一遍：装出生监听 → 给活着的 agent 补挂 → started.start()。
 * 补挂靠内核的索引认人（这个会话是哪位队员），索引在 start() 里才立；补挂跑在它前面，一位都认不出：
 * 重载之后队长、队员手里一个插件工具都没有，简报照旧叫队长用 task_assign，日志里连一行“挂上了”都没有。
 * tools-mount.test.ts 里那条验的是 mountMember 这一步本身挂得上，验不了次序；次序在这里验。
 *
 * 这里走的就是真路：宿主的 Cordis Context 和它自己的插件装卸（ctx.plugin → fiber.dispose → 再 ctx.plugin），
 * 真的 ToolsService、作用域、系统提示，真的 apply()——一个字不替。假的只有三样：
 *   - agent：占位对象（会话编号就是它的编号）。followup 的时候把“它下一步会拿到的工具集”记下来——
 *     宿主每一步开头 resolve 出来的那一份，模型拿到的就是它；
 *   - 储物柜：一份内存存储，两回共用（第二回的内核立在第一回留下的数据上）；
 *   - 通道：connection.fetch.register 只记下路由，不起网络。
 *
 * 为什么不能只把补挂挪到 start() 之后（第二条测试）：start() 里有恢复投递——线上攒着的活交过去、
 * 没确认送到的任务单重发。话一到，队员就动手，动手要用工具。所以要看的是“恢复投递的话到它手里那一刻”，
 * 它手里有没有工具；只看“启动完之后手里有几个”，正好放过了这个。
 *
 * 类型上同 tools-mount.test.ts：宿主的 ToolsService 只拿得到运行时（环境声明把那个模块名的类型整个遮住了），
 * 下面 HostToolsService 是给测试用的最小形状；Context 和我们的 DshContext 碰面的地方只断言一次（asDsh）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { Kernel, createMemoryStore, type AgentPort, type LoggerPort, type StorePort, type TeamSpec } from '../../core/src/index.ts'
import type { CommandEnvelope, ReadOp } from '../../contract/src/index.ts'
import { API_VERSION } from '../../contract/src/schema.ts'
import { API_ACCEPT_HEADER, READ_PATHS } from '../../contract/src/wire.ts'
import type { DshAgent, DshAgentRegistry, DshContentBlock, DshContext, DshDomain, DshDomainSpec, DshFetchRoute, DshKvTable, DshMessage } from '../src/dsh.ts'
import { apply, inject, name as pluginName } from '../src/index.ts'
import { CAPTAIN_TOOLS, MEMBER_TOOLS } from '../src/tools.ts'

// 宿主的 ToolsService 取运行时。类型这一层对它一无所知（环境声明把这个模块名的类型整个遮住了，见文件头），只能明写“按未知的转”。
const { ToolsService } = await import('@deepseek-ai/dsh-tools') as unknown as { ToolsService: new (ctx: Context) => HostToolsService }

/**
 * 真的 Cordis Context，同时当我们的 DshContext 用（和 tools-mount.test.ts 同一处、同一条理由：
 * 宿主的 on 是泛型，只收已声明的事件名，我们手写的收任意字符串，类型检查放不过，只能断言。只在这一处）。
 */
const asDsh = (ctx: Context): Context & DshContext => ctx as Context & DshContext

/** 宿主 ToolsService 上这个测试真用到的几个成员（照 dsh-tools/src/index.ts 抄的最小形状）。 */
interface HostToolsService {
  register(definition: object): () => void
  /** 这位 agent（scope）看得见的工具；不带是全局那一层。 */
  definitions(scope?: object): readonly { readonly name: string }[]
  /** 宿主每一步开头的工具集——模型拿到的就是它。 */
  resolve(context: { agent: object; signal: AbortSignal }): Promise<{ view(scope: object): ReadonlyMap<string, { name: string }>; dispose(): void }>
}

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

/** 宿主里活着的四个会话：队长、甲、乙，外加一个用户自己的会话（不是队员，不该挂）。队员的编号是 `<队伍编号>-m<n>`。 */
const SESSIONS = { captain: 's-captain', jia: 's-demo-m1', yi: 's-demo-m2', stranger: 's-user' } as const

/** 内核给每位队员建一根“任务单”线：`<队伍编号>-task-<n>`，队长 → 第 n 位队员。这是通往乙的那根。 */
const EDGE_TO_YI = `${SPEC.id}-task-2`

/** 宿主自带的两个工具，挂在“全局”那层。 */
const HOST_TOOLS = ['read', 'bash']

/** 通道一共挂几条路由：一条命令、一条推送流、一条交文件（没做也留一条，如实回“还没做好”）、每种读一条。 */
const ROUTE_COUNT = 3 + Object.keys(READ_PATHS).length

const textOutput = {
  schema: { type: 'string' as const },
  render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
}

const names = (tools: readonly { name: string }[]): string[] => tools.map((tool) => tool.name)
/** 一串工具名里我们自己挂的（去掉宿主自带的）。 */
const own = (tools: readonly string[]): string[] => tools.filter((name) => !HOST_TOOLS.includes(name))
const textOf = (content: readonly DshContentBlock[]): string => content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('\n')

function logbook(): LoggerPort & { lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    info: (message) => { lines.push(`info ${message}`) },
    warn: (message) => { lines.push(`warn ${message}`) },
    error: (message) => { lines.push(`error ${message}`) },
  }
}

/** 送到一位 agent 手里的一句话，和“话到的那一刻”它手里的工具（两份：当场看得见的、下一步交给模型的）。 */
interface Delivered {
  sessionId: string
  text: string
  /** followup 被调用的那一刻，这位 agent 看得见的工具名。 */
  visibleNow: string[]
  /** 这句话之后，宿主下一步交给模型的工具名。 */
  stepTools: Promise<string[]>
}

interface FakeHost {
  /** 两回共用的那份账（测试从这里核对投递之后账对没对上）。 */
  readonly store: StorePort
  /** 造一位活着的占位 agent（会话编号就是它的编号），登记进宿主的注册表。 */
  live(sessionId: string): DshAgent
  /** 这位 agent 此刻看得见的工具里，我们自己挂的。 */
  own(agent: DshAgent): string[]
  /** 全局那一层的工具名。 */
  global(): string[]
  /** 宿主把插件装上，等到通道读得出来（= 内核起来了；内核没起来之前读会等着）。默认读总目录。 */
  load(via?: ReadOp): Promise<void>
  /** 宿主把插件卸下（用户关掉插件开关）。 */
  unload(): Promise<void>
  /** 插件经宿主 logger 写出来的每一行。 */
  lines: string[]
  /** 每一位收到的每一句话，按到的先后。 */
  inbox: Delivered[]
  /** 储物柜被插件关过几回。 */
  closed: number
}

async function fakeHost(store: StorePort, options: { agentRegistry?: boolean } = {}): Promise<FakeHost> {
  const root = new Context()
  root.systemPrompt = new SystemPrompt(root, { includeHarnessIdentity: false })
  const tools = new ToolsService(root)
  for (const name of HOST_TOOLS) {
    tools.register({ name, description: 'host tool', parameters: {}, output: textOutput, async execute() { return 'x' } })
  }
  const ctx = asDsh(root)

  // 插件写日志走的是 ctx.logger（宿主自己的 logger 服务）。给它接一个出口，把插件的行收下来。
  const lines: string[] = []
  root.logger.exporter({ export: (message) => { lines.push(`${message.type} ${message.args.map(String).join(' ')}`) } })

  const agents = new Map<string, DshAgent>()
  const inbox: Delivered[] = []
  const stepToolsOf = async (agent: DshAgent): Promise<string[]> => {
    const set = await tools.resolve({ agent, signal: new AbortController().signal })
    try {
      return [...set.view(agent).values()].map((tool) => tool.name)
    } finally {
      set.dispose()
    }
  }
  const live = (sessionId: string): DshAgent => {
    // 照宿主的约定：agent 自己就是它作用域的钥匙（the viewing scope (the agent)）。所以 agent 得先存在，再铸它的 ctx、填回去。
    const base = {
      id: sessionId,
      status: 'idle' as const,
      session: { id: sessionId, seq: 0, snapshotEvents: () => [] },
      followup(message: DshMessage) {
        inbox.push({ sessionId, text: textOf(message.content), visibleNow: names(tools.definitions(agent)), stepTools: stepToolsOf(agent) })
      },
      steer() {},
      async whenIdle() {},
    }
    const agent = Object.assign(base, { ctx: asDsh(createScope(ctx, base).ctx) })
    agents.set(sessionId, agent)
    return agent
  }
  const registry: DshAgentRegistry = {
    get: (id) => agents.get(id),
    list: () => [...agents.values()],
    async create() { throw new Error('this test never births an agent') },
    async resume() { throw new Error('this test never wakes a cold agent') },
  }

  const state = { closed: 0 }
  const storageDomain: NonNullable<DshContext['storageDomain']> = {
    async open(spec: DshDomainSpec): Promise<DshDomain> {
      if (spec.name !== 'pantheon') throw new Error(`unexpected storage domain: ${String(spec.name)}`)
      return {
        // 适配层按表名要表（sheets、nodes……），和内核的九张业务表 + 一张内部表同名。两回装插件共用这一份存储。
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
  // agent 注册表不在这里也无妨：inject 没列它，插件照装（装上之后出声，见第三条测试）。
  if (options.agentRegistry !== false) root.provide('agents', registry)

  // 宿主装插件：inject 里列的服务齐了才跑 apply()。传进去的就是真的 apply()，只把宿主的 Context 按我们的 DshContext 看（见文件头）。
  const plugin = { name: pluginName, inject, apply: (ctx: Context, config: unknown) => apply(asDsh(ctx), config) }
  let fiber: Fiber | undefined
  return {
    store,
    live,
    own: (agent) => own(names(tools.definitions(agent))),
    global: () => names(tools.definitions()),
    lines,
    inbox,
    get closed() { return state.closed },
    async load(via: ReadOp = 'listSheets') {
      fiber = await root.plugin(plugin, {})
      const route = routes.get(READ_PATHS[via])
      assert.ok(route !== undefined, '插件装上之后通道该挂好')
      // 界面怎么等内核，这里就怎么等：读一次。内核没起来之前它会等着；起来了回 200。
      const response = await route.fetch(new Request(`http://host.test${READ_PATHS[via]}`, { headers: { [API_ACCEPT_HEADER]: String(API_VERSION) } }))
      const body = await response.text()
      assert.equal(response.status, 200, `内核起来之后总目录读得出来；实际 ${response.status} ${body}\n插件日志：\n${lines.join('\n')}`)
      assert.equal(routes.size, ROUTE_COUNT, '通道的路由都挂上了')
    },
    async unload() {
      await fiber?.dispose()
      fiber = undefined
    },
  }
}

/** 不说话的队员口子：只用内核把队伍的档案建起来。 */
function silentAgents(): AgentPort {
  return {
    async send() { return { messageId: 'm0' } },
    status() { return { live: true, running: false } },
    async conversation() { return [] },
    async availableTools() { return [] },
    async listSkills() { return [] },
    events: { onMessage: () => () => {}, onStatus: () => () => {}, onError: () => () => {} },
  }
}

/** 账上先有一支队伍，队长、甲、乙都出生了（会话编号和宿主里活着的对得上）。 */
async function seed(store: StorePort): Promise<void> {
  const kernel = new Kernel({ store, agents: silentAgents(), log: logbook() })
  await kernel.start()
  try {
    await kernel.importTeam(SPEC)
    const team = kernel.teamOf(SPEC.id)!
    await kernel.attachSession(team.captain!.id, SESSIONS.captain)
    await kernel.attachSession(team.members[0]!.id, SESSIONS.jia)
    await kernel.attachSession(team.members[1]!.id, SESSIONS.yi)
    await kernel.sealCaptain(SPEC.id)
  } finally {
    kernel.dispose()
  }
}

/**
 * 把账翻成“断在半路”的样子。走的都是内核公开的口子，队员口子按剧本回话：
 *   1. 队长给甲派了一件活：锁拿齐，任务单发出去了——然后断在“记回执”之前（把回执抹掉）。
 *      内核分不清“没发出去”和“发出去了但回执没记”，启动时一律重发（hypergraph-model §2.10 第 6 条）。
 *   2. 队长把通往乙的那根线先断开，交来一件活，攒在线上；再把线接回去——这时乙叫不醒（送过去抛了），活照旧攒着。
 *      启动时内核看到“接着的线上有攒着的活”，就再交一次。
 */
async function strand(store: StorePort): Promise<{ taskId: string }> {
  const sent: string[] = []
  const asleep = new Set<string>()
  const scripted: AgentPort = {
    async send(node, text) {
      if (node.sessionId !== undefined && asleep.has(node.sessionId)) throw new Error('this member cannot be woken up')
      sent.push(text)
      return { messageId: `m-${sent.length}` }
    },
    status: () => ({ live: true, running: false }),
    async conversation() { return [] },
    async availableTools() { return [] },
    async listSkills() { return [] },
    events: { onMessage: () => () => {}, onStatus: () => () => {}, onError: () => () => {} },
  }
  const kernel = new Kernel({ store, agents: scripted, log: logbook() })
  await kernel.start()
  let taskId = ''
  try {
    const jia = kernel.teamOf(SPEC.id)!.members[0]!
    // 1. 任务单发出去了，回执没记上。
    const assigned = await kernel.assignTask(SESSIONS.captain, { nodeId: jia.id, title: '重排第 3 页', brief: { what: '把第 3 页重新排一遍', forWhom: '队长', caresMost: '别改字' }, edgeId: `${SPEC.id}-task-1` })
    assert.equal(assigned.delivery, 'delivered', '任务单要真发出去了，才算“断在记回执之前”')
    assert.match(sent.at(-1)!, /^\[任务单 #/)
    taskId = assigned.taskId
    await store.tasks.update(taskId, (task) => ({ ...task, promptMessageId: undefined }))
    // 2. 攒在线上的一件活：线接着，乙叫不醒。
    await kernel.command({ commandId: 'c-1', sheetId: SPEC.id, type: 'edge.disconnect', payload: { edgeId: EDGE_TO_YI } } satisfies CommandEnvelope)
    const handed = await kernel.handOver(SESSIONS.captain, EDGE_TO_YI, { key: 'draft-3', what: '第 3 页的初稿' })
    assert.equal(handed.hoarded, true, '线断着，交来的活攒在线上')
    asleep.add(SESSIONS.yi)
    await kernel.command({ commandId: 'c-2', sheetId: SPEC.id, type: 'edge.reconnect', payload: { edgeId: EDGE_TO_YI } } satisfies CommandEnvelope)
    asleep.clear()
  } finally {
    kernel.dispose()
  }
  // 账就是“断在半路”的样子——确认，别靠猜。
  const task = store.tasks.get(taskId)
  assert.equal(task?.delivery, 'delivered')
  assert.equal(task?.promptMessageId, undefined)
  const edge = store.edges.get(EDGE_TO_YI)
  assert.equal(edge?.state, 'connected')
  assert.equal(edge?.hoarded.length, 1)
  return { taskId }
}

interface Scenario {
  host: FakeHost
  captain: DshAgent
  jia: DshAgent
  yi: DshAgent
  stranger: DshAgent
  /** 断在半路的那件活的编号。 */
  taskId: string
  /** 第一回装上（agent 已经活着）时的样子：队长、甲手里有几个，谁收到了几句话。 */
  firstLoad: { captain: string[]; jia: string[]; sent: number }
}

/**
 * 第一回：插件装上又卸掉（宿主没重启，队长、甲、乙、用户的会话一直活着）；之后账上留下两样断在半路的活。
 * 这里只摆场面、记事实，不下断言——修前的代码在这一步就是坏的，断言留给各条测试，挂在它们要看的那一句上。
 */
async function scenario(): Promise<Scenario> {
  const store = createMemoryStore()
  await seed(store)
  const host = await fakeHost(store)
  const agents = { captain: host.live(SESSIONS.captain), jia: host.live(SESSIONS.jia), yi: host.live(SESSIONS.yi), stranger: host.live(SESSIONS.stranger) }
  await host.load()
  const firstLoad = { captain: host.own(agents.captain), jia: host.own(agents.jia), sent: host.inbox.length }
  await host.unload()
  const { taskId } = await strand(store)
  return { host, ...agents, taskId, firstLoad }
}

test('插件重载（卸掉再装上）：活着的队长、队员手里重新挂回了工具；不是队员的会话还是空的', async () => {
  const { host, captain, jia, yi, stranger, firstLoad } = await scenario()
  const linesBefore = host.lines.length

  // 重载之前：上一回卸载照账卸干净了，谁手里都没有。
  assert.deepEqual(host.own(captain), [])
  assert.deepEqual(host.own(jia), [])

  await host.load()

  assert.deepEqual(host.own(captain), [...MEMBER_TOOLS, ...CAPTAIN_TOOLS], '重载之后队长手里该是队员那 6 个 + 队长那 5 个')
  assert.deepEqual(host.own(jia), MEMBER_TOOLS, '重载之后队员手里该是那 6 个')
  assert.deepEqual(host.own(yi), MEMBER_TOOLS)
  assert.deepEqual(host.own(stranger), [], '用户自己的会话不是队员，不挂')
  // 全局那一层没被我们污染。
  assert.deepEqual(host.global(), HOST_TOOLS)
  // 补挂落空不能不留痕：这一回的日志里写明宿主里有几位活着的、给几位挂上了。
  const thisRound = host.lines.slice(linesBefore)
  assert.ok(thisRound.some((line) => line.includes('pantheon: tools mounted on 3 of 4 live agent(s)')), `日志里该有“4 位活着、挂上 3 位”这一行；实际：\n${thisRound.join('\n')}`)
  assert.equal(thisRound.filter((line) => line.includes('pantheon: mounted ')).length, 3, '一人一行“挂了几个”')
  // 头一回装也是同一条路（宿主重启后先恢复会话、再装插件，agent 就已经活着）：一样挂上；账是干净的，谁也不该收到话。
  assert.deepEqual(firstLoad.captain, [...MEMBER_TOOLS, ...CAPTAIN_TOOLS], '头一回装上时，活着的队长手里就该有 11 个')
  assert.deepEqual(firstLoad.jia, MEMBER_TOOLS, '头一回装上时，活着的队员手里就该有 6 个')
  assert.equal(firstLoad.sent, 0, '头一回启动时账上是干净的，谁也不该收到话')

  // 再卸掉：照旧卸干净，储物柜每回关一次。
  await host.unload()
  assert.deepEqual(host.own(captain), [])
  assert.deepEqual(host.own(jia), [])
  assert.equal(host.closed, 2)
})

test('重载时的恢复投递：攒着的活、没确认送到的任务单交到队员手里的那一刻，它手里已经是那 6 个工具', async () => {
  const { host, taskId } = await scenario()

  await host.load()

  // 启动期间送出去的话一共两句，都在 start() 的恢复投递里：先是线上攒着的那件活交给乙，再是任务单重发给甲。
  // 谁都没漏：队长、用户的会话一句没收到。
  const got = await Promise.all(host.inbox.map(async (delivered) => ({ ...delivered, stepTools: await delivered.stepTools })))
  assert.equal(got.length, 2, `恢复投递该送出两句话；实际：\n${got.map((d) => `${d.sessionId} ← ${d.text.slice(0, 40)}`).join('\n')}\n插件日志：\n${host.lines.join('\n')}`)
  assert.equal(got[0]!.sessionId, SESSIONS.yi)
  assert.match(got[0]!.text, /^\[交来\] /)
  assert.equal(got[1]!.sessionId, SESSIONS.jia)
  assert.ok(got[1]!.text.startsWith(`[任务单 #${taskId}]`), `重发的该是那件断在半路的活；实际：${got[1]!.text.slice(0, 60)}`)
  // 话到它手里那一刻：看得见的、下一步交给模型的，都已经是那 6 个——一个不多（队长的没有），一个不少。
  for (const delivered of got) {
    const what = `${delivered.sessionId} 收到“${delivered.text.slice(0, 14)}…”的那一刻`
    assert.deepEqual(own(delivered.visibleNow), MEMBER_TOOLS, `${what}，它看得见的插件工具`)
    assert.deepEqual(own(delivered.stepTools), MEMBER_TOOLS, `${what}，它下一步能拿到的工具`)
  }
  // 投递完，账也对上了：任务单有了回执。
  assert.notEqual(host.store.tasks.get(taskId)?.promptMessageId, undefined)
})

test('宿主里没有 agent 注册表：插件照装，但要出声——日志里写明现在挂不了、等 agent 出生再挂', async () => {
  const store = createMemoryStore()
  await seed(store)
  const host = await fakeHost(store, { agentRegistry: false })

  // 等内核起来读的是常用语那张表：没有注册表时读总目录要问每位队员的状态，内核照实报错——那是另一回事，这条只看日志。
  await host.load('getPhraseBook')

  assert.ok(host.lines.some((line) => line === 'info pantheon: kernel ready'), `插件该照装起来；实际：\n${host.lines.join('\n')}`)
  assert.ok(host.lines.some((line) => line.startsWith('warn pantheon: this host shows no agent registry')), `该有一行警告；实际：\n${host.lines.join('\n')}`)
  assert.ok(host.lines.some((line) => line.includes('pantheon: tools mounted on 0 of 0 live agent(s)')))
  await host.unload()
})
