/**
 * 挂载这一层：每位 agent 出生时，它手里的工具到底挂上没有。
 *
 * 用的是宿主真的东西——@deepseek-ai/dsh-tools 的 ToolsService、@deepseek-ai/dsh-scope 的作用域、Cordis 的 Context——
 * 只把 agent 换成占位对象。真宿主给 agent 挂工具走的就是这条路（工具挂在 agent.ctx 所在的作用域里，钥匙是 agent 自己）。
 *
 * 为什么必须在 CI 里真的跑、而不是只做类型检查：这五个队长工具（task_assign / task_status / decide_negotiation /
 * captain_load / escalate_load）从加进来那天起，在真宿主上就一个都没挂上过。task_assign 的参数写法不合宿主的规矩
 * （对象没明写 additionalProperties、必填写成了数组），defineTool 一构造就抛；异常被当时的 mountMember 吞成一行日志。
 * 类型检查拦不住：src/dsh-modules.d.ts 里手抄的宿主声明什么都收。
 *
 * 类型上要知道的一件事：那份手抄声明是这个模块名的环境声明，连 import() 的类型一起遮住——所以在这个文件里，
 * 宿主的 ToolsService 拿得到运行时、拿不到真类型。下面几个 Host* 接口是给测试用的最小形状（只列真用到的成员），
 * 类型检查只能证明这个测试自己前后一致；证明行为的是它跑起来的结果。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { Kernel, createMemoryStore, type AgentPort, type LoggerPort, type TeamSpec } from '../../core/src/index.ts'
import type { DshAgent, DshContext, DshPromptSection, DshToolDefinition } from '../src/dsh.ts'
import { buildMemberToolkits, installMemberSupport, MemberMounts, mountMember, unloadPantheon, CAPTAIN_TOOLS, MEMBER_TOOLS, type MemberMountOptions } from '../src/tools.ts'

// 宿主的 ToolsService 取运行时。类型这一层对它一无所知（环境声明把这个模块名的类型整个遮住了，见文件头），
// 只能明写“按未知的转”。这个文件里类型上放不过的地方一共两处，各带着理由：这一处，和下面的 asDsh。
const { ToolsService } = await import('@deepseek-ai/dsh-tools') as unknown as { ToolsService: new (ctx: Context) => HostToolsService }

/**
 * 真的 Cordis Context，同时当我们的 DshContext 用。整个适配层都立在“宿主的 Context 就是我们手写描述的那个东西”
 * 这条假设上，但源码里两种类型从没碰过面；这里让它们碰面：类型检查放不过（宿主的 on 是泛型，只收已声明的事件名，
 * 我们手写的收任意字符串），所以只能断言。只在这一处断言，理由只有这一条。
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
  members: [{ name: '甲', duty: '管资料', charter: '你是甲。', bounds: '' }],
}

const textOutput = {
  schema: { type: 'string' as const },
  render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
}

/** 宿主自带的两个工具，挂在“全局”那层：确认我们的工具不把它们挤掉、也不漏到那一层。 */
const HOST_TOOLS = ['read', 'bash']

const names = (tools: readonly { name: string }[]): string[] => tools.map((tool) => tool.name)

/** 收日志的小本子。挂不上要出声——日志里有、或者直接抛，不能两样都没有。 */
function logbook(): LoggerPort & { lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    info: (message) => { lines.push(`info ${message}`) },
    warn: (message) => { lines.push(`warn ${message}`) },
    error: (message) => { lines.push(`error ${message}`) },
  }
}

/** 不说话的队员口子：挂工具用不到它，内核启动需要它在。 */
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

interface Rig {
  kernel: Kernel
  pending: Map<string, string>
  log: ReturnType<typeof logbook>
  tools: HostToolsService
  /** 这一回的挂载账（插件启动时造的那本）。 */
  mounts: MemberMounts
  /**
   * 造一位占位 agent（会话编号就是它的编号），不挂工具。默认给它一个真的作用域上下文（挂在 root 下、钥匙是它自己）；
   * 传 ownCtx 就用它——给“宿主没给工具服务”“工具服务在撒谎”那两条用。
   */
  agent(sessionId: string, ownCtx?: DshContext): DshAgent
  /** 这个 agent 此刻看得见的工具名：全局的在前、它自己作用域里的在后。 */
  visible(agent: DshAgent): string[]
  /** 宿主每一步开头给模型的工具集里，这位 agent 拿到的工具名。 */
  stepTools(agent: DshAgent): Promise<string[]>
  /** 照真宿主的路子挂：把这位 agent 交给 mountMember（agent/created 监听里就是这一句）。 */
  mountOptions(): MemberMountOptions
}

async function rig(options: { attach?: boolean } = {}): Promise<Rig> {
  // 造宿主服务用真的 Context；交给 mountMember 的是同一个对象、按我们的 DshContext 看（见 asDsh）。
  const root = new Context()
  // 宿主的 ToolsService 构造时就要用 root.systemPrompt，所以它先起。ToolsService 只造这一个：它构造时自己
  // 登记成 tools 服务（super(ctx, 'tools')），mountMember 经 agent.ctx.tools 挂到它上面，测试也从它读。
  root.systemPrompt = new SystemPrompt(root, { includeHarnessIdentity: false })
  const tools = new ToolsService(root)
  const ctx = asDsh(root)
  for (const name of HOST_TOOLS) {
    tools.register({ name, description: 'host tool', parameters: {}, output: textOutput, async execute() { return 'x' } })
  }
  const kernel = new Kernel({ store: createMemoryStore(), agents: silentAgents(), log: logbook() })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const team = kernel.teamOf('demo')!
  if (options.attach !== false) {
    await kernel.attachSession(team.captain!.id, 's-captain')
    for (const member of team.members) await kernel.attachSession(member.id, `s-${member.id}`)
    await kernel.sealCaptain('demo')
  }
  const pending = new Map<string, string>()
  const log = logbook()
  // 和插件启动走的同一条路：两套工具定义先构造一次，之后每次挂载都用这一份；挂过谁的账也造一本。
  const mounts = new MemberMounts(log)
  const mountOptions = (): MemberMountOptions => ({ ctx, kernel, log, pending, toolkits: buildMemberToolkits(kernel, log), mounts })
  return {
    kernel, pending, log, tools, mounts, mountOptions,
    agent(sessionId, ownCtx) {
      // 照宿主的约定：agent 自己就是它作用域的钥匙（the viewing scope (the agent)）。所以 agent 得先存在，再铸它的 ctx、填回去。
      const agent = {
        id: sessionId,
        status: 'idle' as const,
        session: { id: sessionId, seq: 0, snapshotEvents: () => [] },
        followup() {}, steer() {}, async whenIdle() {},
      }
      return Object.assign(agent, { ctx: ownCtx ?? asDsh(createScope(ctx, agent).ctx) })
    },
    visible(agent) {
      return names(tools.definitions(agent))
    },
    async stepTools(agent) {
      // 宿主每一步先 resolve 出这一步的工具集，模型拿到的就是它——比 definitions() 更接近“模型看到的”。
      const set = await tools.resolve({ agent, signal: new AbortController().signal })
      return [...set.view(agent).values()].map((tool) => tool.name)
    },
  }
}

/** 一个只有壳的 ctx：mountMember 自己只用 kernel / log / pending / toolkits 和 agent.ctx.tools，有几条测试用不着真的 Context。 */
function bareCtx(extra: Partial<DshContext> = {}): DshContext {
  const ctx: DshContext = {
    get: () => undefined,
    effect: (setup) => setup(),
    on: () => () => {},
    inject: (_names, callback) => callback(ctx),
    ...extra,
  }
  return ctx
}

/**
 * 替 installMemberSupport 用的 ctx：把它登记的监听和系统提示里那一节记下来，测试自己调用。
 * 宿主给 agent/created 的载荷类型要真的 Agent，占位的发不出去；而这里要验的是我们这一侧——监听里挂不上会怎样。
 */
function recordingCtx(): { ctx: DshContext; listeners: Map<string, (...args: unknown[]) => unknown>; sections: DshPromptSection[] } {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const sections: DshPromptSection[] = []
  const ctx = bareCtx({
    on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name) },
    systemPrompt: { section: (section) => { sections.push(section); return () => {} } },
  })
  return { ctx, listeners, sections }
}

test('两套工具都构造得出来，名字和清单逐个一样，两套不重样', async () => {
  const { kernel, log } = await rig()
  const toolkits = buildMemberToolkits(kernel, log)
  // 构造走的是宿主真的 defineTool：参数不合它的规矩，上一行就抛了（队长那五个从前就是这样抛的）；
  // 构造出来再按清单核对，对不上也抛。所以下面三行能过，就是“清单 = 真造出来的”。
  assert.deepEqual(names(toolkits.member), MEMBER_TOOLS)
  assert.deepEqual(names(toolkits.captain), CAPTAIN_TOOLS)
  assert.equal(new Set([...MEMBER_TOOLS, ...CAPTAIN_TOOLS]).size, MEMBER_TOOLS.length + CAPTAIN_TOOLS.length)
})

test('队长：队员那 6 个 + 队长那 5 个都挂上了，模型每一步拿到的也是这些', async () => {
  const r = await rig()
  const captain = r.agent('s-captain')
  mountMember(r.mountOptions(), captain)
  const want = [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS]
  assert.deepEqual(r.visible(captain), want)
  assert.deepEqual(await r.stepTools(captain), want)
  // 挂好了只留一行“挂了几个”。没有别的，就是没出错。
  assert.deepEqual(r.log.lines, ['info pantheon: mounted 11 tools on s-captain (captain)'])
})

test('队员：只有队员那 6 个，看不见队长的', async () => {
  const r = await rig()
  const worker = r.agent('s-demo-m1')
  mountMember(r.mountOptions(), worker)
  const want = [...HOST_TOOLS, ...MEMBER_TOOLS]
  assert.deepEqual(r.visible(worker), want)
  assert.deepEqual(await r.stepTools(worker), want)
  assert.deepEqual(r.log.lines, ['info pantheon: mounted 6 tools on s-demo-m1 (worker)'])
})

test('不是队员的 agent（比如用户自己的会话）：什么都不挂，不留日志，也不动 pending', async () => {
  const r = await rig()
  const stranger = r.agent('s-stranger')
  mountMember(r.mountOptions(), stranger)
  assert.deepEqual(r.visible(stranger), HOST_TOOLS)
  assert.deepEqual(await r.stepTools(stranger), HOST_TOOLS)
  assert.deepEqual(r.log.lines, [])
  assert.equal(r.pending.size, 0)
})

test('挂上的工具只在各自的作用域里：全局那一层还是只有宿主的，后出生的陌生 agent 也看不到', async () => {
  const r = await rig()
  mountMember(r.mountOptions(), r.agent('s-captain'))
  mountMember(r.mountOptions(), r.agent('s-demo-m1'))
  assert.deepEqual(names(r.tools.definitions()), HOST_TOOLS)
  assert.deepEqual(r.visible(r.agent('s-born-later')), HOST_TOOLS)
})

test('刚出生、会话还没记进档案的队长：在 pending 里认出来，一样是 11 个；认过就从 pending 里划掉', async () => {
  const r = await rig({ attach: false })
  r.pending.set('s-captain-new', r.kernel.teamOf('demo')!.captain!.id)
  const captain = r.agent('s-captain-new')
  mountMember(r.mountOptions(), captain)
  const want = [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS]
  assert.deepEqual(r.visible(captain), want)
  assert.deepEqual(await r.stepTools(captain), want)
  assert.equal(r.pending.has('s-captain-new'), false)
})

test('刚出生、会话还没记进档案的队员：6 个', async () => {
  const r = await rig({ attach: false })
  r.pending.set('s-worker-new', r.kernel.teamOf('demo')!.members[0]!.id)
  const worker = r.agent('s-worker-new')
  mountMember(r.mountOptions(), worker)
  const want = [...HOST_TOOLS, ...MEMBER_TOOLS]
  assert.deepEqual(r.visible(worker), want)
  assert.deepEqual(await r.stepTools(worker), want)
  assert.equal(r.pending.has('s-worker-new'), false)
})

test('宿主没给这位 agent 工具服务：挂载要抛出来，不留一句“挂好了”', async () => {
  const r = await rig()
  const captain = r.agent('s-captain', bareCtx())
  assert.throws(
    () => mountMember(r.mountOptions(), captain),
    /cannot mount tools on s-captain \(captain\): this agent's ctx has no tools service/,
  )
  assert.deepEqual(r.log.lines, [])
})

test('工具服务收下了却看不见：不算挂上，要抛出来、点名少了哪几个', async () => {
  const r = await rig()
  const fakeTool = (name: string): DshToolDefinition => ({
    name, description: 'x', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute() { return 'x' },
  })
  const lying = bareCtx({ tools: { register: () => () => {}, restrict: () => () => {}, definitions: () => [] } })
  const captain = r.agent('s-captain', lying)
  const options = { ...r.mountOptions(), toolkits: { member: [fakeTool('a'), fakeTool('b')], captain: [] } }
  assert.throws(
    () => mountMember(options, captain),
    /mounted tools on s-captain \(captain\) but 2 of 2 are not visible there: a, b/,
  )
  assert.deepEqual(r.log.lines, [])
})

/** 一段简报文字里点到的我们自己的工具名，按第一次出现的顺序。 */
function mentionedTools(text: string): string[] {
  const ours = new Set<string>([...MEMBER_TOOLS, ...CAPTAIN_TOOLS])
  return [...new Set(text.match(/[a-z_]+/g) ?? [])].filter((word) => ours.has(word))
}

/** 系统提示里 pantheon-member 那一节是按会话现查的函数：取出来，给这位 agent 现写一份。 */
function briefingFor(sections: readonly DshPromptSection[], agent: DshAgent): string {
  const render = sections[0]!.text
  if (typeof render !== 'function') throw new Error('pantheon-member 这一节该是按会话现查的函数')
  return render({ agent })
}

test('走 agent/created 监听这条路也挂得上；队长的简报五个队长工具都提了，提的每个它手里都有', async () => {
  const r = await rig()
  const { ctx, listeners, sections } = recordingCtx()
  installMemberSupport({ ...r.mountOptions(), ctx })
  const captain = r.agent('s-captain')
  listeners.get('agent/created')!({ agent: captain })
  assert.deepEqual(r.visible(captain), [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS])

  // 这一条钉的是报上来的那句话：“队长简报写着用 escalate_load、用 captain_load，它其实没有”。
  // 简报里先提哪个不要紧，所以比的是集合：提到的队长工具恰好是这五个，一个不多一个不少。
  const mentioned = mentionedTools(briefingFor(sections, captain))
  assert.deepEqual(new Set(mentioned.filter((name) => (CAPTAIN_TOOLS as readonly string[]).includes(name))), new Set<string>(CAPTAIN_TOOLS))
  for (const name of mentioned) assert.ok(r.visible(captain).includes(name), `简报叫队长用 ${name}，它手里没有`)
})

test('队员的简报不提队长的工具；提了的每个工具，队员手里都有', async () => {
  const r = await rig()
  const { ctx, listeners, sections } = recordingCtx()
  installMemberSupport({ ...r.mountOptions(), ctx })
  const worker = r.agent('s-demo-m1')
  listeners.get('agent/created')!({ agent: worker })
  const mentioned = mentionedTools(briefingFor(sections, worker))
  assert.deepEqual(mentioned.filter((name) => (CAPTAIN_TOOLS as readonly string[]).includes(name)), [])
  for (const name of mentioned) assert.ok(r.visible(worker).includes(name), `简报叫队员用 ${name}，它手里没有`)
})

test('agent/created 监听里挂不上：先在日志里留下完整的话（带着出错的位置），再照抛——这位 agent 的出生就该失败', async () => {
  const r = await rig()
  const { ctx, listeners } = recordingCtx()
  installMemberSupport({ ...r.mountOptions(), ctx })
  const captain = r.agent('s-captain', bareCtx())
  assert.throws(() => listeners.get('agent/created')!({ agent: captain }), /cannot mount tools on s-captain/)
  const errors = r.log.lines.filter((line) => line.startsWith('error '))
  assert.equal(errors.length, 1)
  // 是谁、错在哪，都在这一行里；后面还跟着栈——事后查记录的人靠它找到出错的那一行代码。
  assert.match(errors[0]!, /error pantheon: could not mount tools on s-captain: Error: pantheon: cannot mount tools on s-captain \(captain\): this agent's ctx has no tools service/)
  assert.match(errors[0]!, /\n\s+at /)
})

/** 调一下挂上去的队员工具，看它连的是哪一个内核：hand_over 要查“这根线是不是从你这儿出去的”，拒绝的话里带着内核日志。 */
const callHandOver = (tools: HostToolsService, agent: DshAgent): Promise<unknown> => {
  const tool = tools.definitions(agent).find((definition) => definition.name === 'hand_over') as { execute(args: unknown, exec: unknown): Promise<unknown> } | undefined
  if (tool === undefined) throw new Error('hand_over is not visible on this agent')
  return tool.execute({ edge_id: 'no-such-edge', key: 'k', what: 'w' }, { agent, callId: 'c', signal: new AbortController().signal })
}

test('插件卸载：照账把每位 agent 身上我们挂的工具全卸掉——卸完队长、队员手里一个都不剩，宿主自己的还在', async () => {
  const r = await rig()
  const captain = r.agent('s-captain')
  const worker = r.agent('s-demo-m1')
  mountMember(r.mountOptions(), captain)
  mountMember(r.mountOptions(), worker)
  assert.equal(r.mounts.has('s-captain'), true)
  assert.equal(r.mounts.has('s-demo-m1'), true)
  assert.deepEqual(r.visible(captain), [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS])

  r.mounts.disposeAll()

  assert.equal(r.mounts.has('s-captain'), false)
  assert.equal(r.mounts.has('s-demo-m1'), false)
  assert.deepEqual(r.visible(captain), HOST_TOOLS)
  assert.deepEqual(r.visible(worker), HOST_TOOLS)
  // 每一步给模型的工具集也跟着空了（不是只有“查得到的清单”变了）
  assert.deepEqual(await r.stepTools(captain), HOST_TOOLS)
  // 再卸一次不抛、不重复记日志（幂等）
  r.mounts.disposeAll()
  assert.equal(r.log.lines.filter((line) => line.includes('unmounted')).length, 2)
})

test('重载补挂（上一回卸干净了）：新内核对活着的 agent 挂上工具，不抛重名；按一下，连的是新内核', async () => {
  const r = await rig()
  const captain = r.agent('s-captain')
  mountMember(r.mountOptions(), captain)
  // 上一回卸载（照 index.ts 的卸载顺序：先卸工具）
  r.mounts.disposeAll()
  assert.deepEqual(r.visible(captain), HOST_TOOLS)

  // 这一回：新内核、新账、新工具定义，对同一位活着的 agent 补挂（index.ts 里 for agentsService.list() 那一句）
  const fresh = await rig()
  const mounts2 = new MemberMounts(fresh.log)
  const options2 = { ...fresh.mountOptions(), mounts: mounts2 }
  assert.doesNotThrow(() => mountMember(options2, captain))
  assert.deepEqual(r.visible(captain), [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS])
  assert.equal(mounts2.has('s-captain'), true)

  // 按一下：连的是新内核（fresh.log 里有它留下的那行拒绝，旧账本 r.log 里没有）
  const before = fresh.log.lines.length
  const answer = await callHandOver(r.tools, captain)
  assert.match(String(answer), /这根线不是从你这儿出去的/)
  assert.ok(fresh.log.lines.length > before, '新内核的日志里该有这一笔')
  assert.equal(r.log.lines.filter((line) => line.includes('hand_over failed')).length, 0)
})

test('同一回里对同一位挂两次（账还在）：先卸旧的再挂新的，不抛重名，手里还是一整套、不多不少', async () => {
  const r = await rig()
  const captain = r.agent('s-captain')
  mountMember(r.mountOptions(), captain)
  mountMember(r.mountOptions(), captain)
  assert.deepEqual(r.visible(captain), [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS])
  assert.deepEqual(await r.stepTools(captain), [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS])
  // 日志：挂了、卸了、又挂了——卸载那行说的是同一位、同一个数
  assert.deepEqual(r.log.lines.filter((line) => line.includes('s-captain')), [
    'info pantheon: mounted 11 tools on s-captain (captain)',
    'info pantheon: unmounted 11 tools from s-captain (captain)',
    'info pantheon: mounted 11 tools on s-captain (captain)',
  ])
})

test('挂到一半失败：这一轮已经挂上的卸回去，不留半套，账上也不记', async () => {
  const r = await rig()
  const captain = r.agent('s-captain')
  // 第 1 个工具 register 时真挂，第 2 个起抛：宿主拒绝了后面的。
  const real = r.tools
  let calls = 0
  const failing = {
    register(definition: object) { calls += 1; if (calls >= 2) throw new Error('host said no'); return real.register(definition) },
    definitions(scope?: object) { return real.definitions(scope) },
  }
  const agent = r.agent('s-captain', Object.create(captain.ctx, { tools: { value: failing } }) as DshContext)
  assert.throws(() => mountMember(r.mountOptions(), agent), /host said no/)
  // 第 1 个（hand_over）真挂上去过，现在必须已经卸掉：队长看得见的只有宿主自己的
  assert.deepEqual(r.visible(agent), HOST_TOOLS)
  assert.equal(r.mounts.has('s-captain'), false)
  assert.equal(r.log.lines.filter((line) => line.includes('mounted 11')).length, 0)
})

test('放行只放“挂工具这一步”：认人那一步出的错照旧往上走——不留“挂不上”的话，也不记“工具没挂全”', async () => {
  const r = await rig()
  // 只有认人这一个成员出事，别的是真的（挂工具那一步根本没走到）
  const broken = { ...r.kernel, nodeOfSession: () => { throw new Error('the index is broken') } }
  const noted: unknown[] = []
  const options = {
    ...r.mountOptions(),
    kernel: broken as unknown as Kernel,
    failures: { note: (...args: unknown[]) => { noted.push(args) }, clear: () => {}, get: () => undefined },
  }
  const agent = r.agent('s-captain')
  assert.throws(() => mountMember(options, agent), /the index is broken/)
  assert.deepEqual(r.log.lines, [], '没走到挂工具，不留“挂不上”的话')
  assert.deepEqual(noted, [], '不记“工具没挂全”：那不是这件事')
  assert.deepEqual(r.visible(agent), HOST_TOOLS)
})

test('刚出生、还没记进档案的队员（在 pending 里认出来的都是万神殿自己生的）：工具挂不上照旧抛——不在放行之列', async () => {
  const r = await rig({ attach: false })
  const noted: unknown[] = []
  r.pending.set('s-captain-new', r.kernel.teamOf('demo')!.captain!.id)
  const captain = r.agent('s-captain-new', bareCtx())
  assert.throws(
    () => mountMember({ ...r.mountOptions(), failures: { note: (...args: unknown[]) => { noted.push(args) }, clear: () => {}, get: () => undefined } }, captain),
    /cannot mount tools on s-captain-new \(captain\): this agent's ctx has no tools service/,
  )
  assert.deepEqual(r.log.lines, [])
  assert.deepEqual(noted, [])
})

/**
 * 插件卸载走的那个函数。index.ts 的 'pantheon: lifetime' 里只有一句——把账、内核、储物柜交给它——所以次序和出错怎么办都在这里管。
 */
test('插件卸载的次序：先卸工具、再关内核、最后关储物柜；都顺利就一句日志也不记', () => {
  const calls: string[] = []
  const log = logbook()
  unloadPantheon({
    log,
    ledger: { disposeAll: () => { calls.push('unmount') } },
    kernel: { dispose: () => { calls.push('kernel') } },
    closeStore: () => { calls.push('store'); return Promise.resolve() },
  })
  assert.deepEqual(calls, ['unmount', 'kernel', 'store'])
  assert.equal(log.lines.length, 0)
})

test('卸工具出了错：留下完整的话，但不挡路——内核和储物柜照关（不然留下一个关不掉的内核）', () => {
  const calls: string[] = []
  const log = logbook()
  assert.doesNotThrow(() => unloadPantheon({
    log,
    ledger: { disposeAll: () => { throw new Error('host refused') } },
    kernel: { dispose: () => { calls.push('kernel') } },
    closeStore: () => { calls.push('store'); return Promise.resolve() },
  }))
  assert.deepEqual(calls, ['kernel', 'store'])
  assert.equal(log.lines.length, 1)
  assert.match(log.lines[0]!, /^error pantheon: could not unmount tools on unload: Error: host refused/)
})

test('还没起来就卸载（比如启动失败）：什么都不做，不抛，也不记日志', () => {
  const log = logbook()
  assert.doesNotThrow(() => unloadPantheon({ log }))
  assert.equal(log.lines.length, 0)
})

test('走卸载函数卸一本真的账（宿主真的工具服务）：卸工具在关内核之前；卸完队长手里只剩宿主自己的', async () => {
  const r = await rig()
  const captain = r.agent('s-captain')
  mountMember(r.mountOptions(), captain)
  assert.deepEqual(await r.stepTools(captain), [...HOST_TOOLS, ...MEMBER_TOOLS, ...CAPTAIN_TOOLS])
  const calls: string[] = []
  unloadPantheon({
    log: r.log,
    ledger: { disposeAll: () => { calls.push('unmount'); r.mounts.disposeAll() } },
    kernel: { dispose: () => { calls.push('kernel') } },
    closeStore: () => { calls.push('store'); return Promise.resolve() },
  })
  assert.deepEqual(calls, ['unmount', 'kernel', 'store'])
  assert.deepEqual(await r.stepTools(captain), HOST_TOOLS)
  assert.equal(r.mounts.has('s-captain'), false)
})
