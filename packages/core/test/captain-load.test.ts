/**
 * 队长负荷的判级（§3.9）：阈值的边界、“或”的关系、静默的前提、过载压过留意、不刷屏。
 * 数字全部对着原文：watch 3/6，over 5/10/10分钟。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeCaptainLoad, judgeCaptainLoad, LOAD_REPORT_INTERVAL_MS, shouldReport } from '../src/captain-load.ts'

const load = (u: number, o: number, s?: number) => judgeCaptainLoad({ unreadReports: u, openDelegations: o, silenceSeconds: s })

test('线下就是 ok：没读的 0–2、没收回的 0–5、不算静默', () => {
  assert.equal(load(0, 0).level, 'ok')
  assert.equal(load(2, 5).level, 'ok')
  assert.equal(load(0, 0, 99999).level, 'ok', '没事可做时的安静不是问题')
})

test('watch 留意：没读的 ≥3 或 没收回的 ≥6，任一满足', () => {
  assert.equal(load(3, 0).level, 'watch')
  assert.equal(load(0, 6).level, 'watch')
  assert.equal(load(2, 5).level, 'ok', '差一个都不算')
  assert.equal(load(4, 9).level, 'watch', '都还没到 over')
})

test('over 过载：没读的 ≥5，或 没收回的 ≥10，任一满足', () => {
  assert.equal(load(5, 0).level, 'over')
  assert.equal(load(0, 10).level, 'over')
  assert.equal(load(4, 9).level, 'watch')
})

test('静默只在还有没读的回报时才算过载；没读的是 0，静默再久也不算', () => {
  assert.equal(load(1, 0, 600).level, 'over', '1 条没读 + 静默 10 分钟 → 过载')
  assert.equal(load(1, 0, 599).level, 'ok', '差 1 秒都不算过载；1 条没读连 watch 都不到，所以是 ok')
  assert.equal(load(0, 0, 99999).level, 'ok', '没读的是 0：静默不算问题')
})

test('silenceSeconds 读不到（undefined）：不算静默，不拿 0 冒充“刚干完”', () => {
  const r = load(1, 0, undefined)
  assert.equal(r.level, 'ok')
  assert.equal(r.silenceSeconds, 0, '给界面的数是 0，但判级没把它当成静默')
})

test('过载压过留意：满足 over 就不看 watch', () => {
  assert.equal(load(5, 20).level, 'over')
  assert.equal(load(1, 10, 1).level, 'over')
})

test('三个数原样带出来，界面不用再算', () => {
  const r = load(7, 8, 720)
  assert.equal(r.unreadReports, 7)
  assert.equal(r.openDelegations, 8)
  assert.equal(r.silenceSeconds, 720)
})

test('说成一句人话：数字，不是评价', () => {
  const text = describeCaptainLoad('做 PPT', load(7, 8, 720))
  assert.equal(text, '「做 PPT」的队长压着 7 条回报没读、8 件活没收回，已静默 12 分钟。')
  // 没读的是 0 就不说静默（没事可做的安静不是问题）。
  assert.equal(describeCaptainLoad('做 PPT', load(0, 10, 9999)), '「做 PPT」的队长压着 0 条回报没读、10 件活没收回。')
})

test('不刷屏：过线报一次；一直过线每 30 分钟最多再报一次；回到线下报一次“缓解了”', () => {
  const t0 = 1_000_000
  // 第一次过载：报。
  assert.equal(shouldReport('over', undefined, t0), 'report')
  // 一直过载，才过了 5 分钟：不报。
  assert.equal(shouldReport('over', { level: 'over', at: t0 }, t0 + 5 * 60_000), 'quiet')
  // 一直过载，到了 30 分钟：再报一次。
  assert.equal(shouldReport('over', { level: 'over', at: t0 }, t0 + LOAD_REPORT_INTERVAL_MS), 'report')
  // 过载后回到线下：报一次“缓解了”。
  assert.equal(shouldReport('ok', { level: 'over', at: t0 }, t0 + 1000), 'eased')
  // 一直正常：不响。
  assert.equal(shouldReport('ok', undefined, t0), 'quiet')
  assert.equal(shouldReport('watch', undefined, t0), 'quiet')
  // 缓解之后又过载：再报（上一次记的不是 over 了）。
  assert.equal(shouldReport('over', { level: 'ok', at: t0 }, t0 + 1000), 'report')
  // 缓解之后再正常：不重复报“缓解了”。
  assert.equal(shouldReport('ok', { level: 'ok', at: t0 }, t0 + 1000), 'quiet')
})
