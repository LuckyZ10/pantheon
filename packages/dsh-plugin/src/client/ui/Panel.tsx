/**
 * 对话面板：图纸页右边那一条，我们自己画的（契约总则 8），样子照宿主右侧栏。
 * 只和 PantheonClient 说话。
 *
 * 照契约 §12.2 的规矩：
 *   - 读到的和推送来的 messages 都是“最近最多 50 条的快照”，不是完整历史。
 *     界面按 Message.id 合并：更早翻出来的页留在上面，快照只替换它覆盖的那一段。
 *   - 说话跟手：回执的 echo 先插进去；**只在同一个 id 出现在真实快照里**时才移除回显，
 *     不是随便来一条推送就全清（否则先到的推送会把还没进快照的回显抹掉）。
 *   - more 为真时给“更早的话”，用 beforeMessageId 往前翻，翻出来的合并进去。
 *   - 换了说话对象：旧的请求、旧的回执、旧的推送都不能落进新面板（按会话令牌过滤）。
 *   - 读失败、发失败都要让人知道；发失败时输入保留，不自动重发。
 *   - 队长的 node / captain 两种入口是同一个人（见 ui/speaker.ts）。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Conversation, ConversationTarget, Message, NodeState, RequirementView } from 'pantheon-contract'
import type { SheetStore } from './store.ts'
import { hm } from './store.ts'
import { accentVar } from './project.ts'
import { displayText, resolveSpeaker } from './speaker.ts'

type Target = NonNullable<ConversationTarget>
type Status = { state: NodeState; note: string }

/** 按编号合并两段消息：以 after 为准更新已有的，保留 before 里更早的、after 没覆盖的 */
function mergeMessages(before: Message[], after: Message[]): Message[] {
  const out = new Map<string, Message>()
  for (const m of before) out.set(m.id, m)
  for (const m of after) out.set(m.id, m)
  return [...out.values()]
}

const STATE_LABEL: Record<string, string> = { idle: '空闲', working: '正在工作', negotiating: '正在商量', 'needs-you': '需要你', fixing: '正在改', done: '做好了', paused: '先停着', queued: '排队中' }

export function Panel({ store, target }: { store: SheetStore; target: Target }) {
  const sheetId = store.current?.sheet.id
  const speakerId = store.current ? resolveSpeaker(store.current, target) : null
  // 会话令牌：换了图纸或换了人，旧的一切都作废。captain 入口没有 id，用 kind 代替
  const token = `${sheetId ?? ''}|${target.kind}|${'id' in target ? target.id : ''}`

  const [conv, setConv] = useState<Conversation | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [tab, setTab] = useState<'talk' | 'req'>('talk')
  const [echoes, setEchoes] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [sending, setSending] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  // 认推送时要拿快照的会话编号（见 samePerson）
  const convRef = useRef(conv)
  convRef.current = conv
  const tokenRef = useRef(token)
  tokenRef.current = token
  const alive = () => tokenRef.current === token

  // 换了说话对象：重拉
  useEffect(() => {
    setConv(null); setStatus(null); setTab('talk'); setEchoes([]); setText(''); setError('')
    if (!sheetId) return
    let live = true
    store.client.getConversation(sheetId, target)
      .then((c) => { if (live) { setConv(c); setStatus(c.status ?? null) } })
      .catch(() => { if (live) setError('这段对话暂时读不出来，过一会儿再点一次') })
    return () => { live = false }
  }, [token])

  // 推送：只收给同一个人的；按编号合并；回显只在同编号进了快照时才去掉
  useEffect(() => {
    if (!sheetId) return
    return store.client.subscribe((p) => {
      if (p.kind !== 'conversation' || p.sheetId !== sheetId) return
      const view = store.current
      if (!view || !samePerson(view, target, p.target, convRef.current?.conversationId, p.conversationId)) return
      setConv((c) => (c ? { ...c, messages: mergeMessages(c.messages, p.messages), requirements: p.requirements ?? c.requirements } : c))
      setStatus((s) => {
        if (p.status === undefined) return s
        // 状态和说明一起换：空字符串 = 清空说明；没带说明就沿用上一句
        return { state: p.status, note: p.statusNote !== undefined ? p.statusNote : s?.state === p.status ? s.note : '' }
      })
      setEchoes((e) => e.filter((m) => !p.messages.some((x) => x.id === m.id)))
    })
  }, [token])

  // 卡片角标是这台机器此刻看到的状态：没有推送说明时，以它为准（不让面板说“空闲”而卡片在忙）
  const node = store.current?.nodes.find((n) => n.id === speakerId)
  const shownStatus: Status | null = status ?? (node ? { state: node.badge.state, note: node.badge.note } : null)

  // 滚动的两条规矩，都是“跟人走，不拽人”：
  //   1. 只有“人正停在最新那句”时，新来的话才把视图带下去。人往上翻的时候不来拽——
  //      否则每来一句就被拽回最底下，更早的话永远看不成。
  //   2. “看更早的话”读回来后停在最早那句上（人要的就是看它），不是停在原地，更不是跳回最底下。
  const followRef = useRef(true)
  const toTopRef = useRef(false)
  const onBodyScroll = () => {
    const b = bodyRef.current
    if (b) followRef.current = b.scrollHeight - b.scrollTop - b.clientHeight < 48
  }
  const newestId = conv?.messages.length ? conv.messages[conv.messages.length - 1].id : undefined
  useEffect(() => {
    const b = bodyRef.current
    if (b && followRef.current) b.scrollTo({ top: b.scrollHeight })
  }, [newestId, echoes.length])
  useLayoutEffect(() => {
    const b = bodyRef.current
    if (b && toTopRef.current) { b.scrollTop = 0; toTopRef.current = false }
  }, [conv?.messages.length])

  async function loadMore() {
    if (!sheetId || !conv?.more || loadingMore) return
    const oldest = conv.messages[0]
    if (!oldest) return
    setLoadingMore(true)
    try {
      const page = await store.client.getConversation(sheetId, target, oldest.id)
      if (!alive()) return
      if (page.messages.length) toTopRef.current = true
      followRef.current = false
      setConv((c) => (c ? { ...c, messages: mergeMessages(page.messages, c.messages), more: page.more } : c))
    } catch {
      if (alive()) setError('更早的话暂时读不出来，过一会儿再点一次')
    } finally {
      if (alive()) setLoadingMore(false)
    }
  }

  const canTalk = conv?.canSend === true && node?.can.talk !== false

  async function send() {
    const t = text.trim()
    if (!t || !canTalk || sending) return
    if (!speakerId) { setError('找不到这位队员了，回到总目录再点一次'); return }
    setSending(true); setError('')
    followRef.current = true                // 人刚说了话，视图回到最底下，让自己那句和它的回答都在眼前
    const myToken = token
    try {
      const r = await store.send({ type: 'node.talk', payload: { nodeId: speakerId, text: t } })
      if (!alive()) return
      if (r.ok) {
        setText('')                       // 成功才清输入
        if (r.echo) setEchoes((e) => [...e, r.echo!])
      } else {
        // 失败：输入留着，不自动重发（契约 §12.1 / 对账单“失败与重试”）
        setError(r.error.whatYouCanDo ? `${r.error.message} · ${r.error.whatYouCanDo}` : r.error.message)
      }
    } catch {
      if (alive()) setError('这句话没发出去，输入还在，可以再发一次')
    } finally {
      if (tokenRef.current === myToken) setSending(false)
    }
  }

  const hue = node ? `var(${accentVar(node.accent)})` : 'var(--dsw-alias-state-business-primary)'
  const stCls = !shownStatus ? '' : shownStatus.state === 'idle' ? 'idle' : shownStatus.state === 'needs-you' ? 'needs-you' : shownStatus.state === 'fixing' || shownStatus.state === 'negotiating' ? 'fixing' : ''
  const fresh = conv?.requirements?.filter((r) => r.fresh).length ?? 0
  const messages = [...(conv?.messages ?? []), ...echoes.filter((e) => !conv?.messages.some((m) => m.id === e.id))]

  return (
    <aside className="pt-panel" onClick={(e) => e.stopPropagation()}>
      <div className="pt-ph">
        <div className="av" style={{ ['--h' as string]: hue }}>{conv?.title?.charAt(0) ?? node?.name?.charAt(0) ?? '队'}</div>
        <div style={{ minWidth: 0 }}>
          <div className="nm">{conv?.title ?? node?.name ?? '…'}</div>
          <div className="jb">{conv?.subtitle ?? node?.duty ?? ''}</div>
        </div>
        <button type="button" className="x" onClick={() => store.talkTo(null)} aria-label="关掉">✕</button>
      </div>
      {shownStatus && (
        <div className={`pt-pstatus ${stCls}`}><i /><span>{STATE_LABEL[shownStatus.state] ?? ''}{shownStatus.note ? `：${shownStatus.note}` : ''}</span></div>
      )}
      <div className="pt-ptabs">
        <button type="button" className={`pt-ptab${tab === 'talk' ? ' on' : ''}`} onClick={() => setTab('talk')}>说话</button>
        <button type="button" className={`pt-ptab${tab === 'req' ? ' on' : ''}`} onClick={() => setTab('req')}>给它的要求{fresh > 0 && <span className="fresh">新 {fresh}</span>}</button>
      </div>
      {tab === 'talk' ? (
        <>
          <div className="pt-pbody" ref={bodyRef} onScroll={onBodyScroll}>
            {conv?.more && (
              <button type="button" className="pt-older" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? '正在读…' : '看更早的话'}
              </button>
            )}
            {canTalk && messages.length === 0 && !error && <div className="pt-empty">点一下就能跟它说话。<br />不知道说什么？下面有三句现成的。</div>}
            {messages.map((m) => (
              m.by === 'system'
                ? <div className="pt-msg sys" key={m.id}>{displayText(m.text)}</div>
                : <div className={`pt-msg ${m.by === 'user' ? 'u' : 'a'}`} key={m.id} title={hm(m.at)}>{displayText(m.text)}</div>
            ))}
            {messages.filter((m) => m.change).slice(-1).map((m) => (
              <div className="pt-rec" key={`r${m.id}`}><span>{m.change!.note}</span><b onClick={() => store.undo(m.change!.id)}>撤销</b></div>
            ))}
          </div>
          {(error || canTalk) && <div className="pt-pin">
            {error && <div className="pt-perr" role="alert">{error}<button type="button" onClick={() => setError('')}>知道了</button></div>}
            {canTalk && (
              <>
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
                  <button type="button" className="pt-btn" disabled={!text.trim() || sending} onClick={() => void send()}>{sending ? '发送中' : '发送'}</button>
                </div>
              </>
            )}
          </div>}
        </>
      ) : (
        <div className="pt-pbody">
          {(conv?.requirements ?? []).length === 0 && <div className="pt-empty">还没有要求。跟它说一句，它记住了会出现在这里。</div>}
          {(conv?.requirements ?? []).map((r: RequirementView, i: number) => (
            <div className="pt-req" key={i}><span className="n">{i + 1}</span><span className="tx">{r.text}{r.fresh ? <span className="fresh" style={{ marginLeft: 6, fontSize: 11, color: 'var(--dsw-alias-state-business-primary)' }}>刚刚加的</span> : null}</span>
              <button type="button" className="rm" onClick={() => void store.send({ type: 'node.setRequirements', payload: { nodeId: speakerId!, texts: [r.text], mode: 'remove' } })}>删掉</button></div>
          ))}
          <div className="pt-note-hint">这些都是它记住的要求，全是人话句子，随手能改。</div>
        </div>
      )}
    </aside>
  )
}

/**
 * 推送的目标和面板的目标是不是同一个人。
 * 两条路，任一条成立就算：
 *   - 按队员编号：两个目标在这张图纸里指到同一位（有圈主的圈、队长、队员）；
 *   - 按会话编号（契约 §12.5）：后台说这段推送就属于面板打开的这段真实会话。
 *     没有圈主的圈由母体队长代答（§12.4），他不在项目图纸上，按编号认不到，只能走这条。
 */
function samePerson(
  view: NonNullable<SheetStore['current']>,
  panel: Target,
  push: ConversationTarget,
  panelConversationId?: string,
  pushConversationId?: string,
): boolean {
  if (panelConversationId !== undefined && pushConversationId !== undefined && panelConversationId === pushConversationId) return true
  const a = resolveSpeaker(view, panel)
  const b = resolveSpeaker(view, push)
  return a !== null && a === b
}
