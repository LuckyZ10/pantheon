/**
 * 图纸上的三样东西：队员卡片、圈、批注纸条，一眼分得清（设计语言“形状”一节）。
 * 卡片是 React Flow 的节点；圈和纸条放在 ViewportPortal 里，和节点同一个坐标系。
 */
import { memo, useEffect, useState, type ReactNode } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { AnnotationView, DomainView, Frame, NodeView } from 'pantheon-contract'
import type { SheetStore } from './store.ts'
import { badgeClass } from './store.ts'
import { PHRASES_FAILED } from './loadError.ts'
import { accentVar, type CardNode } from './project.ts'

const glyph = (name: string): string => name.trim().charAt(0) || '新'

/** 队员卡片：212×94，头像 + 名字 + 一句话，左下角小彩点，右上角状态角标 */
export const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const v = data.view as NodeView
  const st = badgeClass(v.badge.state)
  return (
    <div
      className={`pt-card${data.selected ? ' sel' : ''}${v.badge.state === 'fixing' ? ' fixing' : ''}${v.kind === 'captain' ? ' captain' : ''}`}
      style={{ ['--h' as string]: `var(${accentVar(v.accent)})` }}
      title={`${v.name}：${v.duty}`}
    >
      <div className="lcol">
        <div className="av">{glyph(v.name)}</div>
        {v.domains.length > 0 && (
          <div className="bd">
            {(data.dots ?? []).map((d) => (
              <i key={d.id} style={{ ['--c' as string]: `var(${accentVar(d.accent)})` }} title={`在「${d.name}」里：${d.gives}${d.inFrame ? '（他所在的框）' : ''}`} />
            ))}
          </div>
        )}
      </div>
      <div className="mcol">
        <div className="nm">{v.name}</div>
        <div className="jb">{v.duty}</div>
      </div>
      <div className={`pt-pill ${st}`} title={v.badge.note}>
        <i />
        {v.badge.label}
      </div>
      {v.hoarding ? <div className="hoard">攒着 {v.hoarding} 件活{v.hoardSummary ? `：${v.hoardSummary}` : ''}，接回再交</div> : null}
      {/* 连线的两头。第一版不让用户拖线（nodesConnectable=false），但边要挂在 handle 上才画得出来。
          样子照原型：下面一个“交给…”小圆点，悬停才出现；上面一个接的，藏在卡片里不显眼 */}
      <Handle type="source" position={Position.Bottom} className="pt-handle pt-handle-out" isConnectable={false} />
      <Handle type="target" position={Position.Top} className="pt-handle pt-handle-in" isConnectable={false} />
    </div>
  )
})

/** 选中卡片时上方浮出的小工具条（原型 f1：跟它说话 / 写批注 / ⋯） */
export function CardTools({ v, onTalk, onAnnotate, onMore }: {
  v: Pick<NodeView, 'name' | 'can'>
  onTalk: () => void
  onAnnotate: () => void
  onMore: (e: React.MouseEvent) => void
}) {
  return (
    <div className="pt-ctools" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {v.can.talk && <button type="button" onClick={onTalk}>跟它说话</button>}
      {v.can.annotate && <button type="button" onClick={onAnnotate}>写批注</button>}
      <button type="button" onClick={onMore} aria-label="更多">⋯</button>
    </div>
  )
}

function zoneKind(d: DomainView, captain: boolean) {
  if (captain) return 'captain'
  if (d.origin === 'inherited') return 'inherited'
  return d.origin === 'own' && d.locked ? 'fixed' : 'own'
}

/** 边框和名牌分开画，三个圈能共用一条框线，也各自保留圈的身份。 */
export function Zone({ d, r, captain, children }: { d: DomainView; r: Frame; captain: boolean; children?: ReactNode }) {
  const kind = zoneKind(d, captain)
  const style = { left: r.x, top: r.y, width: r.w, ['--h' as string]: `var(${accentVar(d.accent)})` }
  return (
    <>
      <div className={`pt-zone ${kind}`} style={{ ...style, height: r.h }} />
      {children && <div className={`pt-zone-tags ${kind}`} style={style}>{children}</div>}
    </>
  )
}

export function ZoneTag({ d, captainName, expanded, onOpen }: {
  d: DomainView
  captainName?: string
  expanded: boolean
  onOpen: (id: string) => void
}) {
  const captain = captainName !== undefined
  const kind = zoneKind(d, captain)
  const name = captain ? (captainName ? `队长 · ${captainName}` : '队长') : `${kind === 'inherited' ? '继承 · ' : ''}${d.name}`
  const title = (
    <>
      {kind === 'inherited' && (
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></svg>
      )}
      {(kind === 'captain' || kind === 'own') && <i />}
      <span className="pt-tag-name">{name}</span>
      {!captain && d.origin === 'derived' && d.fromName && <small>从「{d.fromName}」长出来</small>}
      {(kind === 'captain' || kind === 'own') && <span className="pt-zc">{d.members.length} 位队员</span>}
    </>
  )
  const hint = d.gives ? `${name} · ${d.gives}` : name
  if (captain || d.origin === 'derived') return <span className={`pt-tag ${kind}`} title={hint}>{title}</span>
  return (
    <button type="button" className={`pt-tag ${kind} nodrag nopan`} data-domain-id={d.id} aria-expanded={expanded} title={hint}
      onClick={(e) => { e.stopPropagation(); onOpen(d.id) }}>
      {title}
    </button>
  )
}

/** 批注纸条：钉在卡片旁。“待改 / 在改 / 已改”三种颜色，处理完也不删（设计决策记录） */
export function Note({ a, onReply, onCancel, onUndo, onOpenTalk }: {
  a: AnnotationView
  onReply: (text: string) => void
  onCancel: () => void
  onUndo: (changeId: string) => void
  onOpenTalk?: () => void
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
        {onOpenTalk && <button type="button" className="mut" onClick={onOpenTalk}>跟它说话</button>}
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

/** 写批注的小窗：写一句 + 常用的话（原型 f2） */
export function AnnotatePop({ store, node, onSubmit, onClose }: {
  store: SheetStore
  node: NodeView
  onSubmit: (text: string) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [phrases, setPhrases] = useState<string[]>([])
  const [phrasesFailed, setPhrasesFailed] = useState(false)
  // 常用的话没读到就说一句（以前静默，小窗里少一排按钮却没人知道为什么）；自己写不受影响
  useEffect(() => { store.client.getPhraseBook('annotate').then((p) => { setPhrases(p); setPhrasesFailed(false) }, () => setPhrasesFailed(true)) }, [store.client])
  return (
    <div className="pt-pop" style={{ position: 'absolute', left: node.layout.x + 106 - 150, top: node.layout.y - 10, transform: 'translateY(-100%)', zIndex: 50 }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <h4>写批注</h4>
      <div className="sub">贴在「{node.name}」上，它马上会看到</div>
      <textarea autoFocus placeholder="比如：第 3 页字太多，留白多一点。" value={text} onChange={(e) => setText(e.target.value)} />
      {phrasesFailed && <div className="sub">{PHRASES_FAILED}</div>}
      <div className="pt-chips">{phrases.map((p) => <button type="button" className="pt-chip" key={p} onClick={() => setText(p)}>{p}</button>)}</div>
      <div className="row"><span className="mut">贴上去，它会看到</span><button type="button" className="pt-btn" disabled={!text.trim()} onClick={() => onSubmit(text.trim())}>贴上去</button></div>
      <button type="button" className="pt-btn ghost" style={{ position: 'absolute', right: 10, top: 10, height: 24, padding: '0 6px' }} onClick={onClose}>✕</button>
    </div>
  )
}
