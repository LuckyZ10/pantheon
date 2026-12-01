/**
 * 摆位：批注纸条、断线标签这些“钉在图上的小东西”，要待在自己主人的旁边，又不能盖住别人
 * （队员卡片、圈的名牌——Athena 走查 W54：“批注要留在它对应的队员旁，其他队员和圈名也要看得见”）。
 *
 * 这里只做纯计算：给一块参照物、小东西的大小、不许碰的方块，回来一块空位；
 * 找不到就老实回 null，由调用方收成“带状态的入口”（点开看完整纸条），不硬挤。
 *
 * 全是图纸坐标（React Flow 的 flow 坐标），不是屏幕坐标；缩放平移由画布统一管。
 */
import type { AnnotationView, DomainView, NodeView, SheetView } from '../pantheon/types.ts'
import { CARD_H, CARD_W } from './project.ts'

export type Rect = { x: number; y: number; w: number; h: number }

/** 估一段字多宽（图纸坐标 = 缩放前的像素）：汉字按 12.5，其余按 7。只用来给小东西找位置，宁宽勿窄 */
export function textWidth(s: string): number {
  let w = 0
  for (const ch of s) w += ch.charCodeAt(0) > 0x2e7f ? 12.5 : 7
  return w
}

/** 四周各让出 m */
export const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m })

/** 两块有没有重叠 */
export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

/** a 整块落在 b 里面 */
export const within = (a: Rect, b: Rect): boolean =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h

/** 和障碍物重叠的面积：找不到完全干净的位置时，挑压得最少的 */
export function overlapArea(r: Rect, obstacles: Rect[]): number {
  let s = 0
  for (const o of obstacles) {
    const w = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x)
    const h = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y)
    if (w > 0 && h > 0) s += w * h
  }
  return s
}

/**
 * 在参照物旁边找空位。四个方向（右、左、下、上）各试五个位置：贴着；沿这条边挪出去一格、再挪回来一点；
 * 往反方向也一样。按离参照物中心从近到远排，第一个不压任何障碍物的就是它。
 * 挪一格 = 自己的宽（或高）+ 8：同一个人贴了好几张纸条时，后面的排在前面那张旁边，不叠。
 * “再挪回来一点”（少挪 16）：纸条长了一行、原位差几像素压到别人时，还有机会留在主人身边，不至于被收成小入口。
 */
export function placeBeside(anchor: Rect, size: { w: number; h: number }, obstacles: Rect[], gap = 12): Rect | null {
  const cands: Rect[] = []
  const slideY = size.h + 8, slideX = size.w + 8
  const signs = (d: number) => (d ? [1, -1] : [0])
  for (const dy of [0, slideY, slideY - 16]) for (const s of signs(dy)) {
    cands.push({ x: anchor.x + anchor.w + gap, y: anchor.y + s * dy, w: size.w, h: size.h })
    cands.push({ x: anchor.x - gap - size.w, y: anchor.y + s * dy, w: size.w, h: size.h })
  }
  for (const dx of [0, slideX, slideX - 16]) for (const s of signs(dx)) {
    cands.push({ x: anchor.x + s * dx, y: anchor.y + anchor.h + gap, w: size.w, h: size.h })
    cands.push({ x: anchor.x + s * dx, y: anchor.y - gap - size.h, w: size.w, h: size.h })
  }
  const cx = anchor.x + anchor.w / 2, cy = anchor.y + anchor.h / 2
  const dist = (r: Rect) => Math.hypot(r.x + r.w / 2 - cx, r.y + r.h / 2 - cy)
  cands.sort((a, b) => dist(a) - dist(b))
  for (const c of cands) if (!obstacles.some((o) => overlaps(c, o))) return c
  return null
}

export const cardRect = (n: NodeView): Rect =>
  ({ x: n.layout.x, y: n.layout.y, w: n.layout.w ?? CARD_W, h: n.layout.h ?? CARD_H })

/**
 * 圈的名牌在图纸上的位置。名牌的实际宽度要等它画出来才知道，这里按字数估一个略宽的：
 * 宁可把旁边多让出一点，也别让纸条压到名牌上。
 */
export function tagRect(d: DomainView, r: Rect, ownerName?: string): Rect {
  if (d.origin === 'inherited') return { x: r.x + 16, y: r.y + 2, w: 100 + d.name.length * 12.5 + 46, h: 24 }
  if (ownerName) {
    const w = 16 + 12 * 2 + 12 + ownerName.length * 7.5 + 6 + 70 + 22
    return { x: r.x + r.w - 16 - w, y: r.y - 13, w, h: 26 }
  }
  return { x: r.x + 16, y: r.y - 13, w: 16 + d.name.length * 12.5 + 46 + 22, h: 26 }
}

/** 图纸上“不能被盖住”的东西：每位队员的卡片 + 每个圈的名牌 */
export function peopleObstacles(view: SheetView, frames: { d: DomainView; r: Rect }[], extra: Rect[] = []): Rect[] {
  const ownerName = (d: DomainView) => (d.ownerId ? view.nodes.find((n) => n.id === d.ownerId)?.name : undefined)
  return [
    ...view.nodes.filter((n) => !n.departed).map((n) => inflate(cardRect(n), 6)),
    ...frames.map(({ d, r }) => inflate(tagRect(d, r, ownerName(d)), 4)),
    ...extra,
  ]
}

/** 把几块并成一大块（图纸的整个范围）；一块都没有回 null */
export function unionRects(rs: Rect[]): Rect | null {
  let b: Rect | null = null
  for (const r of rs) {
    if (!b) { b = { ...r }; continue }
    const x2 = Math.max(b.x + b.w, r.x + r.w), y2 = Math.max(b.y + b.h, r.y + r.h)
    b.x = Math.min(b.x, r.x); b.y = Math.min(b.y, r.y)
    b.w = x2 - b.x; b.h = y2 - b.y
  }
  return b
}

/**
 * 让一块范围整个落进 w × h 的视野里：回来缩放多少、往哪挪。
 * zoom 夹在 [minZoom, maxZoom]；范围太大放不下时只保证中心在眼前（不无限缩小，字还要能看）。
 */
export function fitTransform(b: Rect, w: number, h: number, pad: number, minZoom: number, maxZoom: number): { x: number; y: number; zoom: number } {
  const bw = Math.max(1, b.w + pad * 2), bh = Math.max(1, b.h + pad * 2)
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(w / bw, h / bh)))
  return { x: (w - b.w * zoom) / 2 - b.x * zoom, y: (h - b.h * zoom) / 2 - b.y * zoom, zoom }
}

/** 批注纸条多宽（和样式里 .pt-note 的宽度一致，含边框） */
export const NOTE_W = 216

/** 一根线的中点（图纸坐标）：两头卡片的中点。钉在连线上的批注、写批注的小窗，都挂在这附近 */
export function edgeMid(view: SheetView, edgeId: string): { x: number; y: number } | null {
  const e = view.edges.find((x) => x.id === edgeId)
  const s = e && view.nodes.find((n) => n.id === e.from), t = e && view.nodes.find((n) => n.id === e.to)
  if (!s || !t) return null
  const cx = (n: NodeView) => n.layout.x + (n.layout.w ?? CARD_W) / 2
  return { x: (cx(s) + cx(t)) / 2, y: (s.layout.y + (s.layout.h ?? CARD_H) + t.layout.y) / 2 }
}

/** 一条批注钉在哪块参照物旁：队员的卡片，或者连线的中点 */
export function anchorRect(view: SheetView, a: AnnotationView): Rect | null {
  const node = a.anchor.kind === 'captain'
    ? view.nodes.find((n) => n.kind === 'captain')
    : a.anchor.kind === 'node' ? view.nodes.find((n) => n.id === a.anchor.id) : null
  if (node) return node.departed ? null : cardRect(node)
  const m = a.anchor.kind === 'edge' && a.anchor.id ? edgeMid(view, a.anchor.id) : null
  return m ? { x: m.x - 16, y: m.y - 4, w: 32, h: 8 } : null
}

export type NoteLayout = {
  /** 摆下了的：纸条 + 它在图纸上的位置 */
  placed: { a: AnnotationView; rect: Rect }[]
  /** 四边都放不下的：只留一个带状态的小入口（调用方画），点开看完整纸条 */
  collapsed: { a: AnnotationView; anchor: Rect }[]
}

/**
 * 批注纸条都摆哪。一张一张摆（“在改”的先摆，最该看得见），每张在主人旁边找不压卡片、不压名牌的空位；
 * 摆下之后就成为后面几张的障碍，不会叠。十二个位置都放不下的，收进 collapsed
 * （Athena 走查 W54：“空间不够时保留带状态的批注入口，点开看完整纸条”）。
 * heights：每张纸条实际多高——要画出来才知道，还没量到的先按 120 估，量到了重摆。
 */
export function layoutNotes(view: SheetView, frames: { d: DomainView; r: Rect }[], heights: Record<string, number>): NoteLayout {
  const rank: Record<string, number> = { fixing: 3, pending: 2, done: 1 }
  const notes = view.annotations
    .filter((a) => a.status !== 'cancelled' && (a.anchor.kind === 'node' || a.anchor.kind === 'captain' || a.anchor.kind === 'edge'))
    .sort((x, y) => (rank[y.status] ?? 0) - (rank[x.status] ?? 0))
  const obstacles = peopleObstacles(view, frames)
  const placed: NoteLayout['placed'] = [], collapsed: NoteLayout['collapsed'] = []
  for (const a of notes) {
    const anchor = anchorRect(view, a)
    if (!anchor) continue
    const rect = placeBeside(anchor, { w: NOTE_W, h: heights[a.id] ?? 120 }, obstacles)
    if (rect) {
      placed.push({ a, rect })
      obstacles.push(inflate(rect, 4))
    } else collapsed.push({ a, anchor })
  }
  return { placed, collapsed }
}
