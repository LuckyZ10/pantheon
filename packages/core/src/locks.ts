/**
 * 任务与锁的纯逻辑（hypergraph-model §2.10、negotiation-runtime §2.5）。
 *
 * 这里不碰储物柜、不碰宿主、不写改动流——只回答两个问题：
 *   - 一件活要占哪些锁？
 *   - 此刻这些锁拿得齐吗？拿不齐，第一把拿不到的是哪把、谁占着、排第几？
 *
 * 两条铁律都在这儿守：
 *   1. **一次全拿，拿不齐整件等**（§2.5“按固定顺序拿，不插队”）。绝不拿着一半等另一半——那会死锁。
 *   2. **一把锁一条队，先来先排**。队是按 since 排的，晚来的不许插到早来的前面。
 */
import type { AnchorRecord, Lease, LeaseKind, TaskRecord } from './model.ts'

/** 锁的身份：种类 + 对象。同一时刻只有一件活持有。 */
export type LeaseKey = `${LeaseKind}:${string}`

export const leaseKey = (lease: { kind: LeaseKind; target: string }): LeaseKey => `${lease.kind}:${lease.target}`

/** 一件活要占的锁，按固定顺序排好（先拿最稀缺的）。 */
export interface Wanted {
  kind: LeaseKind
  target: string
  /** 给人看的：这把锁占的是什么。 */
  label: string
}

/**
 * 这件活要占哪些锁（§2.10 第 2 条）。
 *
 * 顺序固定：capacity → workspace → fact（按 target 字典序）→ teammate。
 * 所有活都按同一顺序拿，就不会出现 A 拿着 workspace 等 fact、B 拿着 fact 等 workspace 的死锁。
 *
 * @param wantsCapacity 这位队员是不是冷的（要唤醒才占名额）。名额读不到时传 false——不排，不拿假数字冒充上限。
 */
export function wantedLeases(task: Pick<TaskRecord, 'assignee' | 'writeScope'>, options: { teammateTarget: string; teammateLabel: string; factLabel: (anchor: AnchorRecord) => string; wantsCapacity: boolean }): Wanted[] {
  const out: Wanted[] = []
  if (options.wantsCapacity) out.push({ kind: 'capacity', target: 'capacity', label: '一个在场席位' })
  if (task.writeScope.workspace === 'shared') out.push({ kind: 'workspace', target: 'shared', label: '共用的那棵树' })
  // 同一件活声明了重复的 fact 只算一把；按 target 排序，保证顺序稳定。
  const facts = [...new Map(task.writeScope.facts.map((a) => [JSON.stringify(a), a] as const)).values()]
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  for (const anchor of facts) {
    const target = JSON.stringify(anchor)
    out.push({ kind: 'fact', target, label: options.factLabel(anchor) })
  }
  out.push({ kind: 'teammate', target: options.teammateTarget, label: options.teammateLabel })
  return out
}

/** 此刻被占着的锁 → 占着它的活。 */
export type HeldIndex = Map<LeaseKey, TaskRecord>

/** 从一张图纸的活里，算出此刻哪些锁被谁占着。 */
export function heldIndex(tasks: readonly TaskRecord[]): HeldIndex {
  const held: HeldIndex = new Map()
  for (const task of tasks) {
    for (const lease of task.leases) {
      const key = leaseKey(lease)
      // 同一把锁两件活都说自己占着，是数据出错。先到的那件留着，**并且要让调用方知道**——
      // 所以这里不合并、不覆盖；调用方（内核）另有一遍校验会把它记进日志。
      if (!held.has(key)) held.set(key, task)
    }
  }
  return held
}

/** 拿不齐时的回答：第一把拿不到的锁、谁占着、排第几。 */
export interface Blocked {
  kind: LeaseKind
  target: string
  holderName: string
  position: number
}

/**
 * 这件活的锁此刻拿得齐吗？
 * 拿得齐 → undefined；拿不齐 → 第一把拿不到的锁，和它在这把锁的队里排第几。
 *
 * 排位 = 这把锁的队里，比它早来（since 更早；同时刻按任务编号，稳定）的 waiting-lock 活的件数 + 1。
 * 只数**等同一把锁**的活；等别的锁的不算在这条队里。
 */
export function firstBlocked(wanted: readonly Wanted[], held: HeldIndex, waiting: readonly TaskRecord[], me: Pick<TaskRecord, 'id' | 'since'>, nameOf: (taskId: string) => string): Blocked | undefined {
  for (const lock of wanted) {
    const key = leaseKey(lock)
    const holder = held.get(key)
    if (holder === undefined) continue
    // 队：所有在等这把锁的活，按先来后到。
    const queue = waiting
      .filter((t) => t.delivery === 'waiting-lock' && t.waitingFor !== undefined && leaseKey({ kind: t.waitingFor.kind, target: t.waitingFor.target }) === key)
      .sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id))
    const ahead = queue.filter((t) => t.since.localeCompare(me.since) < 0 || (t.since === me.since && t.id.localeCompare(me.id) < 0))
    return { kind: lock.kind, target: lock.target, holderName: nameOf(holder.assignee), position: ahead.length + 1 }
  }
  return undefined
}

/** 把想要的锁变成此刻占着的锁（§2.10 Lease）。 */
export const grant = (wanted: readonly Wanted[], taskId: string, since: string): Lease[] =>
  wanted.map((w) => ({ kind: w.kind, target: w.target, taskId, since }))
