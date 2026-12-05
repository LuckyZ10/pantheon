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
  getViewportForBounds,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  ViewportPortal,
} from '@xyflow/react'
import type { PantheonClient } from 'pantheon-contract'
import { AnnotatePop, Card, CardTools, Note, Zone, ZoneTag } from './parts.tsx'
import { DomainPop } from './DomainPop.tsx'
import { Panel } from './Panel.tsx'
import { canvasBounds, projectDomains, projectEdges, projectNodes } from './project.ts'
import { Toc } from './Toc.tsx'
import { useSheetStore, type SheetStore } from './store.ts'
import { FlowEdge } from './edges.tsx'
import { setBridgeSheet, setFlowStore } from './flowStore.ts'

export type PageProps = { client: PantheonClient }

const nodeTypes = { card: Card }
// React Flow 要求 types 对象稳定（模块级常量）；每次渲染新建会让它重新初始化、边渲染不出来
const edgeTypes = { float: FlowEdge }
const MIN_ZOOM = 0.2
const FIT_PADDING = 24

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
      <ReactFlowProvider key={sheetId}>
        <SheetView store={store} />
      </ReactFlowProvider>
      {store.talking && <Panel store={store} target={store.talking} />}
    </div>
  )
}

function SheetView({ store }: { store: SheetStore }) {
  const view = store.current!
  const { standingNotice } = view
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null)
  const [edgeMenu, setEdgeMenu] = useState<{ x: number; y: number; edgeId: string } | null>(null)
  const [annotating, setAnnotating] = useState<string | null>(null)
  const [zoneOpen, setZoneOpen] = useState<string | null>(null)
  const [viewportReady, setViewportReady] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const userMovedViewport = useRef(false)
  const popAnchor = useRef<HTMLDivElement>(null)
  const { x, y, zoom } = useViewport()
  const { setViewport } = useReactFlow()

  const nodes = useMemo(() => projectNodes(view, selected), [view, selected])
  const edges = useMemo(() => projectEdges(view), [view])
  const { zones, tagRow } = useMemo(() => projectDomains(view), [view])
  const { x: left, y: top, width, height } = useMemo(() => canvasBounds(nodes, zones), [nodes, zones])

  // 圈和小签在画布的独立图层。用整张图的外沿取景，窗口或对话面板改变宽度时仍能看到它们。
  useLayoutEffect(() => {
    const element = canvas.current
    if (!element || !viewportReady || width <= 0 || height <= 0 || userMovedViewport.current) return
    const fit = () => {
      const { clientWidth, clientHeight } = element
      if (userMovedViewport.current || !clientWidth || !clientHeight) return
      const bounds = { x: left, y: top, width, height }
      void setViewport(getViewportForBounds(bounds, clientWidth, clientHeight, MIN_ZOOM, 1, FIT_PADDING))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [viewportReady, setViewport, left, top, width, height])
  const captainName = view.nodes.find((n) => n.id === view.captain.ownerId)?.name ?? ''
  const selectedNode = view.nodes.find((n) => n.id === selected) ?? null

  // 关菜单：不挂 window 监听（React 的 onEdgeClick 先开菜单，同一次点击再冒泡到 window 就把它关了）；
  // 改成点图纸空白 / 点卡片 / 按 Esc 时关
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(null); setEdgeMenu(null); setAnnotating(null); setZoneOpen(null) } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  async function annotate(nodeId: string, text: string) {
    const n = view.nodes.find((x) => x.id === nodeId)
    if (!n?.can.talk || !n.can.annotate) return
    await store.send({
      type: 'annotation.create',
      payload: { anchor: { kind: n.kind === 'captain' ? 'captain' : 'node', id: n.id, label: n.name }, text },
    })
    setAnnotating(null)
  }

  const pickNode = (id: string) => { setSelected(id); setMenu(null); setAnnotating(null); setZoneOpen(null) }

  const openDomain = zones.find(({ d, captain }) => !captain && d.id === zoneOpen)?.d
  // 等视口变换和小签排版都写入 DOM 后再量，浮层才跟得上拖动和缩放。浮层文字保持屏幕字号。
  useLayoutEffect(() => {
    const anchor = popAnchor.current
    const host = anchor?.parentElement
    if (!anchor || !host || !zoneOpen) return
    const tag = host.querySelector(`[data-domain-id="${CSS.escape(zoneOpen)}"]`)?.getBoundingClientRect()
    if (!tag) return
    const page = host.getBoundingClientRect()
    anchor.style.left = `${tag.left - page.left}px`
    anchor.style.setProperty('--pt-domain-y', `${tag.bottom + 6 - page.top}px`)
  }, [zoneOpen, view, x, y, zoom])

  return (
    <div className="pt-center">
      <header className="pt-head">
        <button type="button" className="pt-tocbtn" onClick={store.openToc}>☰ 总目录</button>
        <span className="pt-name">{view.header.name}</span>
        {/* 只有一张时不写页码（06 §1.1）：只有一页的书不需要页码 */}
        {view.header.total > 1 && <span className="pt-cnt">第 {view.header.index} 张 · 共 {view.header.total} 张</span>}
        <span className="pt-sp" />
        <button type="button" className="pt-btn ghost pt-tip" data-tip={view.undo.label} disabled={!view.undo.available} onClick={() => void store.undo()}>撤销</button>
        <button type="button" className="pt-btn line pt-tip" data-tip="看看通不通（这一步还没做好）" disabled>试一次</button>
      </header>
      {standingNotice && (
        <div className="pt-notice" role="status">
          <span className="dot" aria-hidden="true" />
          <div>
            <p>{standingNotice.message}</p>
            {standingNotice.whatYouCanDo && <p>{standingNotice.whatYouCanDo}</p>}
          </div>
        </div>
      )}
      {/* 不要在这里挂 onClick 清选中：点卡片的事件会冒泡上来，把刚设的选中清掉。清选中只在 onPaneClick */}
      <div ref={canvas} className="pt-canvas" data-nodes={nodes.length} data-edges={edges.length}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={{ type: 'float' }}
          onInit={() => setViewportReady(true)}
          onMoveStart={(event) => { if (event) userMovedViewport.current = true }}
          minZoom={MIN_ZOOM}
          maxZoom={2}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          onNodeClick={(_, n) => { pickNode(n.id); setEdgeMenu(null) }}
          onEdgeClick={(ev, e) => { ev.stopPropagation(); setSelected(null); setAnnotating(null); setMenu(null); setEdgeMenu({ x: 0, y: 0, edgeId: e.id }) }}
          onPaneClick={() => { setSelected(null); setAnnotating(null); setEdgeMenu(null); setMenu(null); setZoneOpen(null) }}
          className="pt-flow"
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="var(--dsw-alias-border-l3)" />
          {/* 框在连线和卡片后面，名牌在前面。同在视口里，连线经过名牌时也点得到圈。 */}
          <ViewportPortal>
            {zones.map(({ d, r, captain }) => (
              <Zone key={d.id} d={d} r={r} captain={captain}>
                {tagRow?.frameId === d.id ? (
                  <div className="pt-tag-row">
                    {tagRow.domains.map((domain) => (
                      <ZoneTag key={domain.id} d={domain} expanded={zoneOpen === domain.id} onOpen={setZoneOpen} />
                    ))}
                  </div>
                ) : !tagRow?.domains.includes(d) && (
                  <ZoneTag d={d} captainName={captain ? captainName : undefined} expanded={zoneOpen === d.id} onOpen={setZoneOpen} />
                )}
              </Zone>
            ))}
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
                    onOpenTalk={n.can.talk ? () => store.talkTo({ kind: 'node', id: n.id }) : undefined}
                  />
                </div>
              )
            })}
          </ViewportPortal>
          {/* 选中卡片上方的小工具条 */}
          {selectedNode?.can.talk && (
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
            if (!n?.can.talk || !n.can.annotate) return null
            return (
              <ViewportPortal>
                <AnnotatePop store={store} node={n} onSubmit={(t) => void annotate(n.id, t)} onClose={() => setAnnotating(null)} />
              </ViewportPortal>
            )
          })()}
        </ReactFlow>
      </div>

      {menu && (() => { const n = view.nodes.find((x) => x.id === menu.nodeId); if (!n?.can.talk) return null; return (
        <div className="pt-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => { store.talkTo({ kind: 'node', id: n.id }); setMenu(null) }}>跟它说话</button>
          {n.can.annotate && <button type="button" onClick={() => { setAnnotating(n.id); setMenu(null) }}>写批注</button>}
          {n.can.depart && <button type="button" className="last" onClick={() => { setMenu(null) }}>请它离开</button>}
        </div>
      ) })()}

      {openDomain && (
        <div className="pt-domain-anchor" ref={popAnchor} onClick={(e) => e.stopPropagation()}>
          <DomainPop key={openDomain.id} domain={openDomain} nodes={view.nodes} send={store.send} onClose={() => setZoneOpen(null)} />
        </div>
      )}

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
