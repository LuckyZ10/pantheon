/**
 * 投影：SheetView → React Flow 的节点和边。只读，不改图（第一版“壳”不碰内核）。
 *
 * ADR-003：真相在超图，图纸是投影。所以这里每一行都是从后台给的东西算出“画在哪、长什么样”，
 * 不存任何自己的状态；后台推一份新 SheetView 来，整份重算。
 *
 * 圈怎么画（Athena 设计语言）：继承圈在最底层、实线带锁、套在一起；队长的框实线；
 * 自己的圈虚线淡彩。它们都是绝对定位的矩形，不是 React Flow 的父子组——
 * 因为一位队员同时在好几个圈里，父子组是单亲的，表达不了（契约 1：圈的事实是 members）。
 */
import type { Edge, Node } from '@xyflow/react'
import type { DomainView, NodeView, SheetView } from '../pantheon/types.ts'

export type CardData = {
  view: NodeView
  selected: boolean
  /** 这位队员在每个圈里的颜色（按 domains 顺序）：圈的事实是成员关系，颜色从圈的 accent 投影来 */
  dots: { id: string; name: string; gives: string; inFrame: boolean; accent: number }[]
  annotations: number
}
export type CardNode = Node<CardData, 'card'>
/**
 * 走了的队员：卡片没了，但连到它的线要留在原地断着（原型 g3：“线断在原地，标着 X 不在了”）。
 * 线要有地方挂，所以给他留一个看不见的占位——只为了让线画得到，不显示、点不到。
 */
export type GhostNode = Node<Record<string, never>, 'ghost'>

/**
 * 色相槽位 → 一个 CSS 变量名 --pt-hue-N（N = 0..4）。
 * 样式表（styles.ts）为每个 N 定义了浅色 / 深色两档，跟着宿主的 body[data-ds-dark-theme] 切，
 * 这里不用知道现在是什么主题。
 */
export const accentVar = (a: number): string => `--pt-hue-${((a % 5) + 5) % 5}`

export const CARD_W = 212
export const CARD_H = 94

export function projectNodes(view: SheetView, selectedId: string | null): (CardNode | GhostNode)[] {
  const accentOf = new Map(view.inherited.concat(view.own, view.captain).map((d) => [d.id, d.accent] as const))
  const cards: CardNode[] = view.nodes
    .filter((n) => !n.departed)
    .map((n) => ({
      id: n.id,
      type: 'card' as const,
      position: { x: n.layout.x, y: n.layout.y },
      data: {
        view: n,
        selected: n.id === selectedId,
        dots: n.domains.map((d) => ({ ...d, accent: accentOf.get(d.id) ?? 0 })),
        annotations: view.annotations.filter((a) => a.anchor.kind === 'node' && a.anchor.id === n.id && a.status !== 'cancelled').length,
      },
      draggable: false,
      selectable: true,
      width: n.layout.w ?? CARD_W,
      height: n.layout.h ?? CARD_H,
    }))
  const ghosts: GhostNode[] = view.nodes
    .filter((n) => n.departed)
    .map((n) => ({
      id: n.id,
      type: 'ghost' as const,
      position: { x: n.layout.x, y: n.layout.y },
      data: {},
      draggable: false,
      selectable: false,
      focusable: false,
      width: n.layout.w ?? CARD_W,
      height: n.layout.h ?? CARD_H,
      style: { width: n.layout.w ?? CARD_W, height: n.layout.h ?? CARD_H, opacity: 0, pointerEvents: 'none' },
    }))
  return [...cards, ...ghosts]
}

export function projectEdges(view: SheetView): Edge[] {
  return view.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    // 自己画的边（ui/edges.tsx）：断开的留缺口、商量时琥珀、流动的小圆点
    type: 'float',
    data: { view: e },
    selectable: true,
    focusable: true,
    interactionWidth: 18,
  }))
}

/** 圈的矩形。只画 frame；loop 第一版不画（环绕圈自研画法，等契约的样例） */
export function projectDomains(view: SheetView): { d: DomainView; r: { x: number; y: number; w: number; h: number } }[] {
  const out: { d: DomainView; r: { x: number; y: number; w: number; h: number } }[] = []
  for (const d of [...view.inherited, view.captain, ...view.own]) {
    if (d.shape !== 'frame') continue
    const l = d.layout as { x: number; y: number; w: number; h: number }
    out.push({ d, r: { x: l.x, y: l.y, w: l.w, h: l.h } })
  }
  return out
}

export const isFrame = (l: unknown): l is { x: number; y: number; w: number; h: number } =>
  !!l && typeof (l as { x?: unknown }).x === 'number' && typeof (l as { w?: unknown }).w === 'number'
