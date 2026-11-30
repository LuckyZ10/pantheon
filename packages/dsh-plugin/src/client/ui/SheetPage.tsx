/**
 * 图纸页：占宿主 main 整块。中间是图纸，右边自带对话面板（契约总则 8）。
 *
 * 这一页只做“看”和“说”：翻页、看七位神、点谁跟谁说话、写批注、断开/接回、看状态变。
 * 画布是 React Flow，只读投影。
 *
 * 坐标系：圈、批注纸条、选中卡片的小工具条，都放进 React Flow 的 ViewportPortal——
 * 和节点在同一个坐标系里，跟着一起缩放平移，不用自己算变换（之前自己算过一次，飘了）。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useReactFlow,
} from '@xyflow/react'
import type { PantheonClient } from '../pantheon/types.ts'
import { AnnotatePop, Card, CardTools, Ghost, Note, Zone, ZoneTag } from './parts.tsx'
import { DepartPop } from './DepartPop.tsx'
import { Panel } from './Panel.tsx'
import { projectDomains, projectEdges, projectNodes } from './project.ts'
import { cardRect, fitTransform, unionRects, within, type Rect } from './place.ts'
import { Toc } from './Toc.tsx'
import { useSheetStore, type SheetStore } from './store.ts'
import { FlowEdge } from './edges.tsx'
import { setBridgeSheet, setFlowStore } from './flowStore.ts'

export type PageProps = { client: PantheonClient }

/** 调视野时图纸四周留的空（图纸坐标）：放得下选中卡片上方的小工具条，也不贴边 */
const FIT_PAD = 28
/** 调视野最小缩到多少：图纸再大也不无限缩小，字还要能看；放不下就只保证中心在眼前 */
const FIT_MIN_ZOOM = 0.5

const nodeTypes = { card: Card, ghost: Ghost }
// React Flow 要求 types 对象稳定（模块级常量）；每次渲染新建会让它重新初始化、边渲染不出来
const edgeTypes = { float: FlowEdge }

export function SheetPage(props: PageProps) {
  const store = useSheetStore(props.client)
  // 连线自己画的，它不在 React 树里拿不到 store；页面活着期间把 store 挂给它，卸载时摘掉
  useEffect(() => { setFlowStore(store); return () => setFlowStore(null) }, [store])
  // 告诉底部状态栏（另一棵 React 树）现在打开的是哪张
  const sheetId = store.current?.sheet.id ?? null
  useEffect(() => { setBridgeSheet(sheetId) }, [sheetId])
  if (!store.current) return <div className="pt-page nopanel"><Toasts store={store} /><Toc store={store} /></div>
  return (
    <div className={`pt-page${store.talking ? '' : ' nopanel'}`}>
      <ReactFlowProvider>
        <SheetView store={store} />
      </ReactFlowProvider>
      {store.talking && <Panel store={store} target={store.talking} />}
    </div>
  )
}

function SheetView({ store }: { store: SheetStore }) {
  const view = store.current!
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null)
  const [edgeMenu, setEdgeMenu] = useState<{ x: number; y: number; edgeId: string } | null>(null)
  const [annotating, setAnnotating] = useState<string | null>(null)
  const [departing, setDeparting] = useState<string | null>(null)

  const nodes = useMemo(() => projectNodes(view, selected), [view, selected])
  const edges = useMemo(() => projectEdges(view), [view])
  const domains = useMemo(() => projectDomains(view), [view])

  // ===== 视野：让整张图纸落在眼前的画布里 =====
  // 为什么不用 React Flow 自带的 fitView：它只认卡片；圈、批注纸条在它眼里不算数，会被截在画布外
  // （Athena 走查 W54：“打开面板后图纸右侧被截”）。这里按“卡片 + 圈”的整个范围自己算，再交给 setViewport。
  const rf = useReactFlow()
  const canvasRef = useRef<HTMLDivElement>(null)
  // 画布多大：先量一次，量到了再挂画布——首屏就能把图纸摆正，不先闪一下默认位置
  const [box, setBox] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (w && h) setBox((b) => (b && b.w === w && b.h === h ? b : { w, h }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const bounds = useMemo(
    () => unionRects([...view.nodes.filter((n) => !n.departed).map(cardRect), ...domains.map(({ r }) => r)]),
    [view, domains],
  )
  const boundsRef = useRef<Rect | null>(null)
  boundsRef.current = bounds
  // 人自己拖过图纸、滚轮缩放过，就不再替他调视野：人正在看的地方不该被拽走。
  // 我自己调视野也会触发 onMove，用 animating 记下“这几百毫秒是我在动”，不算人动的
  const userMoved = useRef(false)
  const animating = useRef(0)
  const fittedKey = useRef('')
  const hasPanel = store.talking !== null
  useEffect(() => {
    const b = boundsRef.current
    if (!box || !b) return
    const fit = () => fitTransform(b, box.w, box.h, FIT_PAD, FIT_MIN_ZOOM, 1)
    const key = `${view.sheet.id}|${hasPanel ? 1 : 0}|${box.w}x${box.h}`
    if (key !== fittedKey.current) {
      // 打开图纸、开关对话面板、窗口大小变了：一定调，并把“人动过”清零
      fittedKey.current = key
      userMoved.current = false
      animating.current = Date.now() + 300
      void rf.setViewport(fit(), { duration: 220 })
      return
    }
    if (userMoved.current) return
    // 图纸上的东西变了（比如新贴的纸条伸到眼前之外）：只有整张图纸放不在眼前时才补一下
    const vp = rf.getViewport()
    const seen = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, w: box.w / vp.zoom, h: box.h / vp.zoom }
    if (!within(b, seen)) {
      animating.current = Date.now() + 300
      void rf.setViewport(fit(), { duration: 220 })
    }
  }, [view, hasPanel, box, rf])
  // 走了的人不出工具条：卡片都没了，工具条悬在原地会挡住断线
  const selectedNode = view.nodes.find((n) => n.id === selected && !n.departed) ?? null

  // 关菜单：不挂 window 监听（React 的 onEdgeClick 先开菜单，同一次点击再冒泡到 window 就把它关了）；
  // 改成点图纸空白 / 点卡片 / 按 Esc 时关
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(null); setEdgeMenu(null); setAnnotating(null); setDeparting(null) } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  async function annotate(nodeId: string, text: string) {
    const n = view.nodes.find((x) => x.id === nodeId)
    if (!n) return
    await store.send({
      type: 'annotation.create',
      payload: { anchor: { kind: n.kind === 'captain' ? 'captain' : 'node', id: n.id, label: n.name }, text },
    })
    setAnnotating(null)
  }

  const pickNode = (id: string) => { setSelected(id); setMenu(null); setAnnotating(null); setDeparting(null) }

  return (
    <div className="pt-center">
      <header className="pt-head">
        <button type="button" className="pt-tocbtn" onClick={store.openToc}>☰ 总目录</button>
        <span className="pt-name">{view.header.name}</span>
        <span className="pt-cnt">第 {view.header.index} 张 · 共 {view.header.total} 张</span>
        <span className="pt-sp" />
        <button type="button" className="pt-btn ghost pt-tip" data-tip={view.undo.label} disabled={!view.undo.available} onClick={() => void store.undo()}>撤销</button>
        <button type="button" className="pt-btn line pt-tip" data-tip="看看通不通（这一步还没做好）" disabled>试一次</button>
      </header>
      {/* 不要在这里挂 onClick 清选中：点卡片的事件会冒泡上来，把刚设的选中清掉。清选中只在 onPaneClick */}
      <div className="pt-canvas" ref={canvasRef} data-nodes={nodes.length} data-edges={edges.length}>
        {box && (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={{ type: 'float' }}
          // 首屏按整张图纸摆正（见上面的“视野”）；之后开关面板、窗口变化由那里调
          defaultViewport={bounds ? fitTransform(bounds, box.w, box.h, FIT_PAD, FIT_MIN_ZOOM, 1) : { x: 0, y: 0, zoom: 1 }}
          minZoom={0.2}
          maxZoom={2}
          onMove={(_e, vp) => { if (vp && Date.now() > animating.current) userMoved.current = true }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          onNodeClick={(_, n) => { pickNode(n.id); setEdgeMenu(null) }}
          onEdgeClick={(ev, e) => { ev.stopPropagation(); setSelected(null); setAnnotating(null); setMenu(null); setDeparting(null); setEdgeMenu({ x: 0, y: 0, edgeId: e.id }) }}
          onPaneClick={() => { setSelected(null); setAnnotating(null); setEdgeMenu(null); setMenu(null); setDeparting(null) }}
          className="pt-flow"
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="var(--dsw-alias-border-l3)" />
          {/* 圈的框：和节点同一个坐标系，画在卡片和连线下面（ViewportPortal 不收 style，层级放在里面这层） */}
          <ViewportPortal>
            <div style={{ position: 'absolute', inset: 0, zIndex: -1, pointerEvents: 'none' }}>
              {domains.map(({ d, r }) => (
                <Zone key={d.id} d={d} r={r} owner={d.ownerId ? view.nodes.find((n) => n.id === d.ownerId) ?? null : null} />
              ))}
            </div>
          </ViewportPortal>
          {/* 圈的名牌：单独一层，在连线上面——不然连线那条看不见的感应带会压住名牌，点名牌就点成了点线（见 parts.tsx 的 ZoneTag） */}
          <ViewportPortal>
            <div style={{ position: 'absolute', inset: 0, zIndex: 1, pointerEvents: 'none' }}>
              {domains.map(({ d, r }) => {
                // 名牌写圈主（“队长 · Hermes”）；能跟圈主说话，名牌才是按钮
                const owner = d.ownerId ? view.nodes.find((n) => n.id === d.ownerId) ?? null : null
                return (
                  <ZoneTag
                    key={d.id}
                    d={d}
                    r={r}
                    memberCount={d.members.filter((id) => view.nodes.some((n) => n.id === id && !n.departed)).length}
                    owner={owner ? { name: owner.name, kind: owner.kind } : null}
                    sheetName={view.sheet.name}
                    onTalk={owner?.can.talk ? () => store.talkTo({ kind: 'domain', id: d.id }) : undefined}
                  />
                )
              })}
            </div>
          </ViewportPortal>
          {/* 批注纸条：钉在卡片下面（不挡右边的邻居），和节点同一个坐标系 */}
          <ViewportPortal>
            {view.annotations.map((a, i) => {
              if (a.anchor.kind !== 'node' && a.anchor.kind !== 'captain') return null
              const key = a.anchor.kind === 'captain' ? 'captain' : a.anchor.id
              const n = view.nodes.find((x) => (a.anchor.kind === 'captain' ? x.kind === 'captain' : x.id === a.anchor.id))
              if (!n) return null
              const row = view.annotations.slice(0, i).filter((b) => (b.anchor.kind === 'captain' ? 'captain' : b.anchor.id) === key).length
              // 纸条钉在卡片下面（原型 f3：“钉在卡片旁”）。图纸摆满时它会压到下一位，
              // 这是 Athena 要定的事（钉哪边 / 要不要给图纸留位）；先按下方做，截图给她看
              return (
                <div key={a.id} style={{ position: 'absolute', left: n.layout.x, top: n.layout.y + 94 + 12 + row * 118, zIndex: 5 }}>
                  <Note
                    a={a}
                    onReply={(t) => void store.send({ type: 'annotation.reply', payload: { annotationId: a.id, text: t } })}
                    onCancel={() => void store.send({ type: 'annotation.cancel', payload: { annotationId: a.id } })}
                    onUndo={(cid) => void store.undo(cid)}
                    onOpenTalk={() => store.talkTo({ kind: 'node', id: n.id })}
                  />
                </div>
              )
            })}
          </ViewportPortal>
          {/* 选中卡片上方的小工具条 */}
          {selectedNode && (
            <ViewportPortal>
              <div style={{ position: 'absolute', left: selectedNode.layout.x + 106, top: selectedNode.layout.y - 6, transform: 'translate(-50%, -100%)', zIndex: 6 }}>
                <CardTools
                  v={selectedNode}
                  onTalk={() => store.talkTo({ kind: 'node', id: selectedNode.id })}
                  onAnnotate={() => setAnnotating(selectedNode.id)}
                  onMore={(e: React.MouseEvent) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left - 40, y: r.bottom + 4, nodeId: selectedNode.id }) }}
                />
              </div>
            </ViewportPortal>
          )}
          {/* 写批注的小窗 */}
          {annotating && (() => {
            const n = view.nodes.find((x) => x.id === annotating)
            if (!n) return null
            return (
              <ViewportPortal>
                <AnnotatePop store={store} node={n} onSubmit={(t) => void annotate(n.id, t)} onClose={() => setAnnotating(null)} />
              </ViewportPortal>
            )
          })()}
        </ReactFlow>
        )}
      </div>

      {/* ⋯ 里只放工具条上没有的两样（Athena 走查 W54）：给它的要求 / 请它离开。能不能做看后台给的 can */}
      {menu && (() => { const n = view.nodes.find((x) => x.id === menu.nodeId); if (!n) return null; return (
        <div className="pt-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          {n.can.requirements && <button type="button" onClick={() => { store.talkTo({ kind: 'node', id: n.id }, 'req'); setMenu(null) }}>给它的要求</button>}
          {n.can.depart && <button type="button" className="last" onClick={() => { setDeparting(n.id); setMenu(null) }}>请它离开</button>}
        </div>
      ) })()}

      {/* 请走之前先说后果（原型 g2） */}
      {departing && (() => {
        const n = view.nodes.find((x) => x.id === departing)
        if (!n || n.departed) return null
        return (
          <ViewportPortal>
            <DepartPop store={store} node={n} onDone={() => setDeparting(null)} onClose={() => setDeparting(null)} />
          </ViewportPortal>
        )
      })()}

      {edgeMenu && (() => { const e = view.edges.find((x) => x.id === edgeMenu.edgeId); if (!e) return null; return (
        <div className="pt-menu" style={{ left: '50%', top: 52, transform: 'translateX(-50%)' }} onClick={(ev) => ev.stopPropagation()}>
          <div style={{ padding: '7px 10px', color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>{e.label}</div>
          {e.state === 'disconnected'
            ? <button type="button" onClick={() => { void store.send({ type: 'edge.reconnect', payload: { edgeId: e.id } }); setEdgeMenu(null) }}>接回来{e.hoarded ? `（攒着 ${e.hoarded} 件活一起交过去）` : ''}</button>
            : e.can.disconnect && <button type="button" onClick={() => { void store.send({ type: 'edge.disconnect', payload: { edgeId: e.id } }); setEdgeMenu(null) }}>先断开（暂时停一停，随时接回来）</button>}
          {e.can.remove && <button type="button" className="last" onClick={() => { setEdgeMenu(null) }}>拆掉这根线</button>}
        </div>
      ) })()}

      <Toasts store={store} />
    </div>
  )
}

export function Toasts({ store }: { store: SheetStore }) {
  return (
    <div className="pt-toasts">
      <div style={{ position: 'absolute', left: '50%', top: 52, transform: 'translateX(-50%)', display: 'flex', flexDirection: 'column', gap: 6, pointerEvents: 'auto', alignItems: 'center' }}>
        {store.toasts.map((t) => (
          <div className="pt-toast" key={t.id} onClick={() => store.dismissToast(t.id)}>
            <span>{t.text}</span>
            {t.undoable && t.changeId && <b onClick={(e) => { e.stopPropagation(); void store.undo(t.changeId) }}>撤销</b>}
          </div>
        ))}
      </div>
    </div>
  )
}
