/**
 * 冷队员叫不醒 / 队长没模型（W235；2026-12-02 真宿主复现：修前全新启动那一相队长日志 `has no provider/model`）。
 *
 * 两处病根都在 agents.ts：
 *   (A) 队长的 AI 路线只活在 agent 对象里。队长一步模型都没跑过就关了宿主，落盘的状态里就没有路线；
 *       恢复时只 `agents.resume({ resumeSessionId })`、不带路线，队长永远跑不起来，还会把送到的话吃掉。
 *   (B) 冷队员要趁它的队长活着才能叫醒——宿主 dsh-subagent 的规矩：子代理树根不活，就不收给孩子的话
 *       （control.ts rejectPrompt 翻成 code 为 `subagent/delivery-unavailable` 的错）。适配层没先拉队长，
 *       任何队伍重启后第一句给队员都报「遇到一个问题」。
 *
 * 这里走的就是真路：真的 createDshAgents、真的内核（node.talk 的话先送到才记账）。假的只有宿主：
 *   - agent 注册表：占位 agent（会话编号就是它的编号）。路线那一份照宿主的 AgentModel 抄规矩（model-selection.ts）：
 *     会话里记下的选择 > 活的 agentOptions；select 往会话里追加一条，和记下的一模一样就不追加。
 *     会话里的记录按会话编号存，agent 冷了它还在（落盘的就是它）；create / resume 造好 agent 之后先跑 setup 再登记
 *     （agent-loop index.ts:631–638）。
 *   - 子代理：prompt 照宿主的规矩，树根不活着就抛 code 为 `subagent/delivery-unavailable` 的错；收下了就把话排给孩子
 *     （孩子冷着时宿主自己照描述文件里的路线恢复它，manager.ts restoreTarget）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, createMemoryStore, refOf, type AgentPort, type LoggerPort, type NodeRecord, type NodeRef, type TeamSpec } from '../../core/src/index.ts'
import type { DshAgent, DshAgentRegistry, DshContentBlock, DshContext, DshCreateAgentOptions, DshMessage, DshModel, DshModelSelection, DshResumeAgentOptions, DshSubagentPromptRequest, DshSubagents } from '../src/dsh.ts'
import { createDshAgents } from '../src/agents.ts'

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

/** 配置里的路线（PantheonConfig.modelRoute）。 */
const ROUTE = { provider: 'pantheon-echo', model: 'echo-1' } as const
/** 账上记的三个会话编号：队长、甲、乙。 */
const SESSIONS = { captain: 's-captain', jia: 's-demo-m1', yi: 's-demo-m2' } as const

type Route = { readonly provider?: string; readonly model?: string }

const textOf = (content: readonly DshContentBlock[]): string => content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('')

function logbook(): LoggerPort & { lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    info: (message) => { lines.push(`info ${message}`) },
    warn: (message) => { lines.push(`warn ${message}`) },
    error: (message) => { lines.push(`error ${message}`) },
  }
}

/** 一位占位 agent：会话编号就是它的编号。 */
interface FakeAgent extends DshAgent {
  readonly model: DshModel
}

/** 假宿主的账（ctx 另算，见 Host）。 */
interface HostState {
  /** 宿主里此刻活着的 agent（冷了就不在里面）。 */
  readonly live: Map<string, FakeAgent>
  /** 每个会话里记下的路线（model/selection 事件），按会话编号——agent 冷了它还在。 */
  readonly sessions: Map<string, DshModelSelection[]>
  /** 每个会话收到的每一句，按会话编号——agent 冷了它还在。 */
  readonly inbox: Map<string, string[]>
  /** 宿主被叫过的次序：`create <会话编号>`、`resume <会话编号>`、`prompt <会话编号>`。 */
  readonly calls: string[]
  readonly resumes: DshResumeAgentOptions[]
  readonly creates: DshCreateAgentOptions[]
  readonly prompts: DshSubagentPromptRequest[]
  /** 会话存储现在读不读得了（宿主刚起来那一下读不了）。 */
  persistence: boolean
  /** 这棵子代理树现在不收话（树在收拢、在场名额满了……）。 */
  refusePrompts: boolean
  /** 恢复一位之前先在这里挂一下（宿主从盘上读会话要时间）；undefined 就不等。 */
  resumeGate: Promise<void> | undefined
  /** 队员描述文件里记的路线：孩子冷着时宿主自己带上。 */
  memberRoute: Route | undefined
}

interface Host extends HostState {
  readonly ctx: DshContext
}

const sameSelection = (left: DshModelSelection, right: DshModelSelection): boolean =>
  left.provider === right.provider && left.model === right.model && left.reasoningEffort === right.reasoningEffort

function fakeAgent(state: HostState, ctx: DshContext, sessionId: string, route: Route | undefined): FakeAgent {
  /** 会话里记下的选择；头一回有人问才给这个会话开一本——所以“从没记过”读出来是 undefined，不是空数组。 */
  const recorded = (): DshModelSelection[] => {
    const list = state.sessions.get(sessionId)
    if (list !== undefined) return list
    const fresh: DshModelSelection[] = []
    state.sessions.set(sessionId, fresh)
    return fresh
  }
  const fallback: DshModelSelection | undefined = route?.provider !== undefined && route.model !== undefined ? { provider: route.provider, model: route.model } : undefined
  return {
    id: sessionId,
    status: 'idle',
    session: { id: sessionId, seq: 0, snapshotEvents: () => [] },
    ctx,
    model: {
      // 记下的（pending ?? lastUsed）> 活的 options；两处都没有回 undefined。
      current: () => recorded().at(-1) ?? fallback,
      // 和记下的一模一样是空操作；只有 options 兜底时一定记。
      select: (selection) => {
        const list = recorded()
        const last = list.at(-1)
        if (last !== undefined && sameSelection(last, selection)) return
        list.push({ ...selection })
      },
    },
    followup(message) {
      const list = state.inbox.get(sessionId) ?? []
      list.push(textOf(message.content))
      state.inbox.set(sessionId, list)
    },
    steer() {},
    async whenIdle() {},
  }
}

/** 假宿主：agent 注册表 + 子代理，都只按我们真用到的那几条宿主规矩办事。 */
function fakeHost(): Host {
  const state: HostState = {
    live: new Map<string, FakeAgent>(),
    sessions: new Map<string, DshModelSelection[]>(),
    inbox: new Map<string, string[]>(),
    calls: [],
    resumes: [],
    creates: [],
    prompts: [],
    persistence: true,
    refusePrompts: false,
    resumeGate: undefined,
    memberRoute: ROUTE,
  }
  let ctx: DshContext
  const registry: DshAgentRegistry = {
    get: (id) => state.live.get(id),
    list: () => [...state.live.values()],
    async create(options) {
      state.creates.push(options)
      state.calls.push(`create ${options.sessionId}`)
      const agent = fakeAgent(state, ctx, options.sessionId, options.agentOptions)
      // 造好 agent 之后先跑 setup，再登记（agent-loop index.ts:631–638）。
      await options.setup?.(ctx, agent)
      state.live.set(options.sessionId, agent)
      return { agent, dispose: async () => { state.live.delete(options.sessionId) } }
    },
    async resume(options) {
      state.resumes.push(options)
      state.calls.push(`resume ${options.resumeSessionId}`)
      if (!state.persistence) throw new Error('session persistence is not ready')
      await state.resumeGate
      const agent = fakeAgent(state, ctx, options.resumeSessionId, options.agentOptions)
      await options.setup?.(ctx, agent)
      state.live.set(options.resumeSessionId, agent)
      return { agent, dispose: async () => { state.live.delete(options.resumeSessionId) } }
    },
  }
  const subagents: DshSubagents = {
    async startActivation() { throw new Error('this test never births a member through the host') },
    async sendMessage() { throw new Error('this test never speaks as the captain') },
    async prompt(request) {
      state.calls.push(`prompt ${request.childSessionId}`)
      state.prompts.push(request)
      // 宿主的规矩（manager.ts deliverPrompt → resolveCreationAncestry → control.ts rejectPrompt）：
      // 树根不活着就不收，真话留在 cause 里，外面只看 code。
      if (state.refusePrompts || !state.live.has(SESSIONS.captain)) {
        throw Object.assign(new Error('subagent follow-up is temporarily unavailable'), { code: 'subagent/delivery-unavailable', details: { childSessionId: request.childSessionId } })
      }
      let member = state.live.get(request.childSessionId)
      if (member === undefined) {
        member = fakeAgent(state, ctx, request.childSessionId, state.memberRoute)
        state.live.set(request.childSessionId, member)
      }
      const message: DshMessage = { id: `m-${state.prompts.length}`, role: 'user', content: request.content, source: { kind: 'user' } }
      member.followup(message)
      return { messageId: message.id }
    },
  }
  ctx = {
    get: (name) => {
      if (name === 'agents') return registry
      if (name === 'subagents') return subagents
      if (name === 'sessionPersistence') return state.persistence ? {} : undefined
      return undefined
    },
    effect: () => { throw new Error('this test never registers a host effect') },
    on: () => () => {},
    inject: () => { throw new Error('this test never injects') },
    agents: registry,
    subagents,
    sessions: { get: () => undefined, flush: async () => true },
  }
  // 同一个对象（不拷贝）：测试改 host.persistence 之类，注册表闭包里读的就是这一份。
  return Object.assign(state, { ctx })
}

/** 账上先只搬档案（队长、甲、乙都还没出生，会话编号一个都没有），队员口子就是真的 createDshAgents 接在这个假宿主上。 */
async function kernelOn(host: Host): Promise<{ kernel: Kernel; agents: AgentPort; log: LoggerPort & { lines: string[] } }> {
  const log = logbook()
  let kernel: Kernel | undefined
  const agents = createDshAgents({
    ctx: host.ctx,
    log,
    agentOptions: ROUTE,
    rootOfChild: (child) => {
      const captain = kernel?.teamOf(child.sheetId)?.captain
      return captain === undefined ? undefined : refOf(captain)
    },
  })
  const started = new Kernel({ store: createMemoryStore(), agents, log })
  kernel = started
  await started.start()
  await started.importTeam(SPEC)
  return { kernel: started, agents, log }
}

/**
 * 账上有一支队伍（队长、甲、乙），三位的会话编号都记在档案上（出生过了）。
 * 回的是档案上的那三位，够直接 send。
 */
async function team(host: Host) {
  const { kernel, agents, log } = await kernelOn(host)
  const unborn = kernel.teamOf(SPEC.id)!
  await kernel.attachSession(unborn.captain!.id, SESSIONS.captain)
  await kernel.attachSession(unborn.members[0]!.id, SESSIONS.jia)
  await kernel.attachSession(unborn.members[1]!.id, SESSIONS.yi)
  await kernel.sealCaptain(SPEC.id)
  const born = kernel.teamOf(SPEC.id)!
  const ref = (node: NodeRecord): NodeRef => refOf(node)
  return { kernel, agents, log, captain: ref(born.captain!), jia: ref(born.members[0]!), yi: ref(born.members[1]!) }
}

const got = (host: Host, sessionId: string): string[] => host.inbox.get(sessionId) ?? []

test('T1 队长的 AI 路线：出生时就记进会话；冷恢复带着路线兜底、补记进会话；会话里记下的优先', async () => {
  // 一、出生：路线一出生就记在队长的会话里，不等它跑第一步模型。
  {
    const host = fakeHost()
    const { agents, kernel } = await kernelOn(host)
    const captain = kernel.teamOf(SPEC.id)!.captain!
    const born = await agents.spawn!(refOf(captain), undefined, captain.charter)
    assert.deepEqual(host.calls, [`create ${born.sessionId}`])
    assert.deepEqual(host.creates[0]?.agentOptions, ROUTE, '出生时带着路线')
    assert.deepEqual(host.sessions.get(born.sessionId), [ROUTE], '路线要记进队长的会话（落盘的那种），不能只活在 agent 对象里')
    assert.deepEqual(got(host, born.sessionId), [], '队长一步模型都没跑过——这正是以前会丢路线的那种队长')
  }

  // 二、补空：修之前出生的队长，会话里没有路线；宿主重启，谁都冷了。对它说一句。
  {
    const host = fakeHost()
    const { kernel, captain } = await team(host)
    assert.equal(host.sessions.get(SESSIONS.captain), undefined, '场面：会话里没记过路线')
    assert.equal(host.live.size, 0, '场面：宿主刚重启，谁都冷着')
    const receipt = await kernel.command({ commandId: 'c1', sheetId: SPEC.id, type: 'node.talk', payload: { nodeId: captain.nodeId, text: '在吗' } })
    assert.equal(receipt.ok, true, `话要送到队长手里；实际回执：${JSON.stringify(receipt)}`)
    assert.deepEqual(host.resumes.map((resume) => resume.agentOptions), [ROUTE], '冷恢复要带着路线兜底')
    assert.deepEqual(host.sessions.get(SESSIONS.captain), [ROUTE], '会话里没路线就补记上：以后路线配置改了、宿主再重启，它也不丢')
    assert.deepEqual(got(host, SESSIONS.captain), ['[对话] 在吗'], '话真到了队长手里')
  }

  // 三、记下的优先：用户重启前给队长换过模型（会话里记着别的路线）。恢复时带的兜底不许顶替它。
  {
    const host = fakeHost()
    const { kernel, captain } = await team(host)
    const chosen = { provider: 'someone-else', model: 'their-1' }
    host.sessions.set(SESSIONS.captain, [chosen])
    const receipt = await kernel.command({ commandId: 'c2', sheetId: SPEC.id, type: 'node.talk', payload: { nodeId: captain.nodeId, text: '在吗' } })
    assert.equal(receipt.ok, true, `话要送到队长手里；实际回执：${JSON.stringify(receipt)}`)
    assert.deepEqual(host.resumes[0]?.agentOptions, ROUTE, '兜底照旧带着')
    assert.deepEqual(host.sessions.get(SESSIONS.captain), [chosen], '会话里记着别的路线：原样留着，不被兜底顶掉')
    assert.deepEqual(host.live.get(SESSIONS.captain)?.model.current(), chosen, '它下一步用的还是用户选的那条')
  }
})

test('T2 冷队员：先叫活它的队长再捎话；同一队长的在途恢复共用一回；宿主拒收翻成能照着做的人话', async () => {
  // 全冷：宿主刚重启，队长、甲、乙都不在宿主里；账上三个会话编号都在。先跟乙说。
  const host = fakeHost()
  const { kernel, agents, log, jia, yi } = await team(host)
  assert.equal(host.live.size, 0, '场面：谁都冷着')
  const receipt = await kernel.command({ commandId: 'c1', sheetId: SPEC.id, type: 'node.talk', payload: { nodeId: yi.nodeId, text: '在吗' } })
  assert.equal(receipt.ok, true, `话要送到乙手里；实际回执：${JSON.stringify(receipt)}\n适配层日志：\n${log.lines.join('\n')}`)
  // 次序：先恢复队长，再给乙捎话——宿主只在树根活着的时候收。
  assert.deepEqual(host.calls, [`resume ${SESSIONS.captain}`, `prompt ${SESSIONS.yi}`])
  assert.deepEqual(host.prompts[0]?.content, [{ type: 'text', text: '[对话] 在吗' }], '捎给乙的是用户那句，开头带记号')
  assert.deepEqual(got(host, SESSIONS.yi), ['[对话] 在吗'], '话真到了乙手里')
  // 内核记了这一句（话先送到、才记账）。
  const logLines = await kernel.read('getLog', { sheetId: SPEC.id }) as Array<{ text: string; kind: string }>
  assert.equal(logLines.filter((line) => line.text.includes('说了一句话')).length, 1, '过程记录里该有这一句')
  assert.equal(receipt.note, '跟「乙」说了一句话')
  assert.ok(log.lines.includes(`info pantheon: woke root agent ${SESSIONS.captain} (for a message for member ${SESSIONS.yi})`), `叫醒队长要留一行，写明是为谁；实际：\n${log.lines.join('\n')}`)

  // 同一队长：两句话同时到两个冷队员手里（宿主重启之后），队长只恢复一回。
  host.live.clear()
  host.calls.length = 0
  host.resumes.length = 0
  let release = (): void => {}
  host.resumeGate = new Promise<void>((resolve) => { release = resolve })
  const both = [agents.send(jia, '[对话] 甲在吗', { kind: 'talk' }), agents.send(yi, '[对话] 乙在吗', { kind: 'talk' })]
  assert.deepEqual(host.calls, [`resume ${SESSIONS.captain}`], '两句话都到了，第二句要等这一回恢复，不另起一回')
  release()
  const sent = await Promise.all(both)
  assert.equal(host.resumes.length, 1, '队长只恢复了一回')
  assert.ok(sent.every((one) => one.messageId.startsWith('m-')), '两句话都拿到了回执编号')
  assert.deepEqual(got(host, SESSIONS.jia), ['[对话] 甲在吗'])
  assert.deepEqual(got(host, SESSIONS.yi), ['[对话] 在吗', '[对话] 乙在吗'], '乙上一句还在会话里，新的一句接在后面')
  // 恢复落空要出声：会话存储读不了的时候，日志里写明是哪位、为什么；错照旧往上抛。
  host.live.clear()
  host.calls.length = 0
  host.persistence = false
  await assert.rejects(agents.send(yi, '[对话] 还在吗', { kind: 'talk' }), /session persistence is not ready/)
  assert.ok(log.lines.some((line) => line.startsWith(`error pantheon: could not wake root agent ${SESSIONS.captain} (for a message for member ${SESSIONS.yi}): `)), `日志里该有一行“叫不醒队长”及原因；实际：\n${log.lines.join('\n')}`)
  // 落空的那一回不留尾巴：下一次照常能叫醒。
  host.persistence = true
  assert.deepEqual(got(host, SESSIONS.yi), ['[对话] 在吗', '[对话] 乙在吗'], '没送到的话一句也不多')

  // 宿主拒收（树在收拢、在场名额满了……）：回成能照着做的人话；真话进过程记录。
  host.live.clear()
  host.refusePrompts = true
  const linesBefore = log.lines.length
  const refused = await kernel.command({ commandId: 'c2', sheetId: SPEC.id, type: 'node.talk', payload: { nodeId: yi.nodeId, text: '再说一句' } })
  assert.deepEqual(refused, { ok: false, error: { code: 'unknown', message: '这位队员现在叫不醒，这句话没送到', whatYouCanDo: '过一会儿再说一次；还不行就先跟队长说' } }, '回执要是能照着做的人话，不是「遇到一个问题」')
  assert.ok(log.lines.slice(linesBefore).some((line) => line.includes('[subagent/delivery-unavailable]') && line.includes('subagent follow-up is temporarily unavailable')), `宿主的真话要进过程记录；实际：\n${log.lines.slice(linesBefore).join('\n')}`)
  const after = await kernel.read('getLog', { sheetId: SPEC.id }) as Array<{ text: string; kind: string }>
  assert.equal(after.filter((line) => line.text.includes('说了一句话')).length, 1, '没送到就不记“说了一句话”')
  // 别的错照旧往上抛，不翻、不吞。
  const other = await agents.send({ ...yi, sessionId: undefined }, '[对话] 没出生的队员', { kind: 'talk' }).catch((error: unknown) => error)
  assert.ok(other instanceof Error && other.message === 'this member has no session yet', `别的错原样抛出；实际：${String(other)}`)
})
