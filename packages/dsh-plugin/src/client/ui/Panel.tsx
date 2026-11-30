/**
 * 对话面板：图纸页右边那一条，我们自己画的（契约总则 8），样子照宿主右侧栏。
 * 只和 PantheonClient 说话：getConversation 拉一次，conversation 推送更新。
 * 说话跟手：命令回执里的 echo 先插进去，后到的推送按 Message.id 去重（契约 §2）。
 */
import { useEffect, useRef, useState } from 'react'
import type { Conversation, ConversationTarget, Message, RequirementView } from '../pantheon/types.ts'
import type { SheetStore } from './store.ts'
import { hm } from './store.ts'
import { accentVar } from './project.ts'

type Target = NonNullable<ConversationTarget>

export function Panel({ store, target }: { store: SheetStore; target: Target }) {
  const sheetId = store.current?.sheet.id
  const [conv, setConv] = useState<Conversation | null>(null)
  const [tab, setTab] = useState<'talk' | 'req'>('talk')
  const [echoes, setEchoes] = useState<Message[]>([])
  const [text, setText] = useState('')
  const bodyRef = useRef<HTMLDivElement>(null)
  const key = target.kind === 'captain' ? 'captain' : `${target.kind}:${target.id}`

  // 换了说话对象：重拉
  useEffect(() => {
    setConv(null); setTab('talk'); setEchoes([]); setText('')
    if (!sheetId) return
    let alive = true
    store.client.getConversation(sheetId, target).then((c) => { if (alive) setConv(c) }, () => {})
    return () => { alive = false }
  }, [sheetId, key])

  // 推送：只收给这个对象的
  useEffect(() => {
    if (!sheetId) return
    return store.client.subscribe((p) => {
      if (p.kind !== 'conversation' || p.sheetId !== sheetId) return
      if (p.target.kind !== target.kind || (p.target.kind === 'node' && target.kind === 'node' && p.target.id !== target.id)) return
      setConv((c) => c ? { ...c, messages: p.messages, requirements: p.requirements ?? c.requirements, status: p.status ? { state: p.status, note: c.status?.note ?? '' } : c.status } : c)
      setEchoes([])   // 推送到了，回显就可以退了（里面已经包含）
    })
  }, [sheetId, key])

  useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }) }, [conv?.messages.length, echoes.length])

  const node = store.current?.nodes.find((n) => n.id === (target.kind === 'node' ? target.id : target.kind === 'captain' ? 'hermes' : ''))
  const hue = node ? `var(${accentVar(node.accent)})` : 'var(--dsw-alias-state-business-primary)'
  const status = conv?.status ?? (node ? { state: node.badge.state, note: node.badge.note } : undefined)
  const stCls = status?.state === 'idle' ? 'idle' : status?.state === 'needs-you' ? 'needs-you' : status?.state === 'fixing' || status?.state === 'negotiating' ? 'fixing' : ''
  const stateLabel: Record<string, string> = { idle: '空闲', working: '正在工作', negotiating: '正在商量', 'needs-you': '需要你', fixing: '正在改', done: '做好了', paused: '先停着', queued: '排队中' }
  const fresh = conv?.requirements?.filter((r) => r.fresh).length ?? 0

  async function send() {
    const t = text.trim()
    if (!t || !conv?.canSend) return
    setText('')
    const targetNode = node?.id
    if (!targetNode) return
    const r = await store.send({ type: 'node.talk', payload: { nodeId: targetNode, text: t } })
    if (r.ok && r.echo) setEchoes((e) => [...e, r.echo!])   // 说话跟手：先插进去
  }

  const messages = [...(conv?.messages ?? []), ...echoes.filter((e) => !conv?.messages.some((m) => m.id === e.id))]

  return (
    <aside className="pt-panel" onClick={(e) => e.stopPropagation()}>
      <div className="pt-ph">
        <div className="av" style={{ ['--h' as string]: hue }}>{conv?.title?.charAt(0) ?? '队'}</div>
        <div style={{ minWidth: 0 }}>
          <div className="nm">{conv?.title ?? node?.name ?? '…'}</div>
          <div className="jb">{conv?.subtitle ?? node?.duty ?? ''}</div>
        </div>
        <button type="button" className="x" onClick={() => store.talkTo(null)} aria-label="关掉">✕</button>
      </div>
      {status && (
        <div className={`pt-pstatus ${stCls}`}><i /><span>{stateLabel[status.state] ?? ''}{status.note ? `：${status.note}` : ''}</span></div>
      )}
      <div className="pt-ptabs">
        <button type="button" className={`pt-ptab${tab === 'talk' ? ' on' : ''}`} onClick={() => setTab('talk')}>说话</button>
        <button type="button" className={`pt-ptab${tab === 'req' ? ' on' : ''}`} onClick={() => setTab('req')}>给它的要求{fresh > 0 && <span className="fresh">新 {fresh}</span>}</button>
      </div>
      {tab === 'talk' ? (
        <>
          <div className="pt-pbody" ref={bodyRef}>
            {messages.length === 0 && <div className="pt-empty">点一下就能跟它说话。<br />不知道说什么？下面有三句现成的。</div>}
            {messages.map((m) => (
              m.by === 'system'
                ? <div className="pt-msg sys" key={m.id}>{m.text}</div>
                : <div className={`pt-msg ${m.by === 'user' ? 'u' : 'a'}`} key={m.id} title={hm(m.at)}>{m.text}</div>
            ))}
            {messages.filter((m) => m.change).slice(-1).map((m) => (
              <div className="pt-rec" key={`r${m.id}`}><span>{m.change!.note}</span><b onClick={() => store.undo(m.change!.id)}>撤销</b></div>
            ))}
          </div>
          <div className="pt-pin">
            <div className="pt-chips">
              {(conv?.quickReplies ?? []).map((q) => (
                <button type="button" className="pt-chip" key={q} onClick={() => setText(q)}>{q}</button>
              ))}
            </div>
            <div className={`box${text ? ' focus' : ''}`}>
              <textarea
                value={text}
                placeholder="跟它说点什么…"
                rows={1}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }}
              />
              <button type="button" className="pt-btn" disabled={!conv?.canSend || !text.trim()} onClick={() => void send()}>发送</button>
            </div>
          </div>
        </>
      ) : (
        <div className="pt-pbody">
          {(conv?.requirements ?? []).length === 0 && <div className="pt-empty">还没有要求。跟它说一句，它记住了会出现在这里。</div>}
          {(conv?.requirements ?? []).map((r: RequirementView, i: number) => (
            <div className="pt-req" key={i}><span className="n">{i + 1}</span><span className="tx">{r.text}{r.fresh ? <span className="fresh" style={{ marginLeft: 6, fontSize: 11, color: 'var(--dsw-alias-state-business-primary)' }}>刚刚加的</span> : null}</span>
              <button type="button" className="rm" onClick={() => void store.send({ type: 'node.setRequirements', payload: { nodeId: node!.id, texts: [r.text], mode: 'remove' } })}>删掉</button></div>
          ))}
          <div className="pt-note-hint">这些都是它记住的要求，全是人话句子，随手能改。</div>
        </div>
      )}
    </aside>
  )
}
