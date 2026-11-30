/**
 * 请走一位之前，先把后果说清楚（设计语言“底色”第 4 条；原型 g2）：
 *   它手里还有几件活、连着它的几根线会断、做过的东西留多久、活可以交给谁。
 *
 * 数字不是界面估的，是问后台要的（previewDepart）——界面不知道谁手里有什么。
 * 有活没做完时要选一个人接：没选之前不许按“请它离开”（“没做完的活交给谁，你定”）。
 * 后台没回、或回不了：小窗如实说，不装。
 */
import { useEffect, useState } from 'react'
import type { DepartPreview, NodeView } from '../pantheon/types.ts'
import type { SheetStore } from './store.ts'

export function DepartPop({ store, node, onDone, onClose }: {
  store: SheetStore
  node: NodeView
  /** 请走了：关窗 */
  onDone: () => void
  onClose: () => void
}) {
  const [p, setP] = useState<DepartPreview | null>(null)
  const [failed, setFailed] = useState(false)
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const sheetId = store.current?.sheet.id

  useEffect(() => {
    let live = true
    if (!sheetId) return
    store.client.previewDepart(sheetId, node.id).then((x) => { if (live) setP(x) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [store.client, sheetId, node.id])

  async function go() {
    setBusy(true)
    const r = await store.send({ type: 'node.depart', payload: { nodeId: node.id, handOverTo: to || undefined } })
    // 没做成：小窗留着，原因提示条里已经说了（store.send 只在没做成时弹）
    if (r.ok) onDone()
    else setBusy(false)
  }

  const needPick = !!p && p.pendingTasks > 0 && p.handOverOptions.length > 0
  const ready = !!p && !failed && !busy && (!needPick || !!to)
  return (
    <div className="pt-pop" style={{ position: 'absolute', left: node.layout.x + 106 - 150, top: node.layout.y - 10, transform: 'translateY(-100%)', zIndex: 50 }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <h4>请「{node.name}」离开？</h4>
      <div className="sub">先说清楚会怎么样，你再决定</div>
      {failed
        ? <div className="sub">现在算不出请走它的后果，过一会儿再试。</div>
        : !p
          ? <div className="sub">正在看它手里有什么…</div>
          : (
            <ul className="cons">
              <li>{p.pendingTasks ? `它手里还有 ${p.pendingTasks} 件活没做完` : '它手里没有做到一半的活'}</li>
              <li>{p.edgesAffected ? `连着它的 ${p.edgesAffected} 根线会一起断开` : '没有线连着它'}</li>
              <li>它做过的东西不会丢，{p.keepDays} 天内都能找回来</li>
            </ul>
          )}
      {needPick && (
        <>
          <label>没做完的活交给谁</label>
          <div className="pt-chips">
            {p!.handOverOptions.map((o) => (
              <button type="button" key={o.id} className={`pt-chip${to === o.id ? ' on' : ''}`} onClick={() => setTo(o.id)}>{o.name}</button>
            ))}
          </div>
        </>
      )}
      <div className="row">
        <button type="button" className="pt-btn ghost" onClick={onClose}>先不请</button>
        <button type="button" className="pt-btn danger" disabled={!ready} onClick={() => void go()}>请它离开</button>
      </div>
      <button type="button" className="pt-btn ghost" style={{ position: 'absolute', right: 10, top: 10, height: 24, padding: '0 6px' }} onClick={onClose} aria-label="关掉">✕</button>
    </div>
  )
}
