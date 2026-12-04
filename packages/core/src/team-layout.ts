import type { Frame } from '../../contract/src/index.ts'
import type { ChangeRecord, DomainRecord, NodeRecord } from './model.ts'
import type { StorePort } from './store.ts'

const FRAME_LEFT = 96
const WORKER_FRAME_TOP = 120
const COLUMN_WIDTH = 280
const ROW_HEIGHT = 180
const CARD_LEFT = 24
const CIRCLE_GAP = 12
const CIRCLE_INSETS = { canvas: 3 * CIRCLE_GAP, llm: 2 * CIRCLE_GAP, toolbox: CIRCLE_GAP } as const

function withCaptainRow(frame: Frame): Frame {
  return { ...frame, y: frame.y - ROW_HEIGHT, h: frame.h + ROW_HEIGHT }
}

function captainPosition(frame: Frame) {
  // 名牌骑着框线，卡片被选中时还会在上方出现工具条，两者之间要留位置。
  return { x: frame.x + CARD_LEFT, y: frame.y + 56 }
}

function expandFrame(frame: Frame, inset: number): Frame {
  return { x: frame.x - inset, y: frame.y - inset, w: frame.w + 2 * inset, h: frame.h + 2 * inset }
}

export function inheritedTeamFrame(frame: Frame, circle: keyof typeof CIRCLE_INSETS): Frame {
  return expandFrame(frame, CIRCLE_INSETS[circle])
}

export function initialTeamLayout(memberCount: number) {
  const columns = Math.max(1, Math.ceil(Math.sqrt(memberCount)))
  const rows = Math.max(1, Math.ceil(memberCount / columns))
  const frame = withCaptainRow({ x: FRAME_LEFT, y: WORKER_FRAME_TOP, w: Math.max(560, columns * COLUMN_WIDTH - 40), h: rows * ROW_HEIGHT + 90 })
  return {
    frame,
    captain: captainPosition(frame),
    worker: (index: number) => ({
      x: frame.x + CARD_LEFT + (index % columns) * COLUMN_WIDTH,
      y: WORKER_FRAME_TOP + 30 + Math.floor(index / columns) * ROW_HEIGHT,
    }),
  }
}

function captainWasMoved(captain: NodeRecord, changes: StorePort['changes']): boolean {
  const moves: ChangeRecord[] = []
  for (const [, change] of changes.entries()) {
    if (change.sheetId === captain.sheetId && change.kind === 'layout.node-moved' && change.applied !== false &&
      change.after.some((w) => w.table === 'nodes' && w.key === captain.id)) moves.push(change)
  }
  // 坐标恰好等于旧默认点时，也要分清是自动摆位，还是用户明确选了这里。
  const before = new Map<string, boolean>()
  const after = new Map<string, boolean>()
  let moved = false
  for (const change of moves.sort((a, b) => a.seq - b.seq)) {
    if (change.undoOf === undefined) {
      // 内核合并连续挪动，撤销时退回第一笔之前的位置。
      const wasMoved = before.get(change.id) ?? moved
      before.set(change.id, wasMoved)
      if (change.supersededBy !== undefined) before.set(change.supersededBy, wasMoved)
      moved = true
    } else {
      // 撤销读原改动的 before，重做读上一次被撤那笔的 after，和内核写回记录的规则相同。
      const previous = changes.get(change.undoOf)
      moved = (previous?.undoOf === undefined ? before.get(change.undoOf) : after.get(previous.undoOf)) ?? true
    }
    after.set(change.id, moved)
  }
  return moved
}

/** 旧档读图时给原来的默认框补一行。队长仍在导入时的原位才替它排位。 */
export function legacyTeamLayout(
  captain: NodeRecord | undefined, frame: DomainRecord | undefined, domains: DomainRecord[], changes: StorePort['changes'],
) {
  if (!captain || captain.id !== `${captain.sheetId}-lead` || !frame || frame.id !== `${captain.sheetId}-captain` ||
    frame.origin.kind !== 'derived' || frame.origin.from !== 'mother/lead' || frame.shape !== 'frame' || !('w' in frame.layout)) return
  const { layout } = frame
  if (layout.x !== FRAME_LEFT || layout.y !== WORKER_FRAME_TOP) return

  const old = captain.layout
  const untouched = old.x === layout.x + layout.w / 2 - 80 && old.y === 36 &&
    old.w === undefined && old.h === undefined && !captainWasMoved(captain, changes)
  const fitted = withCaptainRow(layout)
  const frames = new Map([[frame.id, fitted]])
  for (const [key, inset] of Object.entries(CIRCLE_INSETS)) {
    const circle = domains.find((d) => d.id === `${captain.sheetId}-${key}` && d.origin.kind === 'inherited' && d.origin.from === `mother/${key}`)
    if (!circle || circle.shape !== 'frame' || !('w' in circle.layout)) continue
    const expected = expandFrame(layout, inset - CIRCLE_GAP)
    const actual = circle.layout
    if (actual.x === expected.x && actual.y === expected.y && actual.w === expected.w && actual.h === expected.h) {
      frames.set(circle.id, expandFrame(fitted, inset))
    }
  }
  return { captainId: captain.id, captain: untouched ? captainPosition(fitted) : undefined, frames }
}
