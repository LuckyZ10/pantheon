/**
 * 锁的纯逻辑测试：不碰储物柜、不碰宿主。只问“拿得齐吗、拿不齐排第几”。
 * 这里守的是 W87 最容易出错的地方：一次全拿（不死锁）、一把锁一条队（不插队）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstBlocked, grant, heldIndex, leaseKey, wantedLeases, type Wanted } from '../src/locks.ts'
import type { AnchorRecord, TaskRecord } from '../src/model.ts'

const scope = (facts: AnchorRecord[] = [], workspace: 'own' | 'shared' = 'own') => ({ facts, workspace })
const factLabel = (a: AnchorRecord): string => `fact:${a.kind}:${a.id ?? ''}`

function task(partial: Partial<TaskRecord> & Pick<TaskRecord, 'id' | 'assignee'>): TaskRecord {
  const since = partial.since ?? '2026-12-01T00:00:00.000Z'
  return {
    sheetId: 'demo', by: 'lead', title: partial.id, brief: { what: '', forWhom: '', caresMost: '' }, writeScope: scope(), delivery: 'delivered', leases: [], since, updatedAt: since,
    ...partial,
  }
}

const wantedOf = (t: Pick<TaskRecord, 'assignee' | 'writeScope'>, session: string, wantsCapacity = false): Wanted[] =>
  wantedLeases(t, { teammateTarget: session, teammateLabel: '队员', factLabel, wantsCapacity })

test('要占的锁：固定顺序 capacity → workspace → fact（字典序）→ teammate；重复的 fact 只算一把', () => {
  const t = task({ id: 't', assignee: 'a', writeScope: scope([{ kind: 'edge', id: 'e2' }, { kind: 'edge', id: 'e1' }, { kind: 'edge', id: 'e2' }], 'shared') })
  const wanted = wantedOf(t, 'sess-a', true)
  assert.deepEqual(wanted.map((w) => w.kind), ['capacity', 'workspace', 'fact', 'fact', 'teammate'])
  // fact 按 target 字典序，顺序稳定，不管声明时什么次序。
  assert.deepEqual(wanted.filter((w) => w.kind === 'fact').map((w) => w.target), [JSON.stringify({ kind: 'edge', id: 'e1' }), JSON.stringify({ kind: 'edge', id: 'e2' })])
})

test('只要自己的文件夹、不声明 fact：只占 teammate 一把——各写各的，互不排队', () => {
  const wanted = wantedOf(task({ id: 't', assignee: 'a', writeScope: scope() }), 'sess-a')
  assert.deepEqual(wanted.map((w) => w.kind), ['teammate'])
})

test('名额读不到就不排 capacity：不拿假数字冒充上限', () => {
  const wants = wantedOf(task({ id: 't', assignee: 'a', writeScope: scope() }), 'sess-a', false)
  const notWants = wantedOf(task({ id: 't', assignee: 'a', writeScope: scope() }), 'sess-a', true)
  assert.equal(wants.some((w) => w.kind === 'capacity'), false)
  assert.equal(notWants.some((w) => w.kind === 'capacity'), true)
})

test('一次全拿：所有锁都空着才算拿齐，返回 undefined', () => {
  const held = heldIndex([])
  const me = task({ id: 't', assignee: 'a', writeScope: scope([{ kind: 'edge', id: 'e1' }]) })
  assert.equal(firstBlocked(wantedOf(me, 'sess-a'), held, [], me, () => '?'), undefined)
})

test('拿不齐：第一把拿不到的锁是谁占着、排第几；同一把锁的队按先来后到', () => {
  const e1 = JSON.stringify({ kind: 'edge', id: 'e1' })
  // 乙占着 e1。
  const holder = task({ id: 'held', assignee: 'yi', delivery: 'delivered', leases: grant([{ kind: 'fact', target: e1, label: '' }], 'held', '2026-12-01T00:00:00.000Z') })
  const held = heldIndex([holder])
  // 队里已经有一件在等 e1（甲，比“我”早）。
  const earlier = task({ id: 'w1', assignee: 'jia', delivery: 'waiting-lock', since: '2026-12-01T00:00:10.000Z', waitingFor: { kind: 'fact', target: e1, holderName: '乙', position: 1, since: '2026-12-01T00:00:10.000Z' } })
  const me = task({ id: 'w2', assignee: 'bing', since: '2026-12-01T00:00:20.000Z', writeScope: scope([{ kind: 'edge', id: 'e1' }]) })

  const blocked = firstBlocked(wantedOf(me, 'sess-b'), held, [earlier], me, (id) => ({ yi: '乙' } as Record<string, string>)[id] ?? '?')
  assert.deepEqual(blocked, { kind: 'fact', target: e1, holderName: '乙', position: 2 })
})

test('一把锁一条队：等别的锁的活不算在这条队里', () => {
  const e1 = JSON.stringify({ kind: 'edge', id: 'e1' })
  const e2 = JSON.stringify({ kind: 'edge', id: 'e2' })
  const holder = task({ id: 'held', assignee: 'yi', delivery: 'delivered', leases: grant([{ kind: 'fact', target: e1, label: '' }], 'held', '2026-12-01T00:00:00.000Z') })
  // 这件在等 e2，和 e1 的队无关。
  const otherQueue = task({ id: 'w-other', assignee: 'jia', delivery: 'waiting-lock', since: '2026-12-01T00:00:05.000Z', waitingFor: { kind: 'fact', target: e2, holderName: '丙', position: 1, since: '2026-12-01T00:00:05.000Z' } })
  const me = task({ id: 'w2', assignee: 'bing', since: '2026-12-01T00:00:20.000Z', writeScope: scope([{ kind: 'edge', id: 'e1' }]) })
  const blocked = firstBlocked(wantedOf(me, 'sess-b'), heldIndex([holder]), [otherQueue], me, () => '乙')
  // e1 的队里只有我 → 排第 1，不受等 e2 的那件影响。
  assert.equal(blocked?.position, 1)
})

test('先来后到不插队：报的是第一把拿不到的锁，按固定顺序找', () => {
  // 我要 shared + e1；两把都被占。固定顺序里 workspace 在 fact 前面 → 报的应是 workspace。
  const holderA = task({ id: 'ha', assignee: 'yi', delivery: 'delivered', leases: grant([{ kind: 'workspace', target: 'shared', label: '' }], 'ha', '2026-12-01T00:00:00.000Z') })
  const holderB = task({ id: 'hb', assignee: 'bing', delivery: 'delivered', leases: grant([{ kind: 'fact', target: JSON.stringify({ kind: 'edge', id: 'e1' }), label: '' }], 'hb', '2026-12-01T00:00:00.000Z') })
  const me = task({ id: 'w', assignee: 'jia', writeScope: scope([{ kind: 'edge', id: 'e1' }], 'shared') })
  const blocked = firstBlocked(wantedOf(me, 'sess-j'), heldIndex([holderA, holderB]), [], me, (id) => ({ yi: '乙', bing: '丙' } as Record<string, string>)[id] ?? '?')
  assert.equal(blocked?.kind, 'workspace')
  assert.equal(blocked?.holderName, '乙')
})

test('同一把锁两件活都说自己占着：第一件留着，不悄悄合并', () => {
  const e1 = JSON.stringify({ kind: 'edge', id: 'e1' })
  const a = task({ id: 'a', assignee: 'yi', delivery: 'delivered', leases: grant([{ kind: 'fact', target: e1, label: '' }], 'a', '2026-12-01T00:00:00.000Z') })
  const b = task({ id: 'b', assignee: 'bing', delivery: 'delivered', leases: grant([{ kind: 'fact', target: e1, label: '' }], 'b', '2026-12-01T00:00:01.000Z') })
  const held = heldIndex([a, b])
  assert.equal(held.get(leaseKey({ kind: 'fact', target: e1 }))?.id, 'a')
  assert.equal(held.size, 1)
})

test('同一时刻到达的两件：按任务编号定先后，顺序稳定', () => {
  const e1 = JSON.stringify({ kind: 'edge', id: 'e1' })
  const holder = task({ id: 'held', assignee: 'yi', delivery: 'delivered', leases: grant([{ kind: 'fact', target: e1, label: '' }], 'held', '2026-12-01T00:00:00.000Z') })
  const sameTime = '2026-12-01T00:00:30.000Z'
  const earlier = task({ id: 'w-a', assignee: 'jia', delivery: 'waiting-lock', since: sameTime, waitingFor: { kind: 'fact', target: e1, holderName: '乙', position: 1, since: sameTime } })
  const me = task({ id: 'w-b', assignee: 'bing', since: sameTime, writeScope: scope([{ kind: 'edge', id: 'e1' }]) })
  assert.equal(firstBlocked(wantedOf(me, 'sess-b'), heldIndex([holder]), [earlier], me, () => '乙')?.position, 2)
})
