/**
 * 连线：自己画的边（React Flow 的自定义 edge）。
 *
 * 为什么不用它自带的边：我们要在线中间放“断开了 · 点这里接回”的小标签，
 * 还要“线还在、中间留缺口”的样子（场景 h），还要朝箭头方向流动的小圆点。
 * 自己画路径，这几个位置都由我们定。
 *
 * 小标签放哪（Athena 走查 W54：“先断开了”压住卡片和状态）：
 * 沿着线、从中间往两头试，找第一个不压卡片、不压圈名牌的位置；都压就挑压得最少的。
 * 缺口跟着标签走——标签所在的那一小段线不画，看着就是“线在，中间留缺口 + 小标签”。
 *
 * 样式类挂在我们自己的 <g> 上：BaseEdge 不收 className。
 */
import { useMemo } from 'react'
import { BaseEdge, EdgeLabelRenderer, type EdgeProps, getSmoothStepPath } from '@xyflow/react'
import type { EdgeView } from '../pantheon/types.ts'
import { getFlowStore } from './flowStore.ts'
import { projectDomains } from './project.ts'
import { overlapArea, peopleObstacles, textWidth, type Rect } from './place.ts'

export function FlowEdge(props: EdgeProps) {
  const e = (props.data as { view: EdgeView }).view
  const store = getFlowStore()
  const [path] = getSmoothStepPath({
    sourceX: props.sourceX, sourceY: props.sourceY, sourcePosition: props.sourcePosition,
    targetX: props.targetX, targetY: props.targetY, targetPosition: props.targetPosition,
    borderRadius: 16,
  })
  const cut = e.state === 'disconnected' || e.state === 'cut'
  const cls = cut ? 'cut' : e.flow === 'negotiating' ? 'talk' : e.flow === 'flowing' ? 'busy' : ''
  const arrowId = `pt-arrow-${e.id}`

  // 不许压的：每位队员的卡片、每个圈的名牌（照此刻的图纸算）
  const view = store?.current ?? null
  const obstacles = useMemo(() => (view ? peopleObstacles(view, projectDomains(view)) : []), [view])
  const chipText = e.state === 'cut' ? `${e.departedName ?? '它'} 不在了 · 换个人接` : '先断开了 · 点这里接回'
  const chipW = textWidth(chipText) + (e.state === 'cut' ? 0 : 18 + (e.hoarded ? textWidth(` · 攒着 ${e.hoarded} 件`) : 0)) + 23
  const spot = useMemo(() => freeSpot(path, chipW, 28, obstacles), [path, chipW, obstacles])
  const bubble = useMemo(() => freeSpot(path, textWidth('正在商量') + 44, 26, obstacles), [path, obstacles])
  // 缺口：标签左右各让出约 34 像素（图纸坐标），标签把它盖住
  const gap = Math.min(0.14, 34 / Math.max(1, pathLength(path)))
  const gapFrom = Math.max(0.04, spot.t - gap), gapTo = Math.min(0.96, spot.t + gap)

  return (
    <g className={`pt-edge ${cls}${props.selected ? ' sel' : ''}`}>
      <defs>
        <marker id={arrowId} viewBox="0 0 12 12" refX="9" refY="6" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M2,2 L10,6 L2,10 Z" className="arrow" />
        </marker>
      </defs>
      {/* 线本身。断开的：中间留缺口 = 两段 */}
      {cut ? (
        <>
          <BaseEdge id={`${props.id}-a`} path={halfPath(path, 0, gapFrom)} interactionWidth={18} />
          <BaseEdge id={`${props.id}-b`} path={halfPath(path, gapTo, 1)} interactionWidth={18} />
        </>
      ) : (
        <BaseEdge id={props.id} path={path} markerEnd={`url(#${arrowId})`} interactionWidth={18} className="ln" />
      )}
      {e.flow === 'flowing' && !cut && <FlowDots path={path} />}
      {e.flow === 'negotiating' && !cut && (
        <EdgeLabelRenderer>
          <div className="pt-nb talk" style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${bubble.x}px,${bubble.y}px)`, pointerEvents: 'none' }}>
            <span className="dots"><i /><i /><i /></span>正在商量
          </div>
        </EdgeLabelRenderer>
      )}
      {(cut || e.hoarded) && (
        <EdgeLabelRenderer>
          {cut ? (
            // 能接回来才是按钮；人已经走了的线只是说明——“换个人接”这一步还没接通，不做成能点的样子
            e.can.reconnect ? (
              <button
                type="button"
                className="pt-cutchip"
                style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${spot.x}px,${spot.y}px)`, zIndex: 10 }}
                onPointerDown={(ev) => ev.stopPropagation()}
                onClick={(ev) => { ev.stopPropagation(); if (store && e.can.reconnect) void store.send({ type: 'edge.reconnect', payload: { edgeId: e.id } }) }}
                title={e.label}
              >
                {chipBody(e)}
              </button>
            ) : (
              <span
                className="pt-cutchip dead"
                style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${spot.x}px,${spot.y}px)`, zIndex: 10 }}
                title={`${e.label}。${e.state === 'cut' ? '它已经离开了。给这根线换个人接，这一步还没做好' : '这根线现在接不回来'}`}
              >
                {chipBody(e)}
              </span>
            )
          ) : (
            <div className="pt-hoard" style={{ position: 'absolute', transform: `translate(-50%,0) translate(${spot.x}px,${spot.y + 10}px)`, pointerEvents: 'none' }}>
              攒着 {e.hoarded} 件活
            </div>
          )}
        </EdgeLabelRenderer>
      )}
    </g>
  )
}

/** 断线标签上的字和图标。人走了留下的线不带“接回”的图标——它不是入口 */
function chipBody(e: EdgeView) {
  return (
    <>
      {e.state !== 'cut' && <svg viewBox="0 0 16 16"><path d="M2 8h3M11 8h3" /><path d="M5 5l-3 3 3 3M11 5l3 3-3 3" /></svg>}
      {e.state === 'cut' ? `${e.departedName ?? '它'} 不在了 · 换个人接` : '先断开了 · 点这里接回'}{e.hoarded ? ` · 攒着 ${e.hoarded} 件` : ''}
    </>
  )
}

/** 从线的中间往两头试的位置（按线的长度算的比例） */
const SPOTS = [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.2, 0.8, 0.14, 0.86, 0.1, 0.9]

/** 沿着线找放小标签的位置：第一个不压任何障碍物的就是；都压就挑压得最少的 */
function freeSpot(path: string, w: number, h: number, obstacles: Rect[]): { x: number; y: number; t: number } {
  let best = { x: 0, y: 0, t: 0.5 }, bestArea = Infinity
  for (const t of SPOTS) {
    const p = pointAt(path, t)
    if (!p) continue
    const area = overlapArea({ x: p.x - w / 2, y: p.y - h / 2, w, h }, obstacles)
    if (area <= 0) return { x: p.x, y: p.y, t }
    if (area < bestArea) { bestArea = area; best = { x: p.x, y: p.y, t } }
  }
  return best
}

// 量路径用的一根临时 <path>：整个页面共用一根，别每次渲染都新建。每条路径的总长缓存着。
let probe: SVGPathElement | null = null
const lenCache = new Map<string, number>()
function measure(path: string): SVGPathElement | null {
  if (typeof document === 'undefined') return null
  if (!probe) probe = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  probe.setAttribute('d', path)
  return probe
}
function pathLength(path: string): number {
  const c = lenCache.get(path)
  if (c !== undefined) return c
  const p = measure(path)
  const len = p ? p.getTotalLength() : 0
  if (lenCache.size > 400) lenCache.clear()
  lenCache.set(path, len)
  return len
}

/** 路径上某一比例处（按长度算）的点 */
function pointAt(path: string, at: number): { x: number; y: number } | null {
  const p = measure(path)
  if (!p) return null
  const pt = p.getPointAtLength(p.getTotalLength() * at)
  return { x: pt.x, y: pt.y }
}

/**
 * 把一条路径按长度切成一段。断开的线中间留缺口 = 两段。
 * 采样几个点连成折线——缺口只有一小段，折线看不出来。
 */
function halfPath(path: string, from: number, to: number): string {
  const p = measure(path)
  if (!p) return path
  const len = p.getTotalLength()
  const steps = Math.max(2, Math.round(24 * (to - from)))
  let d = ''
  for (let i = 0; i <= steps; i++) {
    const pt = p.getPointAtLength(len * (from + ((to - from) * i) / steps))
    d += `${i ? 'L' : 'M'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
  }
  return d
}

/** 线上朝箭头方向流动的小圆点：两个，错开 0.8 秒（设计语言“动效”一节） */
function FlowDots({ path }: { path: string }) {
  return (
    <>
      <circle r="4.5" fill="var(--dsw-alias-state-business-primary)">
        <animateMotion dur="1.6s" repeatCount="indefinite" path={path} />
      </circle>
      <circle r="4.5" fill="var(--dsw-alias-state-business-primary)" opacity=".5">
        <animateMotion dur="1.6s" begin="-0.8s" repeatCount="indefinite" path={path} />
      </circle>
    </>
  )
}
