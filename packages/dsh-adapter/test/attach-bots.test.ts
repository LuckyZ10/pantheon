/**
 * 「七位接上图纸」步 2 · A 堆（细则在 docs/handoff/w291-conclusion.md §三）。假宿主在 ./support/fake-host.ts。
 *
 * 这一版用户看不出任何变化：开关是「某位队员的档案上有了 botId，而且名单在」。A 堆把开关之前的代码全写完，
 * 开关本身（配置文件把 botId 传进去、已有图纸跑迁移、把假名单换成 DS Bot 真提供的）在 B 堆，要等 Fei-Craft/DS-Bot #3028。
 *
 * 所以这个文件里带 botId 的 spec 都是先直接交给内核放进账里、再装插件的（见 seeded），只有第一条绊线走配置文件那条真路。
 * 认不认得出一位 agent，看的是它出生那一刻的事实：万神殿的工具挂上了没有、系统提示那一节写的是谁。
 *
 * 后半（A3）验接上来的**队长**：它不出生；名单查不到时不挡别人（Hermes 定的“乙”）；名单后来对上、不用重启就自己恢复；
 * 队长找不到时图纸、名牌、底栏各写什么原句、开始不了一个字不记；混合队里队长找不到时队员的出生被搁下、重载一次才生；
 * 出生出来、此刻冷着的队员，队长找不到时跟它说话也回队长那两句；主线加的「启动时核冷队长」不碰接上来的队长（A3⑧）。
 * 走出生那条真路的几条用 bootstrapped（账上先只搬进档案，再带着 team 配置装插件）。
 * 最后八条（挂不上①–⑧）：接上来的队员身上万神殿的工具挂不上时，出声但放行（Hermes 12-04 定）——它照常活着、照常说话，
 * 真话进过程记录，图上记成“需要你”；旧队伍（不带 botId）照旧抛。出事的三种造法是假宿主的 host.unmountable。
 * ⑦⑧ 是队长没挂全时点“开始”：不拦、留话；⑧ 队长还冷着、挂不上是叫醒它那一刻才知道的（隔离宿主实跑出来的）——第一次点就留话。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, createMemoryStore, type AgentPort, type TeamSpec } from '../../core/src/index.ts'
import type { CommandReceipt, Conversation, SheetSummary, SheetView } from '../../contract/src/index.ts'
import { CAPTAIN_TOOLS, MEMBER_TOOLS } from '../src/tools.ts'
import { inject } from '../src/index.ts'
import { ROSTER_SERVICE } from '../src/roster.ts'
import { ATTACHED_CAPTAIN_TOOLS_INCOMPLETE, ATTACHED_CAPTAIN_UNREACHABLE, ATTACHED_TOOLS_INCOMPLETE, ATTACHED_UNREACHABLE, BIRTH_HELD, attachedUnreachable } from '../src/phrases.ts'
import { fakeHost, fakeRoster, nodesOf, specWithBots, teamFile, type Born, type FakeHost, type MountFault } from './support/fake-host.ts'

const JIA = 'session-jia-1111'
/** 队长和甲各自的 Bot 编号（和 specWithBots 里写的一样；只是测试里的字串，不是真编号）。 */
const CAPTAIN = 'session-captain-0000'
/** 万神殿自己那些工具，按名字排好序比（宿主 ToolsService 给的次序不作数）。 */
const OURS = [...MEMBER_TOOLS].sort()
/** 队长手里的那 11 个：队员那 6 个 + 队长那 5 个，同样按名字排好序比。 */
const CAPTAIN_OURS = [...MEMBER_TOOLS, ...CAPTAIN_TOOLS].sort()

/** 不说话的队员口子：只在往账里放队伍时用（内核启动需要它在）。 */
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

/** 插件日志里和「挂工具」有关、又不该出现的行（挂上了、挂不上）。陌生人不该留这种行。 */
const mountLines = (host: FakeHost): string[] => host.lines.filter((line) => /pantheon: (mounted|could not mount)/.test(line))

/** 配置文件那份档案，经 readTeamSpec 进插件之后图纸上是什么样。名单给不给都查一遍：两种都不该有变化。 */
async function bootWithRosterInConfig(withRoster: boolean): Promise<ReturnType<typeof snapshot>> {
  const file = teamFile(specWithBots())
  const store = createMemoryStore()
  const host = await fakeHost(store)
  const snapshot = () => {
    const nodes = nodesOf(store, 'demo')
    return {
      names: nodes.map((node) => String(node['name'])).sort(),
      /** 账上每一位队员记录里带 botId 这个键的（不限哪张图纸）。 */
      withBotId: [...store.nodes.entries()].filter(([, record]) => 'botId' in record).map(([id]) => id),
      created: host.created.length,
      activated: host.activated.length,
    }
  }
  try {
    // 宿主配了默认模型（不然出生在第一步就被拒，这条就守不到“照旧出生”）。
    host.defaults.selection = { provider: 'host-default', model: 'host-a' }
    if (withRoster) host.provideRoster(fakeRoster({ 'session-captain-0000': 'sess-captain-now', [JIA]: 'sess-jia-now' }))
    await host.load({ team: file.path })
    return snapshot()
  } finally {
    await host.unload()
    file.remove()
  }
}

test('绊线：配置文件里写了 botId，经 readTeamSpec 进插件，图纸上一个都没有——队长和队员照旧出生（到 B2 打开开关时才允许改）', async () => {
  for (const withRoster of [false, true]) {
    const after = await bootWithRosterInConfig(withRoster)
    // 档案文件里确实写着 botId（不然这条测试什么都没守）
    const spec = specWithBots()
    assert.equal(spec.captain.botId, 'session-captain-0000')
    assert.equal(spec.members[0].botId, JIA)
    // 图纸上一个都没有
    assert.deepEqual(after.withBotId, [], withRoster ? '名单在也不许有' : '名单不在更不许有')
    // 三位都照旧出生：队长一个会话，两位队员各一个——没有哪位因为“接的是本人”而不生
    assert.deepEqual(after.names, ['乙', '甲', '队长'])
    assert.equal(after.created, 1, '队长该经 registry.create 出生一次')
    assert.equal(after.activated, 2, '甲、乙该经 subagents.startActivation 各出生一次')
  }
})

/**
 * 账上先放一支带 botId 的队伍，再装插件。队伍是直接交给内核的（配置那条路现在不传 botId，绊线守着）。
 * 回的 store 是账本身（事后从账上重读档案，看编号有没有被谁改过）。
 */
async function seededWithStore(config: { roster?: object } = {}): Promise<{ host: FakeHost; store: ReturnType<typeof createMemoryStore> }> {
  const store = createMemoryStore()
  const seeder = new Kernel({ store, agents: silentAgents() })
  await seeder.start()
  await seeder.importTeam(specWithBots())
  seeder.dispose()
  const host = await fakeHost(store)
  if (config.roster !== undefined) host.provideRoster(config.roster)
  await host.load()
  return { host, store }
}

/** 账上先放一支带 botId 的队伍，再装插件（A1 用）。调用方自己收尾：用完 host.unload()。 */
async function seeded(config: { roster?: object } = {}): Promise<FakeHost> {
  return (await seededWithStore(config)).host
}

/**
 * 账上先放一支「已经接上来」的队伍，再装插件（A2 用）。和 seeded() 只差几步：档案上队长和甲记着它们出生时的旧段
 * （attachSession 做的事）、乙记着它出生的会话、队长已合上（sealCaptain）——图纸不再是“正在组队”，说话、开对话面板都走得通。
 * 队长和甲是接上来的 Bot，乙是出生出来的：一支混合队。旧段是「上次见到它住在哪」；此刻住在哪只有名单知道。
 * 回的 store 是账本身（事后从账上重读档案，看编号有没有被谁改过）。
 */
async function attached(config: { roster?: object } = {}): Promise<{ host: FakeHost; store: ReturnType<typeof createMemoryStore> }> {
  const store = createMemoryStore()
  const seeder = new Kernel({ store, agents: silentAgents() })
  await seeder.start()
  await seeder.importTeam(specWithBots())
  const team = seeder.teamOf('demo')!
  await seeder.attachSession(team.captain!.id, CAPTAIN_OLD)
  await seeder.attachSession(team.members[0].id, JIA_OLD)
  await seeder.attachSession(team.members[1].id, YI_SESSION)
  await seeder.sealCaptain('demo')
  seeder.dispose()
  const host = await fakeHost(store)
  if (config.roster !== undefined) host.provideRoster(config.roster)
  await host.load()
  return { host, store }
}

/** 档案上记着的旧段（attachSession 时写上去的）。 */
const CAPTAIN_OLD = 'sess-captain-old'
const JIA_OLD = 'sess-jia-old'
/** 乙出生时的会话（它不带 botId，这个编号一直就是它）。 */
const YI_SESSION = 'sess-yi'
/** 账上某位队员的编号（事后从账上读）。 */
const idOf = (store: ReturnType<typeof createMemoryStore>, name: string): string => {
  const node = nodesOf(store, 'demo').find((candidate) => candidate['name'] === name)
  assert.ok(node !== undefined, `账上该有${name}`)
  return String(node['id'])
}
const jiaId = (store: ReturnType<typeof createMemoryStore>): string => idOf(store, '甲')
const viewOf = (host: FakeHost): Promise<SheetView> => host.read<SheetView>('getSheet', { id: 'demo' })
const badgeOf = async (host: FakeHost, name: string) => (await viewOf(host)).nodes.find((node) => node.name === name)?.badge
const talk = (host: FakeHost, nodeId: string, text: string): Promise<CommandReceipt> => host.command('demo', 'node.talk', { nodeId, text })
/** 账上“你跟谁说了句话”那类记录（flow.user-said）：话先送到才算说过，送不到一条都不多（kernel.ts node.talk 的 beforeCommit）。 */
const saidChanges = (store: ReturnType<typeof createMemoryStore>): unknown[] => [...store.changes.entries()].filter(([, change]) => change.kind === 'flow.user-said').map(([, change]) => change)
/** 回执上那两句（被拒时内核原样回口子给的那两句）。 */
const saidIn = (receipt: CommandReceipt): { message: string; whatYouCanDo: string } | undefined => (receipt.ok ? undefined : { message: receipt.error.message, whatYouCanDo: String(receipt.error.whatYouCanDo) })

// ---------- A1 适配层读名单、填 sessionBot ----------

test('A1① 经 apply()：名单在，带 botId 的队员换了一段再来出生，认得出——队员那 6 个工具挂上，那一节写的是甲', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-new' })
  const { host, store } = await seededWithStore({ roster })
  try {
    // 装插件时画图纸问名单「甲此刻住在哪」，查到了就记上档案（A3：它从此算出生了，agents.ts 的 noteLocated）——
    // 所以这一段此刻在会话索引里，agent/created 一来就认得出。找它住在哪要问名单。
    const jia = host.born('sess-jia-new')
    assert.deepEqual([...host.names(jia)].sort(), OURS)
    assert.match(await host.promptOf(jia), /你是「甲」。管资料/)
    assert.match(await host.promptOf(jia), /你是甲。/)
    assert.ok(roster.asked.botSession >= 1, '找它此刻住在哪要问名单')
    assert.equal(nodesOf(store, 'demo').find((node) => node['name'] === '甲')?.['sessionId'], 'sess-jia-new', '档案上记的是名单说的当前段')
    // 它又换了一段（压缩一次换一个）：档案上记着上一段，新段不在会话索引里——这一回只有问名单才认得出
    roster.bots.set(JIA, 'sess-jia-third')
    roster.sessions.set('sess-jia-third', JIA)
    const askedBefore = roster.asked.sessionBot
    const third = host.born('sess-jia-third')
    assert.deepEqual([...host.names(third)].sort(), OURS, '换了段，照旧认得出')
    assert.equal(roster.asked.sessionBot - askedBefore, 1, '认人要问名单')
    assert.equal(nodesOf(store, 'demo').find((node) => node['name'] === '甲')?.['sessionId'], 'sess-jia-new', '档案上的编号没被谁改：还是上一段（“上次见到它住在哪”）')
  } finally {
    await host.unload()
  }
})

test('A1② 不给名单：内核的口子是空的——同一位拿新段编号来是陌生人，什么都不挂、不出声，那一节是空的', async () => {
  const host = await seeded()
  const agent = host.born('sess-jia-new')
  assert.deepEqual(host.names(agent), [])
  assert.equal(await host.promptOf(agent), '')
  assert.deepEqual(mountLines(host), [])
  await host.unload()
})

test('A1③ 名单不进 inject：没装 DS Bot 的宿主上插件照样装得上', () => {
  assert.equal(inject.includes(ROSTER_SERVICE), false)
  assert.deepEqual(inject.filter((service) => /roster|bot/i.test(service)), [])
})

test('A1④ 不在图纸上的 Bot 来了：问一次名单就回，什么都不挂；那一节是空的，也不出声', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-new' })
  const host = await seeded({ roster })
  const askedBefore = roster.asked.sessionBot
  const stranger = host.born('sess-someone-else')
  assert.equal(roster.asked.sessionBot - askedBefore, 1, '挂工具的监听问一次就回')
  assert.deepEqual(host.names(stranger), [])
  assert.equal(await host.promptOf(stranger), '')
  assert.equal(roster.asked.sessionBot - askedBefore, 2, '写那一节再问一次，也是问一次就回')
  assert.deepEqual(mountLines(host), [])
  await host.unload()
})

test('A1⑤ DS Bot 比 Pantheon 晚加载：名单后来才来，下一段出生就认得（每次现取，不在启动时取一次存起来）', async () => {
  const host = await seeded()
  const early = host.born('sess-jia-new')
  assert.deepEqual(host.names(early), [], '名单还没来：认不出')
  const roster = fakeRoster({ [JIA]: 'sess-jia-third' })
  host.provideRoster(roster)
  const later = host.born('sess-jia-third')
  assert.deepEqual([...host.names(later)].sort(), OURS, '名单来了之后出生的：认得出')
  // 先前那一段没人再提：认人是出生那一刻的事，不回头补
  assert.deepEqual(host.names(early), [])
  await host.unload()
})

test('A1⑥ 名单又没了（DS Bot 被卸掉）：之后出生的认不出；已经挂上去的不动', async () => {
  const host = await seeded()
  const roster = fakeRoster({ [JIA]: 'sess-jia-new' })
  const remove = host.provideRoster(roster)
  const first = host.born('sess-jia-new')
  assert.deepEqual([...host.names(first)].sort(), OURS)
  await remove()
  const next = host.born('sess-jia-next')
  assert.deepEqual(host.names(next), [], '名单不在了：认不出')
  assert.deepEqual([...host.names(first)].sort(), OURS, '已经挂在甲身上的工具还在')
  await host.unload()
})

// ---------- A2 接上来的队员：先问名单“此刻住在哪”，问不到就拒、就画成够不着 ----------

test('A2① 名单说它此刻住在另一段：话落在当前段，旧段一条没有；档案上的编号没被改；对话面板读的也是当前段', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    // 四段会话宿主里都还在（旧的两段、新的两段），都没活着的 agent
    for (const id of [CAPTAIN_OLD, JIA_OLD, 'sess-captain-now', 'sess-jia-now']) host.cold(id)
    const before = nodesOf(store, 'demo').map((node) => [node['name'], node['sessionId']] as const)
    const receipt = await talk(host, jiaId(store), '把上次的图找出来')
    assert.equal(receipt.ok, true, JSON.stringify(receipt))
    // 内核在话前加 [对话] 标记（markerText），和给出生的队员送话一样——接上来的不另起一套
    assert.deepEqual(host.saidOf('sess-jia-now'), [{ by: 'user', text: '[对话] 把上次的图找出来' }], '话落在当前段')
    assert.deepEqual(host.saidOf(JIA_OLD), [], '旧段一条都没有')
    assert.deepEqual(host.resolved, ['sess-jia-now'], '只请控制器找当前段，没去碰旧段')
    assert.deepEqual(host.woke, ['sess-jia-now'], '冷着的当前段叫活了')
    // 档案上的编号一个都没改：旧段还记在那儿（它是“上次见到住在哪”，只由正式的换段登记改）
    assert.deepEqual(nodesOf(store, 'demo').map((node) => [node['name'], node['sessionId']] as const), before)
    // 对话面板：读的是当前段
    host.say('sess-jia-now', 'node', '找到了')
    const conversation = await host.read<Conversation>('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'node', id: jiaId(store) }) })
    assert.deepEqual(conversation.messages.map((message) => message.text), ['把上次的图找出来', '找到了'], '面板上不显示标记')
    // 它现在的样子：活着、没在干活
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' })
    assert.match(host.lines.join('\n'), /pantheon: woke attached root agent sess-jia-now \(for a message for it\)/)
    assert.equal(saidChanges(store).length, 1, '话送到了：账上记下“你说了这句”')
  } finally {
    await host.unload()
  }
})

test('A2② 名单查不到它此刻住在哪（不在 / 回空 / 回 Bot 编号本身 / 名单根本不在）：话拒收——回执是那两句，旧段和新段一条都没有，没请控制器，日志写真话', async () => {
  /** 四种「查不到」，各造一个名单。 */
  const rosters: Array<[string, () => object | undefined]> = [
    ['名单在、这位不在表上', () => fakeRoster({ [CAPTAIN]: 'sess-captain-now' })],
    ['名单回空串', () => ({ sessionBot: () => undefined, botSession: () => '' })],
    ['名单把 Bot 编号本身当答案', () => { const r = fakeRoster({ [CAPTAIN]: 'sess-captain-now' }); r.fallbackToSelf = true; return r }],
    ['名单根本不在（没装 DS Bot 的宿主）', () => undefined],
  ]
  for (const [why, make] of rosters) {
    const { host, store } = await attached({ ...(make() === undefined ? {} : { roster: make()! }) })
    try {
      for (const id of [CAPTAIN_OLD, JIA_OLD]) host.cold(id)
      const receipt = await talk(host, jiaId(store), '在吗')
      assert.deepEqual(saidIn(receipt), { message: attachedUnreachable('甲').message, whatYouCanDo: ATTACHED_UNREACHABLE.whatYouCanDo }, why)
      assert.equal(receipt.ok === false ? receipt.error.code : undefined, 'needs-you', why)
      // 没有一句话落到任何一段：旧段、Bot 编号本身、别的什么段
      assert.deepEqual(host.followups, [], why)
      assert.deepEqual(host.resolved, [], `${why}：没请控制器`)
      assert.deepEqual(host.woke, [], `${why}：没有谁被叫活`)
      // 话没送到就不记账：账上“你说了句话”那类记录（flow.user-said）一条都没多
      assert.equal(saidChanges(store).length, 0, `${why}：不记账`)
      // 真话进过程记录。A3 起这句话到不了适配层——内核那道「还没出生」的闸先问口子，口子说够不着就挡下了，那一行是内核写的
      assert.match(host.lines.join('\n'), /warn kernel: worker "甲" \(demo-m1 on demo\) is unreachable now; refused: 找不到「甲」现在的对话，话送不过去/, why)
      // 不经那道闸、直接送话的路（改完要求要告诉它一声）照旧走到适配层：适配层那句真话还在
      const told = await host.command('demo', 'node.setRequirements', { nodeId: jiaId(store), texts: ['以后先给目录'], mode: 'append' })
      assert.equal(told.ok, true, `${why}：要求本身记下了；实际 ${JSON.stringify(told)}`)
      assert.match(host.lines.join('\n'), /could not tell where attached bot session-jia-1111 \(甲 on demo\) lives now; a message for it was not delivered/, why)
      assert.deepEqual(host.followups, [], `${why}：到底没有一句话落到任何一段`)
    } finally {
      await host.unload()
    }
  }
})

test('A2③ 它冷着：先请宿主叫活、再把话交给它；已经活着的再说一句不叫第二回；它开始干活名牌跟着变', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    host.cold('sess-jia-now')
    // 冷着的队员在图上看不出“冷”：名牌只分干活 / 空闲（和出生的队员一样，冷不冷只有宿主知道）
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' }, '还没人碰它：空闲的样子，和出生的队员一样')
    const first = await talk(host, jiaId(store), '第一句')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.deepEqual(host.resolved, ['sess-jia-now'])
    assert.deepEqual(host.woke, ['sess-jia-now'], '控制器把冷着的当前段叫活了')
    const agent = host.live.get('sess-jia-now')!
    assert.ok(agent !== undefined, '它这会儿活在宿主里')
    assert.match(host.lines.join('\n'), /pantheon: woke attached root agent sess-jia-now/, '叫活了记一行')
    // 已经活着：再说不请控制器第二回
    const second = await talk(host, jiaId(store), '第二句')
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.deepEqual(host.resolved, ['sess-jia-now'], '活着的那次没再叫')
    assert.deepEqual(host.saidOf('sess-jia-now').filter((line) => line.by === 'user').map((line) => line.text), ['[对话] 第一句', '[对话] 第二句'])
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' })
    host.running(agent)
    // 宿主报它在干活：名牌跟着变；说明是内核刚送完话记下的那一句（和出生的队员同一套，activity 优先于默认的“正在干活”）
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'working', label: '正在工作', note: '正在想你刚才说的话' }, '它正在干活，名牌跟着变')
    assert.equal(saidChanges(store).length, 2, '两句都送到了，账上记两条')
  } finally {
    await host.unload()
  }
})

test('A2③b 名单说它住在这段，宿主却叫不醒（这段的写入权在别处）：回“叫不醒”那两句、话没交出去、日志里有宿主的真话', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    host.cold('sess-jia-now')
    host.refuseWake.on = true
    const receipt = await talk(host, jiaId(store), '在吗')
    assert.equal(receipt.ok, false, JSON.stringify(receipt))
    if (!receipt.ok) {
      assert.equal(receipt.error.code, 'unknown')
      assert.equal(receipt.error.message, '这位队员现在叫不醒，这句话没送到')
      assert.equal(receipt.error.whatYouCanDo, '过一会儿再说一次；还不行就先跟队长说')
    }
    assert.deepEqual(host.followups, [], '话没交出去')
    assert.equal(saidChanges(store).length, 0, '不记账')
    const log = host.lines.join('\n')
    assert.match(log, /pantheon: attached bot session sess-jia-now \(甲 on demo\) could not take a message \[pantheon\/attached-unreachable\]/)
    assert.match(log, /gateway\/internal.*the session writer is held elsewhere/, '宿主的 code 和原话在里面')
  } finally {
    await host.unload()
  }
})

test('A2④ 够不着的样子：名牌“需要你”带那一句、底栏数上它、图纸“需要你”；对话面板打得开但是空的——不退回去读旧段；找回来就复原', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now' })
  const { host, store } = await attached({ roster })
  try {
    host.cold(JIA_OLD)
    host.cold('sess-captain-now')
    host.say(JIA_OLD, 'node', '旧段里的一句老话')
    host.say('sess-captain-now', 'node', '队长在')
    const jia = jiaId(store)
    const view = await viewOf(host)
    assert.deepEqual(view.nodes.find((node) => node.id === jia)?.badge, { state: 'needs-you', label: '需要你', note: attachedUnreachable('甲').message })
    assert.equal(view.sheet.status, 'needs-you')
    assert.match(view.statusLine, /^1 位队员找不到，需要你看一眼/)
    const conversation = await host.read<Conversation>('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'node', id: jia }) })
    assert.deepEqual(conversation.messages, [], '读不到：空的，不退回去读旧段那句老话')
    assert.equal(conversation.status?.state, 'needs-you')
    assert.equal(conversation.status?.note, attachedUnreachable('甲').message)
    assert.equal(conversation.canSend, true, '面板照旧能发（发出去被拒时回那两句）')
    // 找回来了（名单这下知道它在哪了）：名牌、底栏、对话都回到原样
    roster.bots.set(JIA, 'sess-jia-now')
    host.cold('sess-jia-now')
    const back = await viewOf(host)
    assert.equal(back.sheet.status, 'idle', `回来了；实际：${back.statusLine}`)
    assert.deepEqual(back.nodes.find((node) => node.id === jia)?.badge, { state: 'idle', label: '空闲', note: '等着接活' }, '冷着的也和出生的队员一样：空闲')
    assert.equal(saidChanges(store).length, 0)
  } finally {
    await host.unload()
  }
})

test('A2⑤ 混合队（队长接上来、乙出生出来）：跟冷着的乙说话，先把队长叫活——找的是队长此刻住的那段，不是档案上的旧段；直接跟冷着的队长说话，话也落在当前段', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now' })
  const { host, store } = await attached({ roster })
  try {
    // 三段都冷着：队长的旧段、队长的当前段、乙的会话
    for (const id of [CAPTAIN_OLD, 'sess-captain-now', YI_SESSION]) host.cold(id)
    // 跟冷着的乙说话。宿主的规矩：树根不活着就不收给孩子的话——所以先叫活队长。
    const relay = await talk(host, idOf(store, '乙'), '出个图')
    assert.equal(relay.ok, true, JSON.stringify(relay))
    assert.deepEqual(host.prompts, [{ childSessionId: YI_SESSION, text: '[对话] 出个图' }], '话交给了乙')
    // 叫活队长走的是名单 + 会话控制器：找的是当前段。这段假宿主的 registry.resume 一调就抛——走了旧路这条就到不了这里。
    assert.ok(host.resolved.includes('sess-captain-now'), `该请控制器找队长的当前段；实际 ${JSON.stringify(host.resolved)}`)
    assert.ok(host.woke.includes('sess-captain-now'), '冷着的当前段叫活了')
    assert.equal(host.resolved.includes(CAPTAIN_OLD), false, '没去碰档案上的旧段')
    assert.match(host.lines.join('\n'), /pantheon: woke attached root agent sess-captain-now \(for a message for member sess-yi\)/)
    assert.doesNotMatch(host.lines.join('\n'), /only through sessionController|could not wake root agent/, '没走 registry.resume 那条旧路')
    // 直接跟冷着的队长说话（它既是队长、又是接上来的 Bot）：同样落在当前段，旧段一条没有
    const direct = await talk(host, idOf(store, '队长'), '开始吧')
    assert.equal(direct.ok, true, JSON.stringify(direct))
    assert.deepEqual(host.saidOf('sess-captain-now'), [{ by: 'user', text: '[对话] 开始吧' }])
    assert.deepEqual(host.saidOf(CAPTAIN_OLD), [])
    assert.equal(saidChanges(store).length, 2)
  } finally {
    await host.unload()
  }
})

// ---------- A3 接上来的队长：不出生；查不到不挡别人；名单后来对上自己恢复；队长找不到时开始不了 ----------

/** 乙也接的是 Bot 本人时的编号（测试里的字串，不是真编号）。 */
const YI_BOT = 'session-yi-3333'

type Book = ReturnType<typeof createMemoryStore>
/** 账上某位队员的档案（事后从账上重读）。 */
const recordOf = (store: Book, name: string): Record<string, unknown> | undefined => nodesOf(store, 'demo').find((node) => node['name'] === name)

/**
 * 走出生那条真路（A3 用）：账上先**只搬进档案**（importTeam：一位都没出生、没合上），再带着 team 配置装插件——
 * 插件启动时 bootstrapTeam 照常跑一遍。配置文件那条路现在不传 botId（绊线守着），可账上的档案带着：
 * importTeam 见图纸已经有了就什么都不做，所以出生那几步看到的就是带 botId 的档案。
 * 宿主配了默认模型：要出生的队员才过得过第一步（没配模型被拒是另一回事，default-model 那组测试管）。
 * cold：装插件前先在宿主里铺下几段落了盘、没活着的会话（出生时要叫活队长的当前段）。
 * 回的 file 是 team 配置指向的那个文件：用完由调用方收尾（要重载插件的测试还得用它）；faults：装插件前先让哪几段挂不上工具（host.unmountable）——“第一次装插件那一刻就出事”是这么造的。
 */
async function bootstrapped(config: { roster?: object; spec?: TeamSpec; cold?: string[]; faults?: ReadonlyArray<readonly [sessionId: string, fault: MountFault]> } = {}): Promise<{ host: FakeHost; store: Book; file: ReturnType<typeof teamFile> }> {
  const spec = config.spec ?? specWithBots()
  const store = createMemoryStore()
  const seeder = new Kernel({ store, agents: silentAgents() })
  await seeder.start()
  await seeder.importTeam(spec)
  seeder.dispose()
  const host = await fakeHost(store)
  host.defaults.selection = { provider: 'host-default', model: 'host-a' }
  if (config.roster !== undefined) host.provideRoster(config.roster)
  for (const id of config.cold ?? []) host.cold(id)
  for (const [sessionId, fault] of config.faults ?? []) host.unmountable(sessionId, fault)
  const file = teamFile(spec)
  await host.load({ team: file.path })
  return { host, store, file }
}
const release = async (made: { host: FakeHost; file: ReturnType<typeof teamFile> }): Promise<void> => { await made.host.unload(); made.file.remove() }

/** 等账上落定（记会话是异步排进图纸的队的，读图纸那一刻它才刚排进去）：最多等一秒。 */
async function settled(landed: () => boolean, what: string): Promise<void> {
  for (let tried = 0; tried < 200 && !landed(); tried += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(landed(), what)
}

test('A3① 队长是接上来的 Bot（走出生那条真路）：队长不出生——registry.create 一次没调；它此刻住的那段记上档案；要出生的乙照旧由它派出来（经会话控制器叫活它）；图纸不卡“正在组队”；重启再跑一遍是空操作', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host, store, file } = await bootstrapped({ roster, cold: ['sess-captain-now'] })
  try {
    assert.deepEqual(host.created, [], '队长不经 registry.create 出生')
    assert.equal(host.activated.length, 1, '只有乙出生一次（经 subagents.startActivation）')
    assert.equal(recordOf(store, '乙')?.['sessionId'], host.activated[0]!.sessionId, '乙的会话编号记上档案')
    assert.equal(recordOf(store, '队长')?.['sessionId'], 'sess-captain-now', '队长档案上记的是名单说的当前段')
    assert.equal(recordOf(store, '甲')?.['sessionId'], 'sess-jia-now')
    assert.ok(host.resolved.includes('sess-captain-now'), `派乙出来之前，经会话控制器找的是队长的当前段；实际 ${JSON.stringify(host.resolved)}`)
    assert.ok(host.woke.includes('sess-captain-now'), '冷着的当前段叫活了')
    const view = await viewOf(host)
    assert.equal(view.sheet.assembling, false, '图纸不卡“正在组队”')
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal(view.canRun, true)
    assert.equal(view.captain.name, '领袖', '队长名牌写的是圈名')
    const log = host.lines.join('\n')
    assert.match(log, /info pantheon: attached bot 队长 of "demo" to the session it lives in now/)
    assert.match(log, /info pantheon: member "乙" of "demo" was born/)
    assert.doesNotMatch(log, /captain of "demo" was born|was not born|could not tell where attached bot/)
    // 直接跟队长说话：落在它的当前段
    const direct = await talk(host, idOf(store, '队长'), '开始吧')
    assert.equal(direct.ok, true, JSON.stringify(direct))
    assert.deepEqual(host.saidOf('sess-captain-now').filter((line) => line.by === 'user').map((line) => line.text), ['[对话] 开始吧'])
    // 重启再跑一遍：谁都有会话了，谁都不再出生
    await host.unload()
    await host.load({ team: file.path })
    assert.equal(host.activated.length, 1, '重启再跑一遍是空操作')
    assert.deepEqual(host.created, [])
    assert.equal((await viewOf(host)).sheet.assembling, false)
  } finally {
    await release({ host, file })
  }
})

test('A3② 三位都是接上来的 Bot、名单不知道队长住在哪：谁都不出生、插件起得来、队伍照样合上；队长档案上不记任何编号（不退回 Bot 编号本身）；图纸“需要你”、队长名牌照旧写圈名；够得着的甲照常说话', async () => {
  const spec = specWithBots()
  spec.members[1] = { ...spec.members[1], botId: YI_BOT }
  const roster = fakeRoster({ [JIA]: 'sess-jia-now', [YI_BOT]: 'sess-yi-now' })
  const { host, store, file } = await bootstrapped({ spec, roster, cold: ['sess-jia-now', 'sess-yi-now'] })
  try {
    assert.deepEqual(host.created, [])
    assert.deepEqual(host.activated, [], '一位都没生')
    const captain = recordOf(store, '队长')
    assert.equal(captain?.['botId'], CAPTAIN, '档案上的 botId 还在')
    assert.equal('sessionId' in (captain ?? {}), false, '队长档案上没记会话——不退回 Bot 编号本身，也没别的编号可退')
    assert.equal(recordOf(store, '甲')?.['sessionId'], 'sess-jia-now')
    assert.equal(recordOf(store, '乙')?.['sessionId'], 'sess-yi-now')
    const view = await viewOf(host)
    assert.equal(view.sheet.assembling, false, '队伍照样合上：队长找不到不挡别人')
    assert.equal(view.sheet.status, 'needs-you')
    // 名牌不换字，照旧写圈名（Athena 07 号的 H 节：长句进名牌会被卡片压住；合主线时把主线的做法带进来）。那句“现在怎么了”在队长的角标上（下面）和底栏里。
    assert.equal(view.captain.name, '领袖', '队长名牌照旧写圈名')
    assert.notEqual(view.captain.name, ATTACHED_CAPTAIN_UNREACHABLE.message, '那句长话不进名牌')
    assert.equal(view.statusLine, '队长找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal(view.canRun, false)
    assert.deepEqual(await badgeOf(host, '队长'), { state: 'needs-you', label: '需要你', note: ATTACHED_CAPTAIN_UNREACHABLE.message })
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' }, '够得着的队员照旧')
    // 开始：回队长那两句；话没交出去、不记账
    const before = [...store.changes.entries()].length
    const run = await host.command('demo', 'run.start', { id: 'demo', input: '出个图' })
    assert.deepEqual(saidIn(run), { message: ATTACHED_CAPTAIN_UNREACHABLE.message, whatYouCanDo: ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo })
    assert.equal(run.ok === false ? run.error.code : undefined, 'needs-you')
    assert.deepEqual(host.followups, [], '话没交出去')
    assert.deepEqual(host.resolved, [], '没请控制器')
    assert.deepEqual(host.woke, [], '没有谁被叫活')
    assert.equal(store.sheets.get('demo')?.run, undefined, '图纸上没有这一轮')
    assert.equal([...store.changes.entries()].length, before, '账上一笔没多')
    // 加人也一样要队长：回那两句
    const add = await host.command('demo', 'node.add', { name: '丙', duty: '搭把手', at: { x: 10, y: 10 } })
    assert.deepEqual(saidIn(add), { message: ATTACHED_CAPTAIN_UNREACHABLE.message, whatYouCanDo: ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo })
    // 够得着的甲照常说话（“乙”：一位找不到，全图的名牌不冻）
    const toJia = await talk(host, jiaId(store), '在吗')
    assert.equal(toJia.ok, true, JSON.stringify(toJia))
    assert.deepEqual(host.saidOf('sess-jia-now'), [{ by: 'user', text: '[对话] 在吗' }])
    assert.deepEqual(host.woke, ['sess-jia-now'], '冷着的甲叫活了；队长没被碰')
    const log = host.lines.join('\n')
    assert.match(log, /warn pantheon: could not tell where attached bot session-captain-0000 \(队长 on demo\) lives now; it is not on the team until the roster knows/)
    assert.doesNotMatch(log, /was not born|pantheon: could not start/, '没走“出生被拒”，插件也起得来')
  } finally {
    await release({ host, file })
  }
})

test('A3③ 名单后来对上了、没重启插件：装插件那天找不到的甲自己恢复——档案上补记当前段、名牌和底栏复原、说话送得到；日志写下它是怎么回来的', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now' })
  const { host, store, file } = await bootstrapped({ roster, cold: ['sess-captain-now'] })
  try {
    const jia = jiaId(store)
    // 装插件那一刻名单不知道甲住在哪：档案上没记会话，图上“需要你”，话拒收
    assert.equal('sessionId' in (recordOf(store, '甲') ?? {}), false, '档案上没记会话')
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'needs-you', label: '需要你', note: attachedUnreachable('甲').message })
    assert.equal((await viewOf(host)).statusLine, '1 位队员找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    const refused = await talk(host, jia, '在吗')
    assert.deepEqual(saidIn(refused), { message: attachedUnreachable('甲').message, whatYouCanDo: ATTACHED_UNREACHABLE.whatYouCanDo })
    assert.deepEqual(host.followups, [])
    // 名单对上了（比如用户刚在对话列表里把甲点开了一次）：插件没重启、内核没重开
    roster.bots.set(JIA, 'sess-jia-now')
    roster.sessions.set('sess-jia-now', JIA)
    host.cold('sess-jia-now')
    const back = await viewOf(host)
    assert.deepEqual(back.nodes.find((node) => node.id === jia)?.badge, { state: 'idle', label: '空闲', note: '等着接活' }, '名牌复原')
    assert.equal(back.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈', '底栏复原')
    // 档案上补记了它此刻住的那段（只补空：内核「出生了没有」的旧判断认档案）
    await settled(() => recordOf(store, '甲')?.['sessionId'] === 'sess-jia-now', '档案上该记下甲此刻住的那段')
    assert.match(host.lines.join('\n'), /info pantheon: attached teammate demo-m1 lives in session sess-jia-now now; recorded on its record/, '日志写下它是怎么回来的')
    // 说话送得到：落在当前段
    const ok = await talk(host, jia, '找到了吗')
    assert.equal(ok.ok, true, JSON.stringify(ok))
    assert.deepEqual(host.saidOf('sess-jia-now'), [{ by: 'user', text: '[对话] 找到了吗' }])
    assert.equal(saidChanges(store).length, 1, '只有送到的那句记了账')
  } finally {
    await release({ host, file })
  }
})

test('A3④⑤ 队长找不到那一相（原句从真跑里取）：图纸状态「需要你」、总目录写「需要你」、队长名牌照旧写圈名、那两句在它的卡角标上、底栏点名队长、开始的按钮暗着；真去开始，回队长那两句，话不交、一个字不记，也不退回档案上的旧段', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    // 档案上的旧段在宿主里落了盘：退回去它就“送得到”了——可那不是队长现在住的段
    host.cold(CAPTAIN_OLD)
    host.cold('sess-jia-now')
    const view = await viewOf(host)
    assert.equal(view.sheet.status, 'needs-you', '图纸状态')
    assert.equal(view.captain.name, '领袖', '队长名牌照旧写圈名，不写那句长话')
    assert.equal(view.statusLine, '队长找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈', '底栏')
    assert.equal(view.canRun, false, '开始的按钮暗着')
    assert.deepEqual(view.nodes.find((node) => node.name === '队长')?.badge, { state: 'needs-you', label: '需要你', note: ATTACHED_CAPTAIN_UNREACHABLE.message })
    const row = (await host.read<SheetSummary[]>('listSheets', {})).find((sheet) => sheet.id === 'demo')
    assert.equal(row?.status, 'needs-you')
    assert.equal(row?.statusLabel, '需要你', '总目录卡片上写“需要你”')
    assert.equal(row?.counts.needsYou, 1)
    // 真去开始：内核那道闸先问口子，口子说够不着——回队长那两句，不说“还没出生，稍等”
    const before = [...store.changes.entries()].length
    const run = await host.command('demo', 'run.start', { id: 'demo', input: '出个图' })
    assert.deepEqual(saidIn(run), { message: ATTACHED_CAPTAIN_UNREACHABLE.message, whatYouCanDo: ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo })
    assert.equal(run.ok === false ? run.error.code : undefined, 'needs-you')
    assert.deepEqual(host.followups, [], '话没交出去')
    assert.deepEqual(host.resolved, [], '没请控制器')
    assert.deepEqual(host.woke, [], '没有谁被叫活')
    assert.deepEqual(host.saidOf(CAPTAIN_OLD), [], '档案上的旧段一条都没有')
    assert.equal(store.sheets.get('demo')?.run, undefined, '图纸上没有这一轮')
    assert.equal([...store.changes.entries()].length, before, '账上一笔没多')
    assert.match(host.lines.join('\n'), /warn kernel: captain "队长" \(demo-lead on demo\) is unreachable now; refused: 找不到队长现在的对话，话送不过去/)
  } finally {
    await host.unload()
  }
})

test('A3⑥ 混合队、队长找不到：队里还有一位要队长派出来的乙——插件起得来（不硬生）、队伍照样合上、乙画成“需要你”写“队长找不到，没人派它出来”、一位都没生；队长找回来后乙的角标改成“要把万神殿关掉再打开”；重载一次，乙才出生', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-now' })
  const { host, store, file } = await bootstrapped({ roster, cold: ['sess-jia-now'] })
  try {
    assert.deepEqual(host.created, [])
    assert.deepEqual(host.activated, [], '乙没生：没人派它出来')
    assert.equal('sessionId' in (recordOf(store, '乙') ?? {}), false)
    let view = await viewOf(host)
    assert.equal(view.sheet.assembling, false, '队伍照样合上——不卡“正在组队”')
    assert.equal(view.sheet.status, 'needs-you')
    // 队长的名牌前后都是圈名（07 号的 H 节）；那两句在它的卡角标上和底栏里
    assert.equal(view.captain.name, '领袖', '队长名牌照旧写圈名，不写那句长话')
    // 底栏把两种分开数：找不到的是队长；乙不是“找不到”，是还没出生（照着“找不到”去对话列表里找它，是找不到的）
    assert.equal(view.statusLine, '队长找不到，需要你看一眼 · 1 位队员还没上岗，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
    assert.deepEqual(view.nodes.find((node) => node.name === '乙')?.badge, { state: 'needs-you', label: '需要你', note: BIRTH_HELD.captainLost.message })
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' }, '够得着的队员照旧')
    // 跟乙说话、开始一轮：都如实拒，不说“稍等”
    const toYi = await talk(host, idOf(store, '乙'), '出个图')
    assert.deepEqual(saidIn(toYi), { message: BIRTH_HELD.captainLost.message, whatYouCanDo: BIRTH_HELD.captainLost.whatYouCanDo })
    assert.deepEqual(host.prompts, [], '话没交给乙')
    const run = await host.command('demo', 'run.start', { id: 'demo', input: '出个图' })
    assert.deepEqual(saidIn(run), { message: ATTACHED_CAPTAIN_UNREACHABLE.message, whatYouCanDo: ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo })
    assert.equal(store.sheets.get('demo')?.run, undefined)
    const toJia = await talk(host, jiaId(store), '在吗')
    assert.equal(toJia.ok, true, JSON.stringify(toJia))
    assert.deepEqual(host.saidOf('sess-jia-now'), [{ by: 'user', text: '[对话] 在吗' }])
    const log = host.lines.join('\n')
    assert.match(log, /warn pantheon: could not tell where attached bot session-captain-0000 \(队长 on demo\) lives now; it is not on the team until the roster knows/)
    assert.match(log, /warn pantheon: member "乙" of "demo" was not born: its captain is an attached bot that cannot be reached now; pantheon will try again next time it starts/)
    assert.doesNotMatch(log, /pantheon: could not start|team "demo" was not born/, '没走“出生被拒”，插件起得来')
    // 队长找回来了（名单知道它在哪了）：队长的名牌还是圈名；乙的角标照实改成“要把万神殿关掉再打开”——乙这一回不会自己出生
    roster.bots.set(CAPTAIN, 'sess-captain-now')
    roster.sessions.set('sess-captain-now', CAPTAIN)
    host.cold('sess-captain-now')
    view = await viewOf(host)
    assert.equal(view.captain.name, '领袖', '队长名牌回到圈名')
    assert.deepEqual(view.nodes.find((node) => node.name === '乙')?.badge, { state: 'needs-you', label: '需要你', note: BIRTH_HELD.captainBack.message })
    assert.equal(view.statusLine, '1 位队员还没上岗，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈', '不写“一切正常”：还有一位等用户把插件关掉再打开')
    assert.deepEqual(host.activated, [], '队长回来了，乙还没生')
    // 把插件关掉再打开：这一回队长够得着，乙出生
    await host.unload()
    await host.load({ team: file.path })
    // 上面那句 deepEqual 把 host.activated 收窄成了空数组的类型：这里另起一个名字读，不然下面按 never 算
    const activated: readonly Born[] = host.activated
    const born = activated[0]
    assert.ok(born !== undefined, `乙这一回出生了；实际 subagents.startActivation 被调 ${activated.length} 回`)
    assert.equal(activated.length, 1, '只出生乙一位')
    assert.equal(recordOf(store, '乙')?.['sessionId'], born.sessionId)
    assert.equal(recordOf(store, '队长')?.['sessionId'], 'sess-captain-now', '队长的当前段记上档案')
    view = await viewOf(host)
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
  } finally {
    await release({ host, file })
  }
})

test('A3⑦ 出生出来、此刻冷着的队员，队长是接上来的 Bot、名单此刻找不到它：跟这位队员说话也回队长那两句（不说“遇到一个问题，过一会儿再看”）——话不交、不记账、不退回档案上的旧段；队长找回来了，不用重启，照旧先叫活队长再捎话', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    // 队长的旧段在宿主里落了盘：退回去它就“送得到”了——可那不是队长现在住的段
    host.cold(CAPTAIN_OLD)
    host.cold(YI_SESSION)
    const yi = idOf(store, '乙')
    // 图上：底栏点名队长找不到。乙出生过，冷着，名牌照旧“等着接活”——送不送得到，开口那一刻才知道
    assert.equal((await viewOf(host)).statusLine, '队长找不到，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    const refused = await talk(host, yi, '出个图')
    assert.deepEqual(saidIn(refused), { message: ATTACHED_CAPTAIN_UNREACHABLE.message, whatYouCanDo: ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo })
    assert.equal(refused.ok === false ? refused.error.code : undefined, 'needs-you')
    assert.deepEqual(host.prompts, [], '话没交给乙')
    assert.deepEqual(host.resolved, [], '没请控制器')
    assert.deepEqual(host.saidOf(CAPTAIN_OLD), [], '档案上的旧段一条都没有')
    assert.equal(saidChanges(store).length, 0, '没送到，不记账')
    assert.match(host.lines.join('\n'), /warn pantheon: a message for member sess-yi \(乙 on demo\) was not delivered: its captain is an attached bot that cannot be located now/)
    // 队长找回来了（名单知道它在哪了）：不用重启插件，照旧先叫活队长、再把话捎给乙
    roster.bots.set(CAPTAIN, 'sess-captain-now')
    roster.sessions.set('sess-captain-now', CAPTAIN)
    host.cold('sess-captain-now')
    const ok = await talk(host, yi, '再试一次')
    assert.equal(ok.ok, true, JSON.stringify(ok))
    assert.deepEqual(host.prompts, [{ childSessionId: YI_SESSION, text: '[对话] 再试一次' }], '这一回话交给了乙')
    assert.ok(host.resolved.some((id) => id === 'sess-captain-now'), `该请控制器找队长的当前段；实际 ${JSON.stringify(host.resolved)}`)
    assert.equal(saidChanges(store).length, 1, '只有送到的那句记了账')
  } finally {
    await host.unload()
  }
})

/** 一支旧队伍（不带 botId）：它的冷队长是主线「启动时核一遍」本来的对象。 */
const OLD_TEAM: TeamSpec = {
  id: 'old',
  name: '旧队伍',
  purpose: '队长和队员都是万神殿自己生的',
  captain: { name: '旧队长', duty: '带队伍', charter: '你是旧队长。', bounds: '' },
  members: [{ name: '旧队员', duty: '搭把手', charter: '你是旧队员。', bounds: '' }],
}

test('A3⑧ 主线加的「启动时核冷队长还叫不叫得醒」（宿主里没有路线可用时才核）不碰接上来的队长：名单知道它此刻住在哪、它冷着——装完插件没人叫它（它用自己的模型，没有“没有可用的 AI”那回事；要跟它说话时再叫，A2⑤）；同一宿主里旧队伍的冷队长照旧核', async () => {
  const store = createMemoryStore()
  const seeder = new Kernel({ store, agents: silentAgents() })
  await seeder.start()
  await seeder.importTeam(specWithBots())
  const attachedTeam = seeder.teamOf('demo')!
  await seeder.attachSession(attachedTeam.captain!.id, CAPTAIN_OLD)
  await seeder.attachSession(attachedTeam.members[0]!.id, JIA_OLD)
  await seeder.attachSession(attachedTeam.members[1]!.id, YI_SESSION)
  await seeder.sealCaptain('demo')
  // 同一账上再放一支旧队伍：它的冷队长这一步照旧要核，也当“核查跑到了”的记号
  await seeder.importTeam(OLD_TEAM)
  const oldTeam = seeder.teamOf(OLD_TEAM.id)!
  await seeder.attachSession(oldTeam.captain!.id, 'sess-old-captain')
  await seeder.attachSession(oldTeam.members[0]!.id, 'sess-old-member')
  await seeder.sealCaptain(OLD_TEAM.id)
  seeder.dispose()
  const host = await fakeHost(store)
  host.provideRoster(fakeRoster({ [CAPTAIN]: 'sess-captain-now' }))
  for (const id of ['sess-captain-now', CAPTAIN_OLD, 'sess-old-captain', 'sess-old-member']) host.cold(id)
  try {
    await host.load()
    // 这个假宿主没配默认模型、配置里也没有 modelRoute：宿主里没有路线可用，主线上这一步只在这样的时候才核
    assert.equal(host.defaults.selection, undefined)
    assert.equal(host.live.has('sess-captain-now'), false, '接上来的队长冷着')
    assert.deepEqual(host.resolved, [], '装插件本身不叫它')
    // 会话存储到了，核查跑起来。旧队伍的队长被试叫（这个假宿主的 registry.resume 一调就抛，留一行错误日志）：等这一行
    host.providePersistence()
    const tried = () => host.lines.some((line) => /error pantheon: could not wake root agent sess-old-captain \(for the startup check\)/.test(line))
    await settled(tried, `旧队伍的队长该在启动时被试叫一回；插件日志：\n${host.lines.join('\n')}`)
    // 核查那一圈循环后面全是微任务：过一个宏任务它一定跑完了
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(host.resolved, [], '接上来的队长没被请控制器叫')
    assert.deepEqual(host.woke, [], '也没被叫活')
    assert.equal(host.live.has('sess-captain-now'), false, '它还冷着')
    assert.doesNotMatch(host.lines.join('\n'), /woke attached root agent[^\n]*the startup check/, '日志里也没有“启动核查叫醒了它”')
  } finally {
    await host.unload()
  }
})

// ---------- 接上来的队员：工具挂不上时出声但放行（Hermes 12-04 定） ----------
//
// 以前挂不上就抛：agent/created 的监听一抛，这位 agent 的出生就失败。对万神殿自己生出来的队长那是对的（带着残缺工具活着比出生失败更坏）；
// 可接上来的队员是用户自己的 Bot——那等于万神殿把用户的 Bot 弄醒了又弄哑。所以对带 botId 的改成：真话进过程记录、图上记成“需要你”、它照常活着。
// 出事的三种造法在假宿主（host.unmountable）：没有工具服务、宿主收不了、收下了它却看不见。

/** 总目录里这一张的那一行。 */
const rowOfSheet = async (host: FakeHost): Promise<SheetSummary | undefined> => (await host.read<SheetSummary[]>('listSheets', {})).find((sheet) => sheet.id === 'demo')

test('挂不上① 接上来的队员（甲）冷着，跟它说话那一刻万神殿的工具挂不上：它照样被叫活、话照样送到——不因万神殿的事让用户的 Bot 叫不醒；哪一样没挂上、宿主的原话在过程记录里，没有一句“挂上了”', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    host.cold('sess-jia-now')
    host.unmountable('sess-jia-now', 'register-throws')
    const receipt = await talk(host, jiaId(store), '在吗')
    assert.equal(receipt.ok, true, JSON.stringify(receipt))
    assert.deepEqual(host.woke, ['sess-jia-now'], '它被叫活了')
    assert.deepEqual(host.saidOf('sess-jia-now'), [{ by: 'user', text: '[对话] 在吗' }], '话落在它当前这一段')
    assert.equal(saidChanges(store).length, 1, '话送到了：账上记下“你说了这句”')
    const agent = host.live.get('sess-jia-now')
    assert.ok(agent !== undefined, '它活着')
    assert.deepEqual(host.names(agent), [], '它手里一个万神殿的工具都没有——没留半套')
    // 真话只有一行：哪位（队员编号、Bot 编号）、哪一段、哪一样没挂上、宿主的原话，和“放行了”这个决定。
    // 不是“挂不上”原来那一行的样子——那一行是往上抛之前留的，这里不抛，所以不该有。
    const failures = host.lines.filter((line) => line.includes('could not mount'))
    assert.equal(failures.length, 1, `只留一行；实际：\n${host.lines.join('\n')}`)
    assert.match(failures[0]!, new RegExp(`^error pantheon: could not mount tools on attached teammate ${jiaId(store)} \\(bot ${JIA}\\) in session sess-jia-now \\(worker\\); left as it is so the bot stays usable, the blueprint shows it as needing you: Error: pantheon: could not register tool "hand_over" on sess-jia-now \\(worker\\): Error: the host refused to register a tool on this agent`))
    assert.equal(host.lines.filter((line) => line.includes('could not mount tools on sess-jia-now:')).length, 0, '没有“往上抛之前”的那一行')
    assert.equal(host.lines.filter((line) => /pantheon: mounted \d+ tools on sess-jia-now/.test(line)).length, 0, '没有一句“挂上了”')
  } finally {
    await host.unload()
  }
})

test('挂不上② 看得出：甲的工具挂不上，名牌“需要你”写那一句、图纸“需要你”、底栏另数一句“接不了图上的活”且不写“一切正常”、总目录“需要我”数上它，队长名牌还是圈名；它换了段、挂上了，图上自己复原', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host } = await attached({ roster })
  try {
    host.born('sess-captain-now')
    const plate = (await viewOf(host)).captain.name
    host.unmountable('sess-jia-now', 'no-tools')
    const jia = host.born('sess-jia-now')
    assert.deepEqual(host.names(jia), [])
    let view = await viewOf(host)
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'needs-you', label: '需要你', note: ATTACHED_TOOLS_INCOMPLETE.message })
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal(view.statusLine, '1 位队员接不了图上的活，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal(view.captain.name, plate, '队长名牌还是圈名')
    let row = await rowOfSheet(host)
    assert.equal(row?.status, 'needs-you')
    assert.equal(row?.counts.needsYou, 1, '总目录的“需要我”数上它')
    // 这一种的真话：它的 ctx 里没有工具服务
    assert.match(host.lines.join('\n'), /could not mount tools on attached teammate .* in session sess-jia-now \(worker\); .*this agent's ctx has no tools service/)
    // 技术原因不上图：名牌那一句里没有英文、没有那串编号
    assert.doesNotMatch(ATTACHED_TOOLS_INCOMPLETE.message, /[A-Za-z_]{3,}/)
    // 它换了一段（压缩一次换一个）：新段挂上了，图上自己复原，不用重启
    roster.bots.set(JIA, 'sess-jia-third')
    roster.sessions.set('sess-jia-third', JIA)
    const third = host.born('sess-jia-third')
    assert.deepEqual([...host.names(third)].sort(), OURS)
    assert.ok(host.lines.includes('info pantheon: mounted 6 tools on sess-jia-third (worker)'), '挂上了照旧留一行')
    view = await viewOf(host)
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' }, '名牌复原')
    assert.equal(view.sheet.status, 'idle')
    assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈', '底栏复原，一句不多')
    row = await rowOfSheet(host)
    assert.equal(row?.counts.needsYou, 0)
  } finally {
    await host.unload()
  }
})

test('挂不上③ 队长挂不上：底栏点名“队长派不了活”、队长名牌照旧写圈名（不写长句——Athena 07 的 H 节：名牌不换字）；它本人照常能说话、开始不挡；队长和队员都没挂上时合成一句，总目录数两件', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    host.born('sess-jia-now')
    host.unmountable('sess-captain-now', 'invisible')
    // 它的出生没失败（这一句要是抛了，就是万神殿把用户的 Bot 弄醒了又弄哑）
    const captain = host.born('sess-captain-now')
    assert.deepEqual(host.names(captain), [], '收下了却看不见：不算挂上，半套也不留')
    let view = await viewOf(host)
    assert.equal(view.captain.name, '领袖', '队长名牌照旧写圈名，不写长句')
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal(view.statusLine, '队长派不了活，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    // 它本人照常能用：用户在图上跟队长说话，话送到它手里——这就是放行的理由
    const receipt = await talk(host, idOf(store, '队长'), '在吗')
    assert.equal(receipt.ok, true, JSON.stringify(receipt))
    assert.deepEqual(host.saidOf('sess-captain-now').filter((line) => line.by === 'user').map((line) => line.text), ['[对话] 在吗'], '话落在队长手里')
    // 不挡（Hermes 12-04 定）：队长够得着、能说话，只是图上的活派不了——点开始时留话说这一轮派不出去（挂不上⑦）
    assert.equal(view.canRun, true)
    assert.match(host.lines.join('\n'), /could not mount tools on attached teammate .* in session sess-captain-now \(captain\); .*mounted tools on sess-captain-now \(captain\) but 11 of 11 are not visible there: hand_over, raise_issue, agree, negotiation_status, ack_annotation, resolve_annotation, task_assign, task_status, decide_negotiation, captain_load, escalate_load/)
    // 甲也没挂上：合成一句；总目录两件
    host.unmountable('sess-jia-now', 'no-tools')
    host.born('sess-jia-now')
    view = await viewOf(host)
    assert.equal(view.statusLine, '队长和另 1 位队员接不了图上的活，需要你看一眼 · 1 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOfSheet(host))?.counts.needsYou, 2)
  } finally {
    await host.unload()
  }
})

test('挂不上④ 它一直活着、挂得好好的，宿主那边后来才出事，这时把万神殿关掉再打开（重载时给活着的补挂）：挂不上，插件照常起来（以前这一抛让整块插件起不来）、那一行如实少数一位、图上记成“需要你”；宿主那边好了、再关开一次，它就挂上了', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host } = await attached({ roster })
  try {
    host.born('sess-captain-now')
    host.born('sess-jia-now')
    assert.deepEqual([...host.names(host.live.get('sess-jia-now')!)].sort(), OURS, '出事之前：挂得好好的')
    // 后来才出事（比如用户改了 DS Bot 的配置，拒了万神殿的一个工具名）
    host.unmountable('sess-jia-now', 'register-throws')
    await host.unload()
    const before = host.lines.length
    await host.load()
    const after = host.lines.slice(before)
    assert.ok(after.includes('info pantheon: kernel ready'), `插件该照常起来；实际：\n${after.join('\n')}`)
    assert.ok(after.includes('info pantheon: tools mounted on 1 of 2 live agent(s)'), `补挂那一行如实少数一位；实际：\n${after.join('\n')}`)
    assert.equal(after.filter((line) => line.includes('could not start')).length, 0, '没有“起不来”那一行')
    // 真话在：哪位、哪一样没挂上、宿主的原话，和放行这个决定；只有一行
    const failures = after.filter((line) => line.includes('could not mount tools on attached teammate'))
    assert.equal(failures.length, 1, `只留一行；实际：\n${after.join('\n')}`)
    assert.match(failures[0]!, /could not mount tools on attached teammate .* in session sess-jia-now \(worker\); left as it is so the bot stays usable.*could not register tool "hand_over" on sess-jia-now \(worker\): Error: the host refused to register a tool on this agent/)
    assert.equal(after.filter((line) => /pantheon: mounted \d+ tools on sess-jia-now/.test(line)).length, 0, '没有一句说它“挂上了”')
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'needs-you', label: '需要你', note: ATTACHED_TOOLS_INCOMPLETE.message })
    assert.equal((await viewOf(host)).statusLine, '1 位队员接不了图上的活，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    // 宿主那边好了：再关开一次，活着的它就挂上了，图上复原
    host.unmountable('sess-jia-now', undefined)
    await host.unload()
    await host.load()
    assert.deepEqual([...host.names(host.live.get('sess-jia-now')!)].sort(), OURS)
    assert.ok(host.lines.includes('info pantheon: tools mounted on 2 of 2 live agent(s)'), '这一回两位都挂上了')
    const view = await viewOf(host)
    assert.deepEqual(await badgeOf(host, '甲'), { state: 'idle', label: '空闲', note: '等着接活' })
    assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
  } finally {
    await host.unload()
  }
})

test('挂不上⑤ 旧队伍原行为一个字不变：乙是万神殿自己生出来的（不带 botId），工具挂不上照旧抛出去（出生失败）、过程记录里是原来那一行；图上不记“接不了图上的活”', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host } = await attached({ roster })
  try {
    const lineBefore = (await viewOf(host)).statusLine
    host.unmountable(YI_SESSION, 'register-throws')
    assert.throws(() => host.born(YI_SESSION), /the host refused to register a tool on this agent/, '出生这一下要抛出去（上面①没抛，才说明放行是只对接上来的）')
    const failures = host.lines.filter((line) => line.includes('could not mount'))
    assert.equal(failures.length, 1, `只留原来那一行；实际：\n${host.lines.join('\n')}`)
    assert.match(failures[0]!, /^error pantheon: could not mount tools on sess-yi: Error: pantheon: could not register tool "hand_over" on sess-yi \(worker\): Error: the host refused to register a tool on this agent/)
    assert.equal(host.lines.filter((line) => line.includes('attached teammate')).length, 0, '没有一句是冲着“接上来的队员”说的')
    assert.deepEqual(await badgeOf(host, '乙'), { state: 'idle', label: '空闲', note: '等着接活' }, '图上不记这一笔')
    assert.equal((await viewOf(host)).statusLine, lineBefore)
  } finally {
    await host.unload()
  }
})

test('挂不上⑥ 第一次装插件那一刻就出事（风险 1 的原型：接上来的队长被叫活时，宿主拒了万神殿的一个工具名）：插件照常起来、队伍照样合上、要出生的乙照旧出生（以前这一抛让整块插件起不来，一张图都打不开）；图上点名队长、队长名牌照旧写圈名；宿主那边好了、重载一次就复原', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  // bootstrapped 里装插件那一句要回 200 才走得下去：以前这里就是 500（反向验证里把放行拿掉，挂的正是这一句）
  const { host, store, file } = await bootstrapped({ roster, cold: ['sess-captain-now'], faults: [['sess-captain-now', 'register-throws']] })
  try {
    assert.ok(host.lines.includes('info pantheon: kernel ready'), '插件起来了')
    assert.equal(host.lines.filter((line) => line.includes('could not start')).length, 0, '没有“起不来”那一行')
    // 它本人是好的：叫活了、用户跟它说话送得到；要出生的乙照旧由它派出来（派活走的是会话控制器，不用它手里的工具）
    assert.ok(host.woke.includes('sess-captain-now'), '冷着的队长叫活了')
    assert.equal(host.activated.length, 1, '乙照旧出生一次')
    const said = await talk(host, idOf(store, '队长'), '在吗')
    assert.equal(said.ok, true, JSON.stringify(said))
    assert.deepEqual(host.saidOf('sess-captain-now').filter((line) => line.by === 'user').map((line) => line.text), ['[对话] 在吗'], '话落在队长手里')
    // 它手里一个万神殿的工具都没有（没留半套）；乙（万神殿自己生的）手里是整一套
    assert.deepEqual(host.names(host.live.get('sess-captain-now')!), [])
    assert.deepEqual([...host.names(host.live.get(host.activated[0]!.sessionId)!)].sort(), OURS, '乙的 6 个都在')
    // 图上说得出：队伍合上了、点名队长、队长名牌照旧写圈名、总目录数上它
    let view = await viewOf(host)
    assert.equal(view.sheet.assembling, false, '队伍照样合上')
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal(view.statusLine, '队长派不了活，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈')
    assert.equal(view.captain.name, '领袖', '队长名牌照旧写圈名，不写长句')
    const row = await rowOfSheet(host)
    assert.equal(row?.status, 'needs-you')
    assert.equal(row?.counts.needsYou, 1)
    // 真话在过程记录里：哪位、哪一段、哪一样没挂上、宿主的原话
    assert.match(host.lines.join('\n'), /error pantheon: could not mount tools on attached teammate .* in session sess-captain-now \(captain\); left as it is so the bot stays usable.*could not register tool "hand_over" on sess-captain-now \(captain\): Error: the host refused to register a tool on this agent/)
    // 宿主那边好了：照名牌上说的，把万神殿关掉再打开——活着的它就挂上了，图上复原
    host.unmountable('sess-captain-now', undefined)
    await host.unload()
    const before = host.lines.length
    await host.load({ team: file.path })
    assert.ok(host.lines.slice(before).includes('info pantheon: tools mounted on 2 of 2 live agent(s)'), '活着的两位（队长、乙）都挂上了')
    assert.deepEqual([...host.names(host.live.get('sess-captain-now')!)].sort(), CAPTAIN_OURS, '队长手里是它那 11 个')
    view = await viewOf(host)
    assert.equal(view.captain.name, '领袖', '队长名牌回到圈名')
    assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
    assert.equal((await rowOfSheet(host))?.counts.needsYou, 0)
  } finally {
    await release({ host, file })
  }
})

test('定稿两句（Athena 07 的 H 节）：够不着的——队员那句点名是哪位、队长那句点名队长，「你能做什么」同一句；逐字照抄。挂不上那两句 07 没定（字是我的）：只把用词向定稿看齐，界面上没有的词不出现', () => {
  // 够不着：字归 Athena，是她 07 号清单 H 节的定稿（Hermes 12-04 定）。队员那句点名：「甲」换成队员自己的名字。
  assert.equal(attachedUnreachable('甲').message, '找不到「甲」现在的对话，话送不过去')
  assert.equal(attachedUnreachable('乙').message, '找不到「乙」现在的对话，话送不过去', '说的是哪位队员，就写哪位的名字')
  assert.equal(ATTACHED_CAPTAIN_UNREACHABLE.message, '找不到队长现在的对话，话送不过去')
  assert.equal(ATTACHED_UNREACHABLE.whatYouCanDo, '去左边一栏的对话列表里，点开它一次；还不行，先跟别的队员说')
  assert.equal(ATTACHED_CAPTAIN_UNREACHABLE.whatYouCanDo, ATTACHED_UNREACHABLE.whatYouCanDo, '队长、队员同一句')
  // 界面上没有的词（「聊天窗口」）、「DeepSeek Harness 的」：这四句里都不出现
  for (const said of [attachedUnreachable('甲'), ATTACHED_CAPTAIN_UNREACHABLE, ATTACHED_TOOLS_INCOMPLETE, ATTACHED_CAPTAIN_TOOLS_INCOMPLETE]) {
    assert.doesNotMatch(`${said.message} ${said.whatYouCanDo}`, /聊天窗口|DeepSeek Harness/)
  }
})

test('出生被搁下那几句（Athena 07 的 H 节）：四句逐字照定稿，界面上不再说「出生」。最底下那一行那一句在内核 test/bot-identity.test.ts ⑩ 逐字验', () => {
  // 字归 Athena，是她 07 号清单 H 节的定稿（领袖 2026-12-04 定：界面上「出生」换成「上岗」）。以前是占位。
  assert.equal(BIRTH_HELD.captainLost.message, '还没上岗：队长找不到，没人派它出来')
  assert.equal(BIRTH_HELD.captainLost.whatYouCanDo, '先去左边一栏的对话列表里，点开队长一次；再点左边一栏的「插件」，把万神殿关掉，再打开')
  assert.equal(BIRTH_HELD.captainBack.message, '还没上岗：要把万神殿关掉再打开，它才上岗')
  assert.equal(BIRTH_HELD.captainBack.whatYouCanDo, '点左边一栏的「插件」，把万神殿关掉，再打开')
  // 这四句里「出生」一次都不出现
  for (const said of [BIRTH_HELD.captainLost, BIRTH_HELD.captainBack]) {
    assert.doesNotMatch(`${said.message} ${said.whatYouCanDo}`, /出生/)
  }
})

test('挂不上⑦ 队长没挂全时点“开始”：不拦——开始的话到了队长手里、这一轮照常记下；过程记录里留一笔“要你看”，写的是“队长派不了活”那一句（不是笼统的没做成）；名牌照旧写圈名。提示那一条在内核 test/bot-identity.test.ts ⑭ 验', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    host.born('sess-jia-now')
    host.unmountable('sess-captain-now', 'invisible')
    host.born('sess-captain-now')
    assert.equal((await viewOf(host)).captain.name, '领袖', '名牌照旧写圈名，不写长句')
    assert.equal((await viewOf(host)).statusLine, '队长派不了活，需要你看一眼 · 2 位队员等着接活 · 继承 3 个圈', '底栏那一句照旧')
    const run = await host.command('demo', 'run.start', { id: 'demo', input: '出个图' })
    assert.equal(run.ok, true, `不拦；实际 ${JSON.stringify(run)}`)
    assert.ok(host.saidOf('sess-captain-now').some((line) => line.by === 'user' && line.text.startsWith('[通知] 开始一轮。')), '开始的话到了队长手里')
    assert.ok(store.sheets.get('demo')?.run !== undefined, '这一轮照常记下')
    // 留的话在过程记录里（界面也从这条路读：getLog），归“要你看”
    const log = await host.read<Array<{ text: string; kind: string }>>('getLog', { sheetId: 'demo' })
    const problems = log.filter((entry) => entry.text.startsWith('开始了一轮，可是'))
    assert.deepEqual(problems.map((entry) => entry.text), [`开始了一轮，可是${ATTACHED_CAPTAIN_TOOLS_INCOMPLETE.message}`])
    assert.equal(problems[0]?.kind, 'need', '过程记录里归“要你看”')
  } finally {
    await host.unload()
  }
})

test('挂不上⑧ 队长还冷着、挂不上是叫醒它那一刻才知道的（隔离宿主实跑出来的：第一次点“开始”不出声，第二次点才出）：第一次点就留话——过程记录里那一笔“要你看”第一次点就在，写的是“队长派不了活”那一句；这一次点才把它叫活，话到了它手里、这一轮照常记下', async () => {
  const roster = fakeRoster({ [CAPTAIN]: 'sess-captain-now', [JIA]: 'sess-jia-now' })
  const { host, store } = await attached({ roster })
  try {
    host.born('sess-jia-now')
    // 队长冷着（宿主重启之后就是这样）：挂不上要等它被叫活那一刻才知道——和 ⑦ 不同，⑦ 是点之前就活着、账上早有它
    host.cold('sess-captain-now')
    host.unmountable('sess-captain-now', 'register-throws')
    assert.equal(host.live.has('sess-captain-now'), false, '点之前队长冷着')
    assert.deepEqual(host.woke, [], '点之前没人叫过它')
    const run = await host.command('demo', 'run.start', { id: 'demo', input: '出个图' })
    assert.equal(run.ok, true, `不拦；实际 ${JSON.stringify(run)}`)
    assert.deepEqual(host.woke, ['sess-captain-now'], '这一次点才把它叫活（挂工具在叫醒那一步，挂不上也是这时候才知道）')
    assert.ok(host.saidOf('sess-captain-now').some((line) => line.by === 'user' && line.text.startsWith('[通知] 开始一轮。')), '开始的话到了队长手里')
    assert.ok(store.sheets.get('demo')?.run !== undefined, '这一轮照常记下')
    // 留的话第一次点就在（以前内核在叫醒之前读队长的工具状态，读到“还没记下”，要到第二次点才出）
    const log = await host.read<Array<{ text: string; kind: string }>>('getLog', { sheetId: 'demo' })
    const problems = log.filter((entry) => entry.text.startsWith('开始了一轮，可是'))
    assert.deepEqual(problems.map((entry) => entry.text), [`开始了一轮，可是${ATTACHED_CAPTAIN_TOOLS_INCOMPLETE.message}`])
    assert.equal(problems[0]?.kind, 'need', '过程记录里归“要你看”')
    const view = await viewOf(host)
    assert.equal(view.captain.name, '领袖', '名牌照旧写圈名，不写长句')
  } finally {
    await host.unload()
  }
})
