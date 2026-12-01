/**
 * 图纸上的三样东西：队员卡片、圈、批注纸条，一眼分得清（设计语言“形状”一节）。
 * 卡片是 React Flow 的节点；圈和纸条放在 ViewportPortal 里，和节点同一个坐标系。
 */
import { memo, useEffect, useState } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { AnnotationView, DomainView, NodeView } from '../pantheon/types.ts'
import type { SheetStore } from './store.ts'
import { badgeClass } from './store.ts'
import { accentVar, type CardNode } from './project.ts'

const glyph = (name: string): string => name.trim().charAt(0) || '新'

/** 队员卡片：212×94，头像 + 名字 + 一句话，左下角小彩点，右上角状态角标 */
export const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const v = data.view as NodeView
  const st = badgeClass(v.badge.state)
  // 选中的样子看我们自己记的选中（data.selected），不看画布库的：库的选中状态在每次推送新节点表时会被冲掉，
  // 描边每 4 秒自己消失一次，而上方的小工具条还留着——两处各说各的
  const selected = !!data.selected
  return (
    <div
      className={`pt-card${selected ? ' sel' : ''}${v.badge.state === 'fixing' ? ' fixing' : ''}${v.kind === 'captain' ? ' captain' : ''}`}
      style={{ ['--h' as string]: `var(${accentVar(v.accent)})` }}
      title={`${v.name}：${v.duty}`}
    >
      {/*
        排布（Athena 走查 W54：“让队员名、状态和一句职责都能读懂”）：
        第一行 名字 + 角标，横跨整个卡片宽度；下面 头像 + 两行职责。
        为什么名字不放在头像右边（设计语言原来写的是“右边名字 + 一句话职责”）：
        头像右边只有 132 像素，“Daedalus”（72）加“正在工作”角标（60）放不下一行，名字会被截成“Daed…”。
        这是对设计语言的一处改动，已经报给 Athena 定夺；她要保留原排布就得把卡片加宽到 236。
      */}
      <div className="top">
        <div className="nm">{v.name}</div>
        <div className={`pt-pill ${st}`} title={v.badge.note}>
          <i />
          {v.badge.label}
        </div>
      </div>
      <div className="body">
        <div className="lcol">
          <div className="av">{glyph(v.name)}</div>
          {v.domains.length > 0 && (
            <div className="bd">
              {(data.dots ?? []).map((d) => (
                <i key={d.id} style={{ ['--c' as string]: `var(${accentVar(d.accent)})` }} title={`在「${d.name}」里：${d.gives}${d.inFrame ? '（它所在的框）' : ''}`} />
              ))}
            </div>
          )}
        </div>
        <div className="mcol">
          <div className="jb">{v.duty}</div>
        </div>
      </div>
      {v.hoarding ? <div className="hoard">攒着 {v.hoarding} 件活{v.hoardSummary ? `：${v.hoardSummary}` : ''}，接回再交</div> : null}
      {/* 连线的两头。第一版不让用户拖线（nodesConnectable=false），但边要挂在 handle 上才画得出来。
          样子照原型：下面一个“交给…”小圆点，悬停才出现；上面一个接的，藏在卡片里不显眼 */}
      <Handle type="source" position={Position.Bottom} className="pt-handle pt-handle-out" isConnectable={false} />
      <Handle type="target" position={Position.Top} className="pt-handle pt-handle-in" isConnectable={false} />
    </div>
  )
})

/**
 * 走了的队员的占位（见 ui/project.ts 的 GhostNode）：只给断着的线挂两头，自己看不见、点不到。
 * 两头的 handle 要和卡片一模一样，线才画在原来的位置上。
 */
export const Ghost = memo(function Ghost() {
  return (
    <>
      <Handle type="source" position={Position.Bottom} className="pt-handle pt-handle-out" isConnectable={false} />
      <Handle type="target" position={Position.Top} className="pt-handle pt-handle-in" isConnectable={false} />
    </>
  )
})

/** 选中卡片时上方浮出的小工具条（原型 f1：跟它说话 / 写批注 / ⋯） */
export function CardTools({ v, onTalk, onAnnotate, onMore }: {
  v: Pick<NodeView, 'name' | 'can'>
  onTalk: () => void
  onAnnotate: () => void
  onMore: (e: React.MouseEvent) => void
}) {
  // ⋯ 里只放“给它的要求 / 请它离开”。两样都不能做就不出 ⋯——不做点了没反应的按钮
  const more = v.can.requirements || v.can.depart
  return (
    <div className="pt-ctools" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {v.can.talk && <button type="button" onClick={onTalk}>跟它说话</button>}
      {v.can.annotate && <button type="button" onClick={onAnnotate}>写批注</button>}
      {more && <button type="button" onClick={onMore} aria-label="更多">⋯</button>}
    </div>
  )
}

type Rect = { x: number; y: number; w: number; h: number }
type Owner = { name: string; kind: NodeView['kind'] }

/** 圈的三种样子：继承（实线带锁）/ 有圈主的框（实线）/ 自己画的（虚线淡彩） */
const zoneClass = (d: DomainView, owner: Owner | null) => (d.origin === 'inherited' ? 'inherited' : owner ? 'captain' : 'own')

/**
 * 圈的框：画在图纸上的矩形。画在卡片和连线下面（SheetPage 里放在最底下那层）。
 */
export function Zone({ d, r, owner }: { d: DomainView; r: Rect; owner: Owner | null }) {
  return <div className={`pt-zone ${zoneClass(d, owner)}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h, ['--h' as string]: `var(${accentVar(d.accent)})` }} />
}

/**
 * 圈的名牌。单独一层，画在连线上面：连线上有一条 18 像素宽的“感应带”（为了好点），
 * 名牌要是画在它下面，压着的那一段就点不到——点名牌 = 点到了线（Athena 走查 W54 说“点了没动作”，根子在这）。
 * 名牌都在框的顶边上，不压卡片，所以放在卡片上面也无妨。
 *
 * 名牌写谁（Athena 走查 W54：队长的框要认得出是谁的）：
 *   - 有圈主的框：写“队长 · Hermes”或“圈主 · X”——人一眼知道这个框是谁的；圈名和它给的本事放在悬停提示里
 *   - 没圈主的（继承来的、自己画的）：写圈名，继承的带“继承 ·”和锁
 * 名牌能不能点：能跟圈主说话才是按钮，点了打开和圈主的对话（原型 c5）；不是按钮就不做成按钮的样子。
 */
export function ZoneTag({ d, r, memberCount, owner, sheetName, onTalk }: {
  d: DomainView
  r: Rect
  memberCount: number
  /** 圈主；没有就 null */
  owner: Owner | null
  sheetName: string
  /** 传了 = 点名牌跟圈主说话；不传 = 名牌不是入口 */
  onTalk?: () => void
}) {
  const tip = d.origin === 'inherited'
    ? `继承 · ${d.name} · 来自「${d.fromName ?? '母体'}」：${d.gives}。只能调，不能拆`
    : `${d.name}：${d.gives}${d.fromName ? `（从「${d.fromName}」长出来）` : ''}`
  return (
    <div className={`pt-ztag ${zoneClass(d, owner)}`} style={{ left: r.x, top: r.y, width: r.w, height: 0, ['--h' as string]: `var(${accentVar(d.accent)})` }}>
      {onTalk
        ? <button type="button" className="pt-tag" title={tip} onClick={(e) => { e.stopPropagation(); onTalk() }}>
          <i />{owner!.kind === 'captain' ? '队长' : '圈主'} · {owner!.name}{d.name !== sheetName ? <small>「{d.name}」</small> : null}
          <span className="pt-zc">带着 {memberCount} 位队员</span>
        </button>
        : <div className="pt-tag" title={tip}>
          {d.origin === 'inherited' && (
            <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></svg>
          )}
          {d.origin === 'inherited' ? '继承 · ' : ''}{d.name}
          <span className="pt-zc">{memberCount} 位队员</span>
        </div>}
    </div>
  )
}

/** 批注纸条：钉在卡片旁。“待改 / 在改 / 已改”三种颜色，处理完也不删（设计决策记录）。
 *  onClose：有它就出“收起”——纸条是从小入口点开浮在最上面时用的 */
export function Note({ a, onReply, onCancel, onUndo, onOpenTalk, onClose }: {
  a: AnnotationView
  onReply: (text: string) => void
  onCancel: () => void
  onUndo: (changeId: string) => void
  onOpenTalk: () => void
  onClose?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const cls = a.status === 'fixing' ? 'doing' : a.status === 'done' ? 'done' : a.status === 'cancelled' ? 'cancel' : 'wait'
  const pin = a.status === 'fixing' ? 'doing' : a.status === 'done' ? 'done' : ''
  const live = a.status !== 'cancelled' && a.status !== 'done'
  return (
    <div className={`pt-note ${cls}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <span className={`pin ${pin}`} />
      <div className="nh">批注<span className="st">{a.statusLabel}</span></div>
      <div>{a.text}</div>
      {a.replies.slice(-1).map((r, i) => (
        <div className="rep" key={i}><b>{r.byName}</b>：{r.text}</div>
      ))}
      {a.fix && <div className="rep">改了：{a.fix}</div>}
      <div className="acts">
        {live && <button type="button" onClick={() => setOpen((o) => !o)}>再说一句</button>}
        {live && <button type="button" className="mut" onClick={onCancel}>算了</button>}
        {a.status === 'done' && a.changes.length > 0 && <button type="button" onClick={() => onUndo(a.changes[a.changes.length - 1].id)}>撤销这次改动</button>}
        <button type="button" className="mut" onClick={onOpenTalk}>跟它说话</button>
        {onClose && <button type="button" className="mut" onClick={onClose}>收起</button>}
      </div>
      {open && (
        <div>
          <textarea autoFocus value={text} placeholder="再说一句…" onChange={(e) => setText(e.target.value)} style={{ width: '100%', minHeight: 48, marginTop: 6, fontSize: 12.5, fontFamily: 'inherit', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l4)', padding: '6px 8px', background: 'var(--dsw-alias-bg-layer-1)', color: 'inherit' }} />
          <div className="acts"><button type="button" onClick={() => { if (text.trim()) { onReply(text.trim()); setText(''); setOpen(false) } }}>贴上去</button><button type="button" className="mut" onClick={() => setOpen(false)}>先不写</button></div>
        </div>
      )}
    </div>
  )
}

/**
 * 写批注的小窗：写一句 + 常用的话（原型 f2）。
 * 贴在谁身上由调用方说清楚（队员，或者一根线——两头的人都会看到）；at 是图纸坐标，小窗挂在这个点的上方。
 */
export function AnnotatePop({ store, title, at, onSubmit, onClose }: {
  store: SheetStore
  /** 一句说明：贴在谁身上、谁会看到 */
  title: string
  at: { x: number; y: number }
  onSubmit: (text: string) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [phrases, setPhrases] = useState<string[]>([])
  useEffect(() => { store.client.getPhraseBook('annotate').then(setPhrases, () => {}) }, [store.client])
  return (
    <div className="pt-pop" style={{ position: 'absolute', left: at.x - 150, top: at.y - 10, transform: 'translateY(-100%)', zIndex: 50 }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <h4>写批注</h4>
      <div className="sub">{title}</div>
      <textarea autoFocus placeholder="比如：第 3 页字太多，留白多一点。" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="pt-chips">{phrases.map((p) => <button type="button" className="pt-chip" key={p} onClick={() => setText(p)}>{p}</button>)}</div>
      <div className="row"><span className="mut">贴上去，它会看到</span><button type="button" className="pt-btn" disabled={!text.trim()} onClick={() => onSubmit(text.trim())}>贴上去</button></div>
      <button type="button" className="pt-btn ghost" style={{ position: 'absolute', right: 10, top: 10, height: 24, padding: '0 6px' }} onClick={onClose}>✕</button>
    </div>
  )
}
