/**
 * 「七位接上图纸」步 2 · A 堆（W308；细则在 docs/handoff/w291-conclusion.md §三）。假宿主在 ./support/fake-host.ts。
 *
 * 这一版用户看不出任何变化：开关是「某位队员的档案上有了 botId，而且名单在」。A 堆把开关之前的代码全写完，
 * 开关本身（配置文件把 botId 传进去、已有图纸跑迁移、把假名单换成 DS Bot 真提供的）在 B 堆，要等 Fei-Craft/DS-Bot #3028。
 *
 * 所以这个文件里带 botId 的 spec 都是先直接交给内核放进账里、再装插件的（见 seeded），只有第一条绊线走配置文件那条真路。
 * 认不认得出一位 agent，看的是它出生那一刻的事实：万神殿的工具挂上了没有、系统提示那一节写的是谁。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, createMemoryStore, type AgentPort } from '../../core/src/index.ts'
import { MEMBER_TOOLS } from '../src/tools.ts'
import { inject } from '../src/index.ts'
import { ROSTER_SERVICE } from '../src/roster.ts'
import { fakeHost, fakeRoster, nodesOf, specWithBots, teamFile, type FakeHost } from './support/fake-host.ts'

const JIA = 'session-jia-1111'
/** 万神殿自己那些工具，按名字排好序比（宿主 ToolsService 给的次序不作数）。 */
const OURS = [...MEMBER_TOOLS].sort()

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
 * 调用方自己收尾：用完 host.unload()。
 */
async function seeded(config: { roster?: object } = {}): Promise<FakeHost> {
  const store = createMemoryStore()
  const seeder = new Kernel({ store, agents: silentAgents() })
  await seeder.start()
  await seeder.importTeam(specWithBots())
  seeder.dispose()
  const host = await fakeHost(store)
  if (config.roster !== undefined) host.provideRoster(config.roster)
  await host.load()
  return host
}

// ---------- A1 适配层读名单、填 sessionBot ----------

test('A1① 经 apply()：名单在，带 botId 的队员换了一段再来出生，认得出——队员那 6 个工具挂上，那一节写的是甲', async () => {
  const roster = fakeRoster({ [JIA]: 'sess-jia-new' })
  const host = await seeded({ roster })
  // 档案上甲还没有会话编号；新段当然不在会话索引里——只有问名单才认得出
  const jia = host.born('sess-jia-new')
  assert.deepEqual([...host.names(jia)].sort(), OURS)
  assert.match(await host.promptOf(jia), /你是「甲」。管资料/)
  assert.match(await host.promptOf(jia), /你是甲。/)
  assert.ok(roster.asked.sessionBot >= 1, '认人要问名单')
  await host.unload()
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
