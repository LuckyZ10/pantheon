/**
 * DS Bot 的名单在万神殿这边怎么读（「七位接上图纸」步 2 · A1；src/roster.ts）。
 *
 * 名单是别人给的，所以这里守的全是「别人给错了，万神殿怎么办」：
 *   不在——常态，当没有、不出声；形状不对——当没有、出一次声；问它时它抛了——当查不到、出一次声；
 *   拿 Bot 编号本身冒充当前会话（DS Bot 0.4.3 的 chatOf 就是这么兜底的）——当查不到、出一次声。
 * 「出一次声」是字面意思：同一种问题连续只说一遍，好了再说一声。内核每认一次人都要问名单，每次都说的日志没法查。
 * 还有一条：每次都现问，不存结果——名单换了答案，下一次问就是新的。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LoggerPort } from '../../core/src/index.ts'
import type { DshContext } from '../src/dsh.ts'
import { ROSTER_SERVICE, readRoster, type DshBotRoster } from '../src/roster.ts'

function rig() {
  const services = new Map<string, unknown>()
  const lines: string[] = []
  const log: LoggerPort = {
    info: (message) => { lines.push(`info ${message}`) },
    warn: (message) => { lines.push(`warn ${message}`) },
    error: (message) => { lines.push(`error ${message}`) },
  }
  const state = { getThrows: false }
  // 宿主的 ctx.get：给了就给，没给回 undefined（照 cordis reflect.ts:247）。
  const ctx = {
    get: (name: string): unknown => {
      if (state.getThrows) throw new Error('the host lost its services')
      return services.get(name)
    },
  } as unknown as DshContext
  const reader = readRoster(ctx, log)
  return {
    lines,
    state,
    reader,
    warns: () => lines.filter((line) => line.startsWith('warn ')),
    provide: (roster: unknown) => { services.set(ROSTER_SERVICE, roster) },
    remove: () => { services.delete(ROSTER_SERVICE) },
  }
}

/** 一块听话的名单：两个方向各一张表，数被问了几次。 */
function table(bots: Record<string, string> = {}) {
  const self = {
    asked: { sessionBot: 0, botSession: 0 },
    bots: new Map(Object.entries(bots)),
    sessions: new Map(Object.entries(bots).map(([botId, sessionId]) => [sessionId, botId])),
    sessionBot(sessionId: string): string | undefined { self.asked.sessionBot += 1; return self.sessions.get(sessionId) },
    botSession(botId: string): string | undefined { self.asked.botSession += 1; return self.bots.get(botId) },
  }
  self satisfies DshBotRoster
  return self
}

test('名单不在（常态）：两样都回查不到，present() 是 false，一句日志也不留', () => {
  const r = rig()
  assert.equal(r.reader.present(), false)
  assert.equal(r.reader.sessionBot('sess-x'), undefined)
  assert.equal(r.reader.botSession('bot-x'), undefined)
  assert.deepEqual(r.lines, [])
})

test('名单在、形状对：问什么答什么；每次都现问——问几次它被查几次，它换了答案下一次问就是新的', () => {
  const r = rig()
  const roster = table({ 'bot-jia': 'sess-jia-1' })
  r.provide(roster)
  assert.equal(r.reader.present(), true)
  assert.equal(r.reader.botSession('bot-jia'), 'sess-jia-1')
  assert.equal(r.reader.sessionBot('sess-jia-1'), 'bot-jia')
  assert.deepEqual(roster.asked, { sessionBot: 1, botSession: 1 })
  // 它换了一段（没经过万神殿）
  roster.bots.set('bot-jia', 'sess-jia-2')
  roster.sessions.clear()
  roster.sessions.set('sess-jia-2', 'bot-jia')
  assert.equal(r.reader.botSession('bot-jia'), 'sess-jia-2', '不存上一次的答案')
  assert.equal(r.reader.sessionBot('sess-jia-1'), undefined, '上一段它不认了，万神殿就不认')
  assert.deepEqual(roster.asked, { sessionBot: 2, botSession: 2 })
  // 表上没有的：查不到，不出声
  assert.equal(r.reader.botSession('bot-nobody'), undefined)
  assert.equal(r.reader.sessionBot('sess-nobody'), undefined)
  assert.deepEqual(r.lines, [])
})

test('名单在、但不是万神殿要的形状（DS Bot 0.4.3 现成的 chatOf / selfOf / botOf）：当没有；出一次声、点名缺什么；连问三次还是这一行', () => {
  const r = rig()
  r.provide({ chatOf: (id: string) => id, selfOf: () => undefined, botOf: () => undefined })
  assert.equal(r.reader.present(), false)
  assert.equal(r.reader.sessionBot('sess-x'), undefined)
  assert.equal(r.reader.botSession('bot-y'), undefined)
  assert.equal(r.reader.sessionBot('sess-z'), undefined)
  assert.equal(r.warns().length, 1)
  assert.match(r.warns()[0]!, new RegExp(`"${ROSTER_SERVICE}"`))
  assert.match(r.warns()[0]!, /sessionBot\(sessionId\) and botSession\(botId\)/)
  assert.equal(r.lines.length, 1, '没有别的行：既没挂上，也没出错，就这一句提醒')
})

test('形状后来对了：先说一声“现在对了”，之后能用', () => {
  const r = rig()
  r.provide({ chatOf: (id: string) => id })
  r.reader.botSession('bot-jia')
  r.provide(table({ 'bot-jia': 'sess-jia-1' }))
  assert.equal(r.reader.botSession('bot-jia'), 'sess-jia-1')
  assert.deepEqual(r.lines.map((line) => line.split(' ')[0]), ['warn', 'info'], '坏了一回（说一次）、好了（说一次），第二问正常不留话')
  assert.match(r.lines[1]!, /is provided in the shape pantheon reads/)
})

test('问它时它抛了：当查不到，出一次声、带着栈；它好了再说一声', () => {
  const r = rig()
  let broken = true
  r.provide({
    sessionBot: (sessionId: string): string | undefined => { if (broken) throw new Error(`roster exploded for ${sessionId}`); return `bot-of-${sessionId}` },
    botSession: () => undefined,
  })
  assert.equal(r.reader.sessionBot('sess-x'), undefined)
  assert.equal(r.reader.sessionBot('sess-y'), undefined)
  assert.equal(r.warns().length, 1, '第二回不重复说')
  assert.match(r.warns()[0]!, /sessionBot" threw for session sess-x: Error: roster exploded for sess-x/)
  assert.match(r.warns()[0]!, /\n\s+at /, '栈要留着——事后查记录的人靠它找到出错的那一行')
  broken = false
  assert.equal(r.reader.sessionBot('sess-z'), 'bot-of-sess-z')
  assert.deepEqual(r.lines.map((line) => line.split(' ')[0]), ['warn', 'info'])
})

test('botSession 拿 Bot 编号本身冒充当前会话（DS Bot 0.4.3 的 chatOf 兜底）：当查不到，出一次声', () => {
  const r = rig()
  // 照 0.4.3 的 store.js:1042：chatOf = botId => sessionIdOf(botOf(botId)?.sessionId) ?? botId
  const current = new Map<string, string>([['bot-live', 'sess-live-2']])
  r.provide({
    sessionBot: () => undefined,
    botSession: (botId: string): string => current.get(botId) ?? botId,
  })
  assert.equal(r.reader.botSession('bot-live'), 'sess-live-2', '真住在别的段：照答')
  assert.deepEqual(r.lines, [])
  assert.equal(r.reader.botSession('bot-gone'), undefined, '查不到却回它自己的编号：不算')
  assert.equal(r.reader.botSession('bot-gone'), undefined)
  assert.equal(r.warns().length, 1)
  assert.match(r.warns()[0]!, /says bot bot-gone lives in a session named like the bot itself/)
})

test('答得不是非空字符串（undefined、空串、数字、对象）：都当查不到，不出声', () => {
  const r = rig()
  const answers: unknown[] = [undefined, '', '   ', 42, { id: 'bot-x' }, null]
  r.provide({
    sessionBot: (): unknown => answers.shift(),
    botSession: (): unknown => answers.shift(),
  })
  for (let round = 0; round < 3; round += 1) {
    assert.equal(r.reader.sessionBot('sess-x'), undefined)
    assert.equal(r.reader.botSession('bot-y'), undefined)
  }
  assert.deepEqual(answers, [])
  assert.deepEqual(r.lines, [])
})

test('读名单这个动作本身抛了（宿主的服务表读不了）：当名单不在，出一次声；名单本来就不在的，宿主好了也不补话', () => {
  const r = rig()
  r.state.getThrows = true
  assert.equal(r.reader.present(), false)
  assert.equal(r.reader.sessionBot('sess-x'), undefined)
  assert.equal(r.reader.botSession('bot-y'), undefined)
  assert.equal(r.warns().length, 1)
  assert.match(r.warns()[0]!, /could not read "dsBotRoster": Error: the host lost its services/)
  r.state.getThrows = false
  assert.equal(r.reader.present(), false, '宿主好了，名单本来就不在')
  // 名单不在是常态：不补一声“好了”——从没说过它坏，只是读不了
  assert.deepEqual(r.lines.map((line) => line.split(' ')[0]), ['warn'])
  r.provide(table({ 'bot-jia': 'sess-jia-1' }))
  assert.equal(r.reader.botSession('bot-jia'), 'sess-jia-1', '名单来了，直接能用')
  assert.deepEqual(r.lines.map((line) => line.split(' ')[0]), ['warn'])
})

test('名单被卸掉之后再出现、又坏：毛病从头再说一遍（不会因为“上次说过了”就一直哑着）', () => {
  const r = rig()
  r.provide({ chatOf: (id: string) => id })
  r.reader.botSession('bot-jia')
  r.remove()
  assert.equal(r.reader.present(), false)
  assert.equal(r.lines.length, 1, '卸掉那一下不出声')
  r.provide({ chatOf: (id: string) => id })
  r.reader.botSession('bot-jia')
  assert.equal(r.warns().length, 2, '再坏一次，再说一次')
  for (const line of r.warns()) assert.match(line, /not in the shape pantheon reads/, '两次说的都是这件事（不是别的毛病顶替的）')
})
