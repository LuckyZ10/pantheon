/**
 * 连线：自己画的边（React Flow 的自定义 edge）。
 *
 * 为什么不用它自带的边：我们要在线中间放“断开了 · 点这里接回”的小标签，
 * 还要“线还在、中间留缺口”的样子（场景 h），还要朝箭头方向流动的小圆点。
 * 自己画路径，这几个位置都由我们定。
 *
 * 样式类挂在我们自己的 <g> 上：BaseEdge 不收 className。
 */
import { BaseEdge, EdgeLabelRenderer, type EdgeProps, getSmoothStepPath } from '@xyflow/react'
import type { EdgeView } from '../pantheon/types.ts'
import { getFlowStore } from './flowStore.ts'

export function FlowEdge(props: EdgeProps) {
  const e = (props.data as { view: EdgeView }).view
  const store = getFlowStore()
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX: props.sourceX, sourceY: props.sourceY, sourcePosition: props.sourcePosition,
    targetX: props.targetX, targetY: props.targetY, targetPosition: props.targetPosition,
    borderRadius: 16,
  })
  const cut = e.state === 'disconnected' || e.state === 'cut'
  const cls = cut ? 'cut' : e.flow === 'negotiating' ? 'talk' : e.flow === 'flowing' ? 'busy' : ''
  const arrowId = `pt-arrow-${e.id}`
  // 标签放哪：放在路径靠目标那头（75%）——竖直段在目标卡片正上方，不被别的卡片挡。
  // getSmoothStepPath 给的中点在拐角处，常被邻居卡片压住
  const chip = pointAt(path, 0.75)
  const chipX = chip?.x ?? labelX
  const chipY = chip?.y ?? labelY
  const chipBody = (
    <>
      {e.state !== 'cut' && <svg viewBox="0 0 16 16"><path d="M2 8h3M11 8h3" /><path d="M5 5l-3 3 3 3M11 5l3 3-3 3" /></svg>}
      {e.state === 'cut' ? `${e.departedName ?? '它'} 不在了 · 换个人接` : '先断开了 · 点这里接回'}{e.hoarded ? ` · 攒着 ${e.hoarded} 件` : ''}
    </>
  )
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
          <BaseEdge id={`${props.id}-a`} path={`${halfPath(path, 0, 0.67)}`} interactionWidth={18} />
          <BaseEdge id={`${props.id}-b`} path={`${halfPath(path, 0.83, 1)}`} interactionWidth={18} />
        </>
      ) : (
        <BaseEdge id={props.id} path={path} markerEnd={`url(#${arrowId})`} interactionWidth={18} className="ln" />
      )}
      {e.flow === 'flowing' && !cut && <FlowDots path={path} />}
      {e.flow === 'negotiating' && !cut && (
        <EdgeLabelRenderer>
          <div className="pt-nb talk" style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${labelX}px,${labelY}px)`, pointerEvents: 'none' }}>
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
                style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${chipX}px,${chipY}px)`, zIndex: 10 }}
                onPointerDown={(ev) => ev.stopPropagation()}
                onClick={(ev) => { ev.stopPropagation(); if (store && e.can.reconnect) void store.send({ type: 'edge.reconnect', payload: { edgeId: e.id } }) }}
                title={e.label}
              >
                {chipBody}
              </button>
            ) : (
              <span
                className="pt-cutchip dead"
                style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${chipX}px,${chipY}px)`, zIndex: 10 }}
                title={`${e.label}。${e.state === 'cut' ? '它已经离开了。给这根线换个人接，这一步还没做好' : '这根线现在接不回来'}`}
              >
                {chipBody}
              </span>
            )
          ) : (
            <div className="pt-hoard" style={{ position: 'absolute', transform: `translate(-50%,0) translate(${chipX}px,${chipY + 10}px)`, pointerEvents: 'none' }}>
              攒着 {e.hoarded} 件活
            </div>
          )}
        </EdgeLabelRenderer>
      )}
    </g>
  )
}

/**
 * 路径上某一比例处的点。SVG 没有现成的读法，建一个临时 path 元素量。
 * 渲染期调用、边很少，开销可以忽略。
 */
function pointAt(path: string, at: number): { x: number; y: number } | null {
  if (typeof document === 'undefined') return null
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', path)
  const len = p.getTotalLength()
  const pt = p.getPointAtLength(len * at)
  return { x: pt.x, y: pt.y }
}

/**
 * 把一条路径按长度切成一段。断开的线中间留缺口 = 两段。
 * 采样几个点连成折线——缺口只有一小段，折线看不出来。
 */
function halfPath(path: string, from: number, to: number): string {
  if (typeof document === 'undefined') return path
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', path)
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
