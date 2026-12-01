/**
 * 改动的三类和谁能撤销（persistence-versioning.md §2.2、§4.1）。
 */
import type { ChangeKind } from './model.ts'

/** 大改：图纸版本 +1。 */
export const MAJOR: ReadonlySet<ChangeKind> = new Set<ChangeKind>([
  'node.born', 'node.departed', 'node.restored', 'node.requirements-changed', 'captain.sealed',
  'edge.connected', 'edge.disconnected', 'edge.reconnected', 'edge.cut', 'edge.removed', 'edge.retargeted', 'edge.contract-changed',
  'domain.created', 'domain.member-joined', 'domain.member-left', 'domain.settings-changed', 'domain.inherited-refreshed',
  'annotation.created', 'annotation.status', 'annotation.resolved', 'annotation.cancelled',
  'negotiation.opened', 'negotiation.round', 'negotiation.agreed', 'negotiation.escalated', 'negotiation.decided', 'negotiation.budget-granted', 'negotiation.cancelled',
  'cognition.updated', 'node.timeout',
  'pit.filled', 'pit.proposed', 'pit.returned', 'lesson.adopted', 'lesson.applied',
  'run.started', 'run.paused', 'run.resumed', 'run.finished',
  'sheet.created', 'sheet.imported',
])

/** 小改：留痕，不动版本。 */
export const SMALL: ReadonlySet<ChangeKind> = new Set<ChangeKind>([
  'layout.node-moved', 'node.renamed', 'domain.renamed', 'domain.shape-changed', 'sheet.renamed', 'sheet.reordered', 'sheet.opened',
])

/** 流：只给过程记录看，不可撤销。 */
export const FLOW: ReadonlySet<ChangeKind> = new Set<ChangeKind>([
  'flow.handed-over', 'flow.hoarded', 'flow.delivered', 'flow.tokens', 'flow.user-said', 'flow.node-said', 'flow.problem',
  // 任务与锁（contracts §3.9）：拿锁、放锁、换人都是流。“叫停”不能靠“撤销”变成“没叫停过”，只能重派。
  'task.assigned', 'task.delivered', 'task.started', 'task.done', 'task.reassigned', 'task.shelved', 'task.resumed',
  // 母体督察队长（§3.9）：报的是数字，不是改动；只进过程记录。
  'captain.load',
])

/**
 * 能撤销的（白名单）。说出去的话、开始过的试运行、母体收下的经验，只能“再做一次”，抹不掉。
 * `annotation.created` 比设计多了一条：还在“待看”且没人回话时能撤（见 kernel 的判断）。
 */
export const UNDOABLE: ReadonlySet<ChangeKind> = new Set<ChangeKind>([
  'node.born', 'node.departed', 'node.restored', 'node.requirements-changed',
  'edge.connected', 'edge.disconnected', 'edge.reconnected', 'edge.cut', 'edge.removed', 'edge.retargeted', 'edge.contract-changed',
  'domain.created', 'domain.member-joined', 'domain.member-left', 'domain.settings-changed',
  'annotation.created', 'annotation.cancelled', 'cognition.updated',
  'negotiation.agreed', 'negotiation.decided',
  'layout.node-moved', 'node.renamed', 'domain.renamed', 'domain.shape-changed', 'sheet.renamed',
])

export const isMajor = (kind: ChangeKind): boolean => MAJOR.has(kind)
export const isUndoableKind = (kind: ChangeKind): boolean => UNDOABLE.has(kind)

/** 过程记录里一条改动算哪一类（contracts.md LogEntry.kind）。 */
export function logKindOf(kind: ChangeKind): 'busy' | 'ok' | 'talk' | 'need' {
  // 任务与锁：一条规则盖住全部 task.*，不逐个点名——漏一种就会悄悄落进“ok”。
  // task.done 归 ok：它有做完/叫停/没做成三种，这里只拿得到 kind 分不清；
  // “没做成要你看”由别处出声（内核 log.error + 队员角标），不在这假装分得清。
  if (kind.startsWith('task.')) return kind === 'task.done' ? 'ok' : 'busy'
  // 队长负荷的报警：要人看见。报和“缓解了”分不清，都归“要你看”——督察本来就是要人知道。
  if (kind === 'captain.load') return 'need'
  if (kind === 'negotiation.opened' || kind === 'negotiation.round' || kind === 'flow.user-said' || kind === 'flow.node-said') return 'talk'
  if (kind === 'negotiation.escalated' || kind === 'node.timeout' || kind === 'flow.problem') return 'need'
  if (kind === 'annotation.created' || kind === 'annotation.status' || kind === 'run.started' || kind === 'flow.handed-over' || kind === 'flow.delivered' || kind === 'flow.hoarded' || kind === 'edge.disconnected' || kind === 'node.born') return 'busy'
  return 'ok'
}
