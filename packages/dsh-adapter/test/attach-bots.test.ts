/**
 * 「七位接上图纸」步 2 · A 堆（W308；细则在 docs/handoff/w291-conclusion.md §三）。假宿主在 ./support/fake-host.ts。
 *
 * 这一版用户看不出任何变化：开关是「某位队员的档案上有了 botId，而且名单在」。A 堆把开关之前的代码全写完，
 * 开关本身（配置文件把 botId 传进去、已有图纸跑迁移、把假名单换成 DS Bot 真提供的）在 B 堆，要等 Fei-Craft/DS-Bot #3028。
 *
 * 所以这个文件里带 botId 的 spec 都是直接交给内核的（kernel.importTeam），只有第一条绊线走配置文件那条真路。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryStore } from '../../core/src/index.ts'
import { fakeHost, fakeRoster, nodesOf, specWithBots, teamFile } from './support/fake-host.ts'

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
    if (withRoster) host.provideRoster(fakeRoster({ 'session-captain-0000': 'sess-captain-now', 'session-jia-1111': 'sess-jia-now' }))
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
    assert.equal(spec.members[0].botId, 'session-jia-1111')
    // 图纸上一个都没有
    assert.deepEqual(after.withBotId, [], withRoster ? '名单在也不许有' : '名单不在更不许有')
    // 三位都照旧出生：队长一个会话，两位队员各一个——没有哪位因为“接的是本人”而不生
    assert.deepEqual(after.names, ['乙', '甲', '队长'])
    assert.equal(after.created, 1, '队长该经 registry.create 出生一次')
    assert.equal(after.activated, 2, '甲、乙该经 subagents.startActivation 各出生一次')
  }
})
