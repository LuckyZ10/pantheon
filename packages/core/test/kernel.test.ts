/**
 * 内核的测试：不碰 DSH。给它一个内存储物柜、一个假的队员口子，看它记得对不对、撤得回不回、说的话是不是人话。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Kernel, createMemoryStore, refOf, say, type AgentPort, type AgentRefusal, type ConversationMessage, type NodeRef, type TeamSpec } from '../src/index.ts'
import type { Push, SheetSummary, SheetView } from '../../contract/src/index.ts'
import type { ClockPort, Marker } from '../src/ports.ts'
import { SHEET_STATUS_LABEL } from '../src/plain.ts'
import type { SheetRecord, TaskRecord } from '../src/model.ts'

/** 假的队员口子：记住送来的每句话，想让它回话就回话。 */
function fakeAgents() {
  const sent: Array<{ node: NodeRef; text: string; marker: Marker }> = []
  const messageListeners = new Set<(sessionId: string, message: ConversationMessage) => void>()
  const statusListeners = new Set<(sessionId: string, status: { live: boolean; running: boolean }) => void>()
  const errorListeners = new Set<(sessionId: string, problem: string, refusal?: AgentRefusal) => void>()
  const readyListeners = new Set<(sessionId: string) => void>()
  const spoken = new Map<string, ConversationMessage[]>()
  let seq = 0
  const running = new Set<string>()
  const inbox = new Map<string, number>()
  // 方法参数显式标类型：这个假口子有自己加的字段（sent / inbox / …），
  // 用 satisfies 或交叉类型都推不出接口方法的参数类型（前者拦多余属性，后者不反向推）。
  // 老实标最清楚，也让这个文件真正受类型检查——以前它不在检查范围里，全是隐式 any。
  const self = {
    sent,
    running,
    inbox,
    failNextSend: undefined as Error | undefined,
    reply(sessionId: string, text: string) {
      const message = { id: `m${++seq}`, by: 'node' as const, text, at: new Date().toISOString(), seq }
      spoken.set(sessionId, [...(spoken.get(sessionId) ?? []), message])
      for (const l of messageListeners) l(sessionId, message)
    },
    /** 宿主报这位队员出错了。`refusal` 有 = 没有 AI 可用那一路（适配层给的是定稿的整句）。 */
    fail(sessionId: string, problem: string, refusal?: AgentRefusal) {
      for (const l of errorListeners) l(sessionId, problem, refusal)
    },
    /** 适配层把这位冷着的队员叫活了（onReady）。 */
    ready(sessionId: string) {
      for (const l of readyListeners) l(sessionId)
    },
    setStatus(sessionId: string, value: boolean) {
      if (value) running.add(sessionId); else running.delete(sessionId)
      for (const l of statusListeners) l(sessionId, { live: true, running: value })
    },
    seedHistory(sessionId: string, count: number) {
      spoken.set(sessionId, Array.from({ length: count }, (_, i) => ({ id: `h${i}`, by: 'node' as const, text: `历史 ${i}`, at: new Date(1_700_000_000_000 + i * 1000).toISOString(), seq: i })))
    },
    async send(node: NodeRef, text: string, marker: Marker) {
      if (self.failNextSend !== undefined) { const error = self.failNextSend; self.failNextSend = undefined; throw error }
      sent.push({ node, text, marker })
      const id = `u${++seq}`
      spoken.set(node.sessionId ?? '', [...(spoken.get(node.sessionId ?? '') ?? []), { id, by: 'user', text, at: new Date().toISOString(), seq }])
      return { messageId: id }
    },
    status(node: NodeRef) { return { live: node.sessionId !== undefined, running: node.sessionId !== undefined && running.has(node.sessionId) } },
    inboxSize(node: NodeRef) { return node.sessionId === undefined ? undefined : (inbox.get(node.sessionId) ?? 0) },
    async conversation(node: NodeRef, opts?: { limit?: number; beforeSeq?: number }) {
      const all = (spoken.get(node.sessionId ?? '') ?? []).filter((m) => opts?.beforeSeq === undefined || (m.seq ?? 0) < opts.beforeSeq)
      return all.slice(-(opts?.limit ?? 50))
    },
    events: {
      onMessage(listener: (sessionId: string, message: ConversationMessage) => void) { messageListeners.add(listener); return () => messageListeners.delete(listener) },
      onStatus(listener: (sessionId: string, status: { live: boolean; running: boolean }) => void) { statusListeners.add(listener); return () => statusListeners.delete(listener) },
      onError(listener: (sessionId: string, problem: string, refusal?: AgentRefusal) => void) { errorListeners.add(listener); return () => errorListeners.delete(listener) },
      onReady(listener: (sessionId: string) => void) { readyListeners.add(listener); return () => readyListeners.delete(listener) },
    },
    async availableTools() { return ['fs.read', 'fs.write', 'web.search'] },
    async listSkills() { return [{ id: 'dsh-doc', name: 'dsh-doc', description: ' Harness docs' }] },
    async spawn(node: NodeRef) { const sessionId = `s-${node.nodeId}`; spoken.set(sessionId, []); return { sessionId } },
  }
  // 最后核一遍：这个假口子确实守约（方法齐、签名对），但不被削成 AgentPort。
  self satisfies AgentPort
  return self
}

const SPEC: TeamSpec = {
  id: 'demo',
  name: '做 PPT',
  purpose: '做一份汇报用的 PPT',
  captain: { name: '队长', duty: '带队伍', charter: '你是队长。', bounds: '' },
  members: [
    { name: '甲', duty: '管资料', charter: '你是甲。', bounds: '' },
    { name: '乙', duty: '出图', charter: '你是乙。', bounds: '' },
  ],
}

/** 收推送的小本子。 */
interface Collector {
  pushes: Push[]
  on(p: Push): void
  of<K extends Push['kind']>(kind: K): Array<Extract<Push, { kind: K }>>
}
function collector(): Collector {
  const pushes: Push[] = []
  const collector: Collector = {
    pushes,
    on: (p) => { pushes.push(p) },
    // 类型谓词写成 Extract<Push, { kind: typeof kind }>：K 是 of 的类型参数，
    // 在箭头函数体里拿不到名字，但 typeof kind 在运行时和它指同一个值。
    of: (kind) => pushes.filter((p): p is Extract<Push, { kind: typeof kind }> => p.kind === kind),
  }
  return collector
}

async function startedTeam(options: { store?: ReturnType<typeof createMemoryStore>; agents?: ReturnType<typeof fakeAgents> } = {}) {
  const store = options.store ?? createMemoryStore()
  const agents = options.agents ?? fakeAgents()
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: (m) => console.warn(m), error: (m) => console.error(m) } })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const team = kernel.teamOf('demo')!
  await kernel.attachSession(team.captain!.id, 's-captain')
  for (const member of team.members) await kernel.attachSession(member.id, `s-${member.id}`)
  await kernel.sealCaptain('demo')
  const got = collector()
  kernel.subscribe(got.on)
  return { kernel, store, agents, got, captain: team.captain!, members: team.members }
}

const SAFE_KEY = /^[a-zA-Z0-9_-]+$/

test('启动：母体建好、游标归零；所有键都能当文件名', async () => {
  const store = createMemoryStore()
  const kernel = new Kernel({ store, agents: fakeAgents() })
  await kernel.start()
  assert.equal(store.sheets.get('mother')?.name, '万神殿')
  assert.equal(store.meta.get('cursor')?.kind, 'cursor')
  assert.ok(store.mother.size >= 4 + 13 + 1, `mother records: ${store.mother.size}`)
  const sheets = await kernel.read('listSheets', {}) as Array<{ id: string; isMother: boolean }>
  assert.deepEqual(sheets.map((s) => s.id), ['mother'])
  assert.equal(sheets[0]?.isMother, true)
  const mother = await kernel.read('getMother', {}) as { domains: unknown[]; skills: unknown[]; lessons: unknown[] }
  assert.equal(mother.domains.length, 4)
  assert.equal(mother.skills.length, 1)
  assert.equal(mother.lessons.length, 0)
  for (const table of ['sheets', 'nodes', 'edges', 'domains', 'annotations', 'negotiations', 'changes', 'mother', 'meta'] as const) {
    for (const key of store[table].keys()) assert.match(key, SAFE_KEY, `${table} key ${key} is not path-safe`)
  }
})

test('搬家：队长先出生、队员一位一位、圈和连线都在，图上的字是人话', async () => {
  const { kernel, store } = await startedTeam()
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.sheet.name, '做 PPT')
  assert.equal(view.sheet.assembling, false)
  assert.equal(view.nodes.length, 3)
  assert.equal(view.inherited.length, 3)
  assert.equal(view.inherited.every((d) => d.locked), true)
  assert.equal(view.captain.id, 'demo-captain')
  assert.deepEqual(view.captain.members.map((id) => store.nodes.get(id)?.name), ['甲', '乙'])
  assert.equal(view.edges.length, 2)
  assert.equal(view.edges[0]?.label, '把「队长」交来的任务单，交给「甲」')
  assert.equal(view.edges[0]?.can.disconnect, true)
  assert.equal(view.statusLine, '一切正常 · 3 位队员等着接活 · 继承 3 个圈')
  assert.equal(view.sheet.status, 'idle')
  assert.equal(view.undo.available, false)
  // 界面给的编号一个都不是斜杠、冒号。
  for (const id of [...view.nodes.map((n) => n.id), ...view.edges.map((e) => e.id), view.captain.id, ...view.inherited.map((d) => d.id)]) assert.match(id, SAFE_KEY)
  // 重复搬一次是空操作。
  await kernel.importTeam(SPEC)
  assert.equal(store.sheets.get('demo')?.version, view.sheet.version)
})

test('跟队员说话：话先送到、才记账；回执带着这句话；界面收到整份图纸和对话', async () => {
  const { kernel, agents, got, members } = await startedTeam()
  const jia = members[0]!
  const receipt = await kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'node.talk', payload: { nodeId: jia.id, text: '资料整理到哪一步了？' } })
  assert.equal(receipt.ok, true)
  if (!receipt.ok) return
  assert.equal(agents.sent.length, 1)
  assert.equal(agents.sent[0]?.text, '[对话] 资料整理到哪一步了？')
  assert.equal(agents.sent[0]?.node.nodeId, jia.id)
  assert.equal(receipt.echo?.by, 'user')
  assert.equal(receipt.echo?.id, agents.sent[0] ? (await agents.conversation(agents.sent[0].node))[0]?.id : undefined)
  assert.equal(receipt.note, '跟「甲」说了一句话')
  assert.equal(got.of('sheet.changed').length, 1)
  assert.equal(got.of('conversation').at(-1)?.messages.at(-1)?.text, '资料整理到哪一步了？')
  // 话送不到：不记账，如实回。
  agents.failNextSend = new Error('boom')
  const failed = await kernel.command({ commandId: 'c2', sheetId: 'demo', type: 'node.talk', payload: { nodeId: jia.id, text: '在吗' } })
  assert.equal(failed.ok, false)
  const log = await kernel.read('getLog', { sheetId: 'demo' }) as Array<{ text: string; kind: string }>
  assert.equal(log.filter((l) => l.text.includes('说了一句话')).length, 1)
  // 它回话了：界面看到它的回话，过程记录里多一行“甲回了一句话”。
  agents.reply('s-' + jia.id, '整理到第 3 页了。')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(got.of('conversation').at(-1)?.messages.at(-1)?.text, '整理到第 3 页了。')
  const conversation = await kernel.read('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'node', id: jia.id }) }) as { conversationId: string; title: string; status?: { state: string; note: string }; messages: Array<{ by: string; text: string }>; canSend: boolean }
  assert.equal(conversation.title, '甲')
  assert.equal(conversation.canSend, true)
  // 读取快照的状态是对象形（§12.2），会话身份是这位队员的真实会话（§12.5）。
  assert.deepEqual(conversation.status, { state: 'idle', note: '等着接活' })
  assert.equal(conversation.conversationId, `s-${jia.id}`)
  assert.deepEqual(conversation.messages.map((m) => [m.by, m.text]), [['user', '资料整理到哪一步了？'], ['node', '整理到第 3 页了。']])
})

test('批注：贴上去就送到队员手里；它接了、改好了，图上一步一步跟着变', async () => {
  const { kernel, agents, got, members } = await startedTeam()
  const yi = members[1]!
  const receipt = await kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'annotation.create', payload: { anchor: { kind: 'node', id: yi.id, label: '随便界面写什么' }, text: '第 3 页字太多' } })
  assert.equal(receipt.ok, true)
  if (!receipt.ok) return
  assert.equal(receipt.note, '已贴上批注：贴在「乙」上')
  assert.match(agents.sent.at(-1)?.text ?? '', /^\[批注 #a-[0-9a-f]+\] 第 3 页字太多$/)
  assert.equal(agents.sent.at(-1)?.node.nodeId, yi.id)
  const toast = got.of('toast').at(-1)
  assert.equal(toast?.text, '已贴上批注')
  assert.equal(toast?.undoable, true)
  assert.equal(got.of('sheet.changed').at(-1)?.changes[0]?.note, '已贴上批注：贴在「乙」上')
  let view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.annotations.length, 1)
  assert.equal(view.annotations[0]?.status, 'pending')
  assert.equal(view.annotations[0]?.statusLabel, '待看')
  assert.equal(view.annotations[0]?.anchor.label, '「乙」')
  assert.equal(view.undo.available, true)
  assert.match(view.undo.label, /^撤销：已贴上批注/)
  // 它回一句“收到”：在改。
  const annotationId = view.annotations[0]!.id
  await kernel.ackAnnotation('s-' + yi.id, annotationId, '收到，我重排一下，两分钟。')
  view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.annotations[0]?.status, 'fixing')
  assert.equal(view.annotations[0]?.replies[0]?.byName, '乙')
  assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'fixing')
  assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.note, '正在照批注改：第 3 页字太多')
  assert.equal(view.sheet.status, 'working')
  assert.equal(view.statusLine, '1 位队员正在工作 · 2 位队员等着接活 · 继承 3 个圈')
  // 改好了。
  await kernel.resolveAnnotation('s-' + yi.id, annotationId, '第 3 页重排了，字减了一半。')
  view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.annotations[0]?.status, 'done')
  assert.equal(view.annotations[0]?.fix, '第 3 页重排了，字减了一半。')
  assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'idle')
  assert.equal(view.sheet.status, 'idle')
})

test('先断开：活攒在线上一样不丢；接回：攒着的活交到下游手里', async () => {
  const { kernel, agents, got, captain, members } = await startedTeam()
  const yi = members[1]!
  const view0 = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  const edge = view0.edges.find((e) => e.to === yi.id)!
  const before = agents.sent.length
  const cut = await kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'edge.disconnect', payload: { edgeId: edge.id } })
  assert.equal(cut.ok, true)
  if (!cut.ok) return
  assert.equal(cut.note, '先断开了：「队长」→「乙」')
  assert.equal(got.of('toast').at(-1)?.text, '先断开了：「队长」→「乙」')
  let view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.edges.find((e) => e.id === edge.id)?.state, 'disconnected')
  assert.equal(view.edges.find((e) => e.id === edge.id)?.can.reconnect, true)
  assert.equal(view.edges.find((e) => e.id === edge.id)?.can.disconnect, false)
  // 队长照常交活：攒着。
  const handed = await kernel.handOver('s-captain', edge.id, { key: 'p3', what: '第 3 页的图', detail: '深色' })
  assert.equal(handed.hoarded, true)
  view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.edges.find((e) => e.id === edge.id)?.hoarded, 1)
  assert.equal(view.nodes.find((n) => n.id === captain.id)?.hoarding, 1)
  assert.match(view.nodes.find((n) => n.id === captain.id)?.hoardSummary ?? '', /1 件：第 3 页的图/)
  assert.equal(view.nodes.find((n) => n.id === yi.id)?.badge.state, 'queued')
  assert.equal(agents.sent.length, before, 'nothing is delivered while the line is disconnected')
  // 再断一次：它没接着，不用断。
  const again = await kernel.command({ commandId: 'c2', sheetId: 'demo', type: 'edge.disconnect', payload: { edgeId: edge.id } })
  assert.equal(again.ok, false)
  // 接回：攒着的活交过去。
  const back = await kernel.command({ commandId: 'c3', sheetId: 'demo', type: 'edge.reconnect', payload: { edgeId: edge.id } })
  assert.equal(back.ok, true)
  if (!back.ok) return
  assert.equal(back.note, '已接回：「队长」→「乙」 · 攒着的 1 件活交过去了')
  assert.equal(agents.sent.at(-1)?.node.nodeId, yi.id)
  assert.match(agents.sent.at(-1)?.text ?? '', /^\[交来\] 「队长」交来：第 3 页的图（深色）。约定：写明找谁、做什么、交回什么$/)
  view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.edges.find((e) => e.id === edge.id)?.state, 'connected')
  assert.equal(view.edges.find((e) => e.id === edge.id)?.hoarded, undefined)
  const log = await kernel.read('getLog', { sheetId: 'demo' }) as Array<{ text: string; kind: string }>
  assert.ok(log.some((l) => l.text.includes('攒在线上') && l.kind === 'busy'), log.map((l) => l.text).join(' | '))
  assert.ok(log.some((l) => l.text.includes('交过去了')))
})

test('撤销与重做：历史只往后长；撤了能重来；后面有大改就不让撤', async () => {
  const { kernel, store, members } = await startedTeam()
  const yi = members[1]!
  const view0 = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  const edge = view0.edges.find((e) => e.to === yi.id)!
  const changesBefore = store.changes.size
  const cut = await kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'edge.disconnect', payload: { edgeId: edge.id } })
  assert.equal(cut.ok, true)
  if (!cut.ok) return
  const versionAfterCut = store.sheets.get('demo')?.version
  const undo = await kernel.command({ commandId: 'c2', sheetId: 'demo', type: 'undo', payload: {} })
  assert.equal(undo.ok, true)
  if (!undo.ok) return
  assert.match(undo.note, /^撤销了：先断开了/)
  assert.equal(store.edges.get(edge.id)?.state, 'connected')
  assert.equal(store.sheets.get('demo')?.version, versionAfterCut! + 1, 'an undo is itself a major change')
  assert.equal(store.changes.get(cut.changeId)?.supersededBy, undo.changeId)
  const redo = await kernel.command({ commandId: 'c3', sheetId: 'demo', type: 'redo', payload: {} })
  assert.equal(redo.ok, true)
  assert.match(redo.note, /^恢复了：先断开了/)
  assert.equal(store.edges.get(edge.id)?.state, 'disconnected')
  // 带编号撤一条前面的大改：后面已经有别的大改，不让撤。
  const later = await kernel.command({ commandId: 'c4', sheetId: 'demo', type: 'edge.connect', payload: { from: members[0]!.id, to: yi.id, what: '资料' } })
  assert.equal(later.ok, true)
  const conflict = await kernel.command({ commandId: 'c5', sheetId: 'demo', type: 'undo', payload: { changeId: cut.changeId } })
  assert.equal(conflict.ok, false)
  if (conflict.ok) return
  assert.equal(conflict.error.code, 'conflict')
  assert.equal(conflict.error.message, '后来又改过了，撤不了这一条')
  // 历史一笔没少，每一笔都标了做完。
  assert.ok(store.changes.size > changesBefore)
  for (const [, change] of store.changes.entries()) assert.equal(change.applied, true, change.id)
  // 版本清单：一条大改一刻。
  const versions = await kernel.read('listVersions', { sheetId: 'demo' }) as Array<{ version: number; note: string }>
  assert.deepEqual(versions.map((v) => v.version), versions.map((_, i) => i + 1))
})

test('连线：不能连自己、不成圈、不重复；撤了线，线没了又回来', async () => {
  const { kernel, members } = await startedTeam()
  const [jia, yi] = members as [typeof members[0], typeof members[1]]
  const self = await kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'edge.connect', payload: { from: jia.id, to: jia.id, what: 'x' } })
  assert.equal(self.ok, false)
  if (self.ok) return
  assert.equal(self.error.code, 'not-connected')
  assert.equal(self.error.message, '这样连不上：不能连到自己')
  const cycle = await kernel.command({ commandId: 'c2', sheetId: 'demo', type: 'edge.connect', payload: { from: yi.id, to: jia.id, what: 'x' } })
  assert.equal(cycle.ok, true)
  const ring = await kernel.command({ commandId: 'c3', sheetId: 'demo', type: 'edge.connect', payload: { from: jia.id, to: yi.id, what: 'y' } })
  assert.equal(ring.ok, false)
  if (ring.ok) return
  assert.equal(ring.error.message, '这样连不上：会绕成一个圈')
  const again = await kernel.command({ commandId: 'c4', sheetId: 'demo', type: 'edge.connect', payload: { from: yi.id, to: jia.id, what: 'z' } })
  assert.equal(again.ok, false)
  if (again.ok) return
  assert.equal(again.error.code, 'conflict')
  const removed = await kernel.command({ commandId: 'c5', sheetId: 'demo', type: 'edge.remove', payload: { edgeId: cycle.changeId ? (await kernel.read('getSheet', { id: 'demo' }) as SheetView).edges.find((e) => e.from === yi.id && e.to === jia.id)!.id : '' } })
  assert.equal(removed.ok, true)
  assert.match(removed.ok ? removed.note : '', /^拆掉了这根线：「乙」→「甲」$/)
  const back = await kernel.command({ commandId: 'c6', sheetId: 'demo', type: 'undo', payload: {} })
  assert.equal(back.ok, true)
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.ok(view.edges.some((e) => e.from === yi.id && e.to === jia.id))
})

test('没做的命令如实回“还没做好”，不装成功；母体不能直接改', async () => {
  const { kernel, store } = await startedTeam()
  const before = store.changes.size
  // 还没做的命令（恢复到某一刻）：如实说，一个字不记。run.start 已经做好了，它的测试在文件末尾。
  const restore = await kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'restoreTo', payload: { version: 1 } })
  assert.deepEqual(restore, { ok: false, error: { code: 'unknown', message: '这一步还没做好', whatYouCanDo: '过一会儿再试' } })
  const mother = await kernel.command({ commandId: 'c2', sheetId: 'mother', type: 'sheet.rename', payload: { id: 'mother', name: 'x' } })
  assert.equal(mother.ok, false)
  if (mother.ok) return
  assert.equal(mother.error.code, 'locked')
  const nowhere = await kernel.command({ commandId: 'c3', sheetId: 'nope', type: 'sheet.open', payload: { id: 'nope' } })
  assert.equal(nowhere.ok, false)
  assert.equal(store.changes.size, before)
})

test('写到一半崩了：重启后补齐，或者标出来，不许悄悄丢', async () => {
  const store = createMemoryStore()
  const first = await startedTeam({ store })
  const edge = (first.store.edges.keys().next().value as string)
  const cut = await first.kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'edge.disconnect', payload: { edgeId: edge } })
  assert.equal(cut.ok, true)
  if (!cut.ok) return
  first.kernel.dispose()
  // 冒充两种崩法：一笔记了没写；一笔写了没标。
  const [, recorded] = [...store.changes.entries()].at(-1)!
  await store.changes.put(recorded.id, { ...recorded, applied: false })
  await store.edges.put(edge, { ...store.edges.get(edge)!, state: 'connected' })
  const second = new Kernel({ store, agents: first.agents })
  await second.start()
  assert.equal(store.edges.get(edge)?.state, 'disconnected', 'the recorded change is finished on restart')
  assert.equal(store.changes.get(recorded.id)?.applied, true)
  // 写了没标：认出来，标上。
  await store.changes.put(recorded.id, { ...store.changes.get(recorded.id)!, applied: false })
  const third = new Kernel({ store, agents: first.agents })
  await third.start()
  assert.equal(store.changes.get(recorded.id)?.applied, true)
})

test('对话分页：0、49、50、51、121 条与第三页、无效游标都如实', async () => {
  for (const count of [0, 49, 50, 51, 121]) {
    const agents = fakeAgents()
    const store = createMemoryStore()
    const kernel = new Kernel({ store, agents })
    await kernel.start()
    await kernel.importTeam(SPEC)
    const team = kernel.teamOf('demo')!
    const jia = team.members[0]!
    await kernel.attachSession(jia.id, 's-history')
    agents.seedHistory('s-history', count)
    const read = (beforeMessageId?: string) => kernel.read('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'node', id: jia.id }), ...(beforeMessageId === undefined ? {} : { beforeMessageId }) }) as Promise<{ messages: Array<{ id: string }>; more: boolean }>
    const first = await read()
    assert.equal(first.messages.length, Math.min(count, 50), `${count} first page`)
    assert.equal(first.more, count > 50, `${count} more`)
    if (count > 50) {
      const cursor = first.messages[0]!.id
      const second = await read(cursor)
      assert.equal(second.messages.length, Math.min(count - 50, 50), `${count} second page`)
      if (count > 100) {
        const third = await read(second.messages[0]!.id)
        assert.equal(third.messages.length, count - 100, `${count} third page`)
        assert.equal(third.more, false)
      }
    }
    await assert.rejects(read('not-a-real-message'), /翻不到那一页了/)
  }
})

test('队长回话推送：以真实 node 目标发出，同时保留 captain 兼容别名', async () => {
  const { agents, got, captain } = await startedTeam()
  agents.reply('s-captain', '队长回话')
  await new Promise((r) => setTimeout(r, 20))
  const pushes = got.of('conversation').slice(-2)
  assert.deepEqual(pushes.map((p) => p.target), [{ kind: 'node', id: captain.id }, { kind: 'captain' }])
  // 推送里的状态是字符串形（§12.2），会话身份两个别名相同（§12.5）。
  assert.equal(pushes[0]?.status, 'idle')
  assert.equal(typeof pushes[0]?.statusNote, 'string')
  assert.deepEqual(pushes.map((p) => p.conversationId), ['s-captain', 's-captain'])
})

test('商量中继：开场算上半轮，回复计入完整一轮，到预算就升级并停下转发', async () => {
  const { kernel, agents, got, members } = await startedTeam()
  const jia = members[0]!
  const edge = kernel.teamOf('demo')!.members.map((member) => member.id).find((id) => id !== jia.id)
  const fromCaptain = kernel.edgesOf('demo').find((item) => item.to === jia.id)!

  const opened = await kernel.raiseIssue(`s-${jia.id}`, fromCaptain.id, '缺一份数据', '请补数据', 'call-raise')
  const record = () => kernel.negotiationsOf('demo')[0]!
  assert.equal(opened.negotiationId, record().id)
  assert.equal(record().rounds.length, 1)
  assert.deepEqual(record().rounds[0]!.turns.map((turn) => turn.by), [jia.id])
  assert.equal(record().rounds[0]!.turns[0]!.messageId, 'call-raise')
  assert.equal(record().awaitingNodeId, fromCaptain.from)
  assert.equal(record().budget, 5)
  assert.equal(agents.sent.filter((sent) => sent.marker.kind === 'negotiation').length, 1)

  agents.reply('s-captain', `商量 ${record().id}：这版不够，补两份`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(record().rounds.length, 1)
  assert.equal(record().rounds[0]!.turns.length, 2)
  assert.equal(record().awaitingNodeId, jia.id)
  assert.equal(record().status, 'open')
  const forwarded = agents.sent.filter((sent) => sent.node.sessionId === `s-${jia.id}` && sent.text.includes('补两份'))
  assert.equal(forwarded.length, 1)
  assert.equal(got.of('negotiation.turn').at(-1)?.view.round, 1)

  for (let round = 2; round <= 5; round += 1) {
    agents.reply(`s-${jia.id}`, `商量 ${record().id}：第 ${round} 轮我仍要数据`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(record().rounds.length, round)
    agents.reply('s-captain', `商量 ${record().id}：第 ${round} 轮仍不能补`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(record().status, round < 5 ? 'open' : 'escalated')
  }
  assert.equal(record().rounds.every((round) => round.turns.length === 2), true)
  assert.equal(record().awaitingNodeId, undefined)
  assert.equal(agents.sent.filter((sent) => sent.marker.kind === 'negotiation' && sent.node.sessionId === `s-${jia.id}`).length, 4)
  const escalatedNotice = agents.sent.findLast((sent) => sent.node.sessionId === 's-captain' && sent.marker.kind === 'task')
  assert.match(escalatedNotice?.text ?? '', /商量了5轮没谈拢/)
  const turnCount = got.of('negotiation.turn').length
  agents.reply(`s-${jia.id}`, `商量 ${record().id}：再补一句也不该继续转发`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(record().status, 'escalated')
  assert.equal(record().rounds.length, 5)
  assert.equal(got.of('negotiation.turn').length, turnCount)

  const status = await kernel.negotiationStatus('s-captain', record().id)
  assert.deepEqual(status.map((row) => [row['round'], row['budget'], row['status']]), [[5, 5, 'escalated']])
  assert.equal(edge !== undefined, true)
})

test('商量命令：加轮会继续、叫停会停、插话会送达双方', async () => {
  const { kernel, agents, members } = await startedTeam()
  const jia = members[0]!
  const edge = kernel.edgesOf('demo').find((item) => item.to === jia.id)!
  const opened = await kernel.raiseIssue(`s-${jia.id}`, edge.id, '缺一份数据', '请补数据', 'call-raise-commands')
  const record = () => kernel.negotiationsOf('demo')[0]!
  agents.reply('s-captain', `商量 ${opened.negotiationId}：不行`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  for (let round = 2; round <= 5; round += 1) {
    agents.reply(`s-${jia.id}`, `商量 ${opened.negotiationId}：第 ${round} 轮`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    agents.reply('s-captain', `商量 ${opened.negotiationId}：第 ${round} 轮回复`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(record().status, 'escalated')

  const grant = await kernel.command({ commandId: 'grant-1', sheetId: 'demo', type: 'negotiation.grant', payload: { id: opened.negotiationId, rounds: 2 } })
  assert.equal(grant.ok, true)
  assert.equal(record().status, 'open')
  assert.equal(record().budget, 7)
  assert.equal(record().awaitingNodeId, record().openedBy)
  assert.equal(agents.sent.some((sent) => sent.marker.kind === 'negotiation' && sent.text.includes('用户多给了2次商量')), true)

  agents.reply(`s-${jia.id}`, `商量 ${opened.negotiationId}：第 6 轮我仍要数据`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(record().rounds.length, 6)

  const talk = await kernel.command({ commandId: 'talk-1', sheetId: 'demo', type: 'negotiation.talk', payload: { id: opened.negotiationId, text: '先按两份走' } })
  assert.equal(talk.ok, true)
  const notice = agents.sent.filter((sent) => sent.text.includes('先按两份走'))
  assert.equal(notice.length, 2)

  const pause = await kernel.command({ commandId: 'pause-1', sheetId: 'demo', type: 'negotiation.pause', payload: { id: opened.negotiationId } })
  assert.equal(pause.ok, true)
  assert.equal(record().status, 'cancelled')
  assert.equal(record().awaitingNodeId, undefined)
  agents.reply('s-captain', `商量 ${opened.negotiationId}：停后的迟到话`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(record().rounds.length, 6)

  const decide = await kernel.command({ commandId: 'decide-1', sheetId: 'demo', type: 'negotiation.decide', payload: { id: opened.negotiationId, choice: { text: '按两份走' } } })
  assert.equal(decide.ok, false)
})

test('叫停和回话撞车：回话排在叫停后面就丢掉，不把「叫停」写回去', async () => {
  const { kernel, agents, members } = await startedTeam()
  const jia = members[0]!
  const edge = kernel.edgesOf('demo').find((item) => item.to === jia.id)!
  const opened = await kernel.raiseIssue(`s-${jia.id}`, edge.id, '缺一份数据', '请补数据', 'call-raise-race')
  agents.reply('s-captain', `商量 ${opened.negotiationId}：不行`)
  await new Promise((r) => setTimeout(r, 20))
  const record = () => kernel.negotiationsOf('demo')[0]!
  assert.equal(record().awaitingNodeId, jia.id)
  // 叫停的命令先进图纸的队，它的回话跟着到：回话读的时候还是 open，落笔时必须发现已经叫停。
  const pause = kernel.command({ commandId: 'pause-race', sheetId: 'demo', type: 'negotiation.pause', payload: { id: opened.negotiationId } })
  agents.reply(`s-${jia.id}`, `商量 ${opened.negotiationId}：撞车的一句`)
  const receipt = await pause
  assert.equal(receipt.ok, true)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(record().status, 'cancelled')
  assert.equal(record().rounds.length, 1)
  assert.equal(record().rounds.flatMap((round) => round.turns).some((turn) => turn.text.includes('撞车的一句')), false)
})

test('仲裁和用户决定：都把结果写回连线，并且能撤销', async () => {
  const { kernel, agents, members, store } = await startedTeam()
  const jia = members[0]!
  const edge = kernel.edgesOf('demo').find((item) => item.to === jia.id)!
  const initialContract = edge.contract.what
  const opened = await kernel.raiseIssue(`s-${jia.id}`, edge.id, '缺一份数据', '请补数据', 'call-raise-decide')
  agents.reply('s-captain', `商量 ${opened.negotiationId}：这版先补一份`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  for (let round = 2; round <= 5; round += 1) {
    agents.reply(`s-${jia.id}`, `商量 ${opened.negotiationId}：提议 A 第${round}轮`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    agents.reply('s-captain', `商量 ${opened.negotiationId}：提议 B 第${round}轮`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const record = () => store.negotiations.get(opened.negotiationId)!
  assert.equal(record().status, 'escalated')

  const captainDecision = await kernel.decideNegotiation('s-captain', opened.negotiationId, '队长定稿：先交资料清单', '下游必须先知道缺什么')
  assert.equal(store.edges.get(edge.id)?.contract.what, '队长定稿：先交资料清单')
  assert.equal(record().status, 'decided')
  assert.equal(store.changes.get(captainDecision.changeId)?.by.kind, 'node')
  assert.equal((await kernel.read('getSheet', { id: 'demo' }) as SheetView).undo.available, true)

  const undoCaptain = await kernel.command({ commandId: 'undo-captain-decision', sheetId: 'demo', type: 'undo', payload: { changeId: captainDecision.changeId } })
  assert.equal(undoCaptain.ok, true)
  assert.equal(store.edges.get(edge.id)?.contract.what, initialContract)
  assert.equal(record().status, 'escalated')

  const userDecision = await kernel.command({ commandId: 'user-decision', sheetId: 'demo', type: 'negotiation.decide', payload: { id: opened.negotiationId, choice: 'b' } })
  assert.equal(userDecision.ok, true)
  assert.equal(store.edges.get(edge.id)?.contract.what, '提议 A 第5轮')
  assert.equal(record().status, 'decided')
  const undoUser = await kernel.command({ commandId: 'undo-user-decision', sheetId: 'demo', type: 'undo', payload: { changeId: userDecision.changeId } })
  assert.equal(undoUser.ok, true)
  assert.equal(store.edges.get(edge.id)?.contract.what, initialContract)
  assert.equal(record().status, 'escalated')
})





test('队员 agree：默认把最后提议写回连线，且结果可撤销', async () => {
  const { kernel, agents, members, store } = await startedTeam()
  const jia = members[0]!
  const edge = kernel.edgesOf('demo').find((item) => item.to === jia.id)!
  const original = edge.contract.what
  const opened = await kernel.raiseIssue(`s-${jia.id}`, edge.id, '缺一份数据', '请补数据', 'call-raise-agree')
  agents.reply('s-captain', `商量 ${opened.negotiationId}：改成按清单交`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  const agree = await kernel.agree(`s-${jia.id}`, opened.negotiationId, {})
  assert.equal(store.negotiations.get(opened.negotiationId)?.status, 'agreed')
  assert.equal(store.edges.get(edge.id)?.contract.what, '改成按清单交')
  assert.equal(store.edges.get(edge.id)?.contract.changeId, agree.changeId)
  assert.equal(store.negotiations.get(opened.negotiationId)?.outcome?.changeId, agree.changeId)
  const undo = await kernel.command({ commandId: 'undo-agreement', sheetId: 'demo', type: 'undo', payload: { changeId: agree.changeId } })
  assert.equal(undo.ok, true)
  assert.equal(store.negotiations.get(opened.negotiationId)?.status, 'open')
  assert.equal(store.edges.get(edge.id)?.contract.what, original)
})

const PANTHEON_SPEC: TeamSpec = {
  id: 'pantheon',
  name: '万神殿',
  purpose: '看管母体定义的队伍',
  captain: { name: '母体队长', duty: '看管母体定义', charter: '你是母体队长。', bounds: '' },
  members: [{ name: '史官', duty: '记教训', charter: '你是史官。', bounds: '' }],
}

test('圈对话：有圈主找圈主，没有圈主找母体队长；还没就位就如实说，不悄悄改派（§12.4）', async () => {
  const { kernel, agents, got } = await startedTeam()
  // 部署把万神殿队伍搬进来，它的队长是母体队长。
  await kernel.importTeam(PANTHEON_SPEC)
  const pantheon = kernel.teamOf('pantheon')!
  await kernel.attachSession(pantheon.captain!.id, 's-mother-lead')
  for (const member of pantheon.members) await kernel.attachSession(member.id, `s-${member.id}`)
  await kernel.sealCaptain('pantheon')

  // 还没指定母体队长：跟没圈主的圈（继承圈）说话，如实说找不到，不改派给本图队长。
  const denied = await kernel.command({ commandId: 'dt-0', sheetId: 'demo', type: 'domain.talk', payload: { domainId: 'demo-llm', text: '这个月花费怎么样？' } })
  assert.equal(denied.ok, false)
  if (!denied.ok) assert.match(denied.error.message, /暂时找不到负责这项本事的队员/)
  await assert.rejects(
    kernel.read('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'domain', id: 'demo-llm' }) }),
    /暂时找不到负责这项本事的队员/,
  )
  assert.equal(agents.sent.filter((sent) => sent.text.includes('这个月花费怎么样？')).length, 0, '没送到就一句也不发')

  await kernel.designateMotherCaptain(pantheon.captain!.id)
  // 已经指定过：后来的队伍不顶替。
  await kernel.designateMotherCaptain(kernel.teamOf('demo')!.captain!.id)

  // 跟没圈主的圈说话：话送到母体队长那里（它在另一张图纸上），回执带这句话。
  const receipt = await kernel.command({ commandId: 'dt-1', sheetId: 'demo', type: 'domain.talk', payload: { domainId: 'demo-llm', text: '这个月花费怎么样？' } })
  assert.equal(receipt.ok, true)
  if (receipt.ok) assert.equal(receipt.echo?.text, '这个月花费怎么样？')
  const delivered = agents.sent.at(-1)!
  assert.equal(delivered.node.nodeId, pantheon.captain!.id)
  assert.equal(delivered.text, '[对话] 这个月花费怎么样？')

  // 圈入口读到的是母体队长的真实会话；和万神殿图纸上的队长入口是同一段（conversationId 相同）。
  type Convo = { conversationId: string; title: string; subtitle: string; status?: { state: string; note: string }; messages: Array<{ by: string; text: string }>; canSend: boolean }
  const viaDomain = await kernel.read('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'domain', id: 'demo-llm' }) }) as Convo
  const viaCaptain = await kernel.read('getConversation', { sheetId: 'pantheon', target: JSON.stringify({ kind: 'captain' }) }) as Convo
  assert.equal(viaDomain.conversationId, 's-mother-lead')
  assert.equal(viaCaptain.conversationId, 's-mother-lead')
  assert.equal(viaDomain.title, '大模型管理')
  assert.equal(viaDomain.subtitle, '看管母体定义')
  assert.deepEqual(viaDomain.status, { state: 'idle', note: '等着接活' })
  assert.equal(viaDomain.canSend, true)
  assert.deepEqual(viaDomain.messages.map((m) => [m.by, m.text]), [['user', '这个月花费怎么样？']])

  // 母体队长回话：推送目标是真实接话人（队长别名照旧兼容），conversationId 让圈入口的面板认得出是自己的会话。
  agents.reply('s-mother-lead', '这个月花了 3 块 2。')
  await new Promise((r) => setTimeout(r, 20))
  const pushes = got.of('conversation').slice(-2)
  assert.deepEqual(pushes.map((p) => p.target), [{ kind: 'node', id: pantheon.captain!.id }, { kind: 'captain' }])
  assert.deepEqual(pushes.map((p) => p.conversationId), ['s-mother-lead', 's-mother-lead'])
  assert.equal(pushes[0]?.messages.at(-1)?.text, '这个月花了 3 块 2。')

  // 有圈主的圈：找圈主（队长圈的主人是本图队长），不找母体队长。
  const owned = await kernel.command({ commandId: 'dt-2', sheetId: 'demo', type: 'domain.talk', payload: { domainId: 'demo-captain', text: '队长在吗' } })
  assert.equal(owned.ok, true)
  assert.equal(agents.sent.at(-1)!.node.nodeId, kernel.teamOf('demo')!.captain!.id)
})

test('系统说明排在说它那句话之后；翻页游标落在说明上也翻得动（§12.2）', async () => {
  const agents = fakeAgents()
  const store = createMemoryStore()
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: (m) => console.error(m) } })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const jia = kernel.teamOf('demo')!.members[0]!
  await kernel.attachSession(jia.id, 's-notes')
  agents.seedHistory('s-notes', 60)
  agents.fail('s-notes', '连不上 AI')
  await new Promise((r) => setTimeout(r, 20))
  type Page = { messages: Array<{ id: string; by: string; text: string }>; more: boolean }
  const read = (beforeMessageId?: string) => kernel.read('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'node', id: jia.id }), ...(beforeMessageId === undefined ? {} : { beforeMessageId }) }) as Promise<Page>
  const first = await read()
  assert.equal(first.messages.length, 50)
  assert.equal(first.more, true)
  const note = first.messages.at(-1)!
  assert.equal(note.by, 'system')
  assert.equal(note.text, '「甲」遇到一个问题：连不上 AI')
  // 游标是系统说明也翻得动：它前面恰好还有 60 条，先给 50 条，再说还有。
  const second = await read(note.id)
  assert.equal(second.messages.length, 50)
  assert.equal(second.more, true)
  assert.equal(second.messages.at(-1)!.id, 'h59')
  const third = await read(second.messages[0]!.id)
  assert.equal(third.messages.length, 10)
  assert.equal(third.more, false)
})

test('任务与锁的投影：没活是真空；在等锁永远不画成空闲（W87）', async () => {
  const { kernel, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!

  // 1）没有任务表数据时，tasks 和 locks 是空数组——字段在、值是真空，不是缺了。
  const empty = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.deepEqual(empty.locks, [])
  assert.equal(empty.nodes.every((n) => Array.isArray(n.tasks) && n.tasks.length === 0), true)
  assert.equal(empty.nodes.find((n) => n.id === jia.id)?.badge.state, 'idle')

  // 2）乙占着一根线上的约定（fact 锁）；甲有一件活要改同一样东西 → 甲在等锁，不是空闲。
  const edge = kernel.edgesOf('demo').find((e) => e.to === jia.id)!
  const factTarget = JSON.stringify({ kind: 'edge', id: edge.id })
  const now = new Date().toISOString()
  const brief = { what: '', forWhom: '', caresMost: '' }
  // satisfies TaskRecord：以后模型再加必填字段，这里当场报错，不靠人记——
  // 上次加 brief 时这两条就是漏网的（src 全过、测试照过，因为测试不在类型检查范围里）。
  await store.tasks.put('t-held', {
    id: 't-held', sheetId: 'demo', by: 'demo-lead', assignee: yi.id, title: '改连线的约定', brief, writeScope: { facts: [{ kind: 'edge', id: edge.id }], workspace: 'own' },
    delivery: 'delivered', leases: [{ kind: 'fact', target: factTarget, taskId: 't-held', since: now }], since: now, updatedAt: now,
  } satisfies TaskRecord)
  await store.tasks.put('t-waiting', {
    id: 't-waiting', sheetId: 'demo', by: 'demo-lead', assignee: jia.id, title: '重排第 3 页', brief, writeScope: { facts: [{ kind: 'edge', id: edge.id }], workspace: 'own' },
    delivery: 'waiting-lock', waitingFor: { kind: 'fact', target: factTarget, holderName: yi.name, position: 1, since: now }, leases: [], since: now, updatedAt: now,
  } satisfies TaskRecord)
  ;(kernel as unknown as { rebuildIndexes(): void }).rebuildIndexes()

  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  const jiaView = view.nodes.find((n) => n.id === jia.id)!
  assert.equal(jiaView.badge.state, 'waiting-lock', '在等锁的队员不能是空闲')
  assert.equal(jiaView.badge.label, '在等锁')
  assert.match(jiaView.badge.note, /在等「乙」/)
  assert.equal(jiaView.tasks.length, 1)
  const task = jiaView.tasks[0]!
  assert.equal(task.delivery, 'waiting-lock')
  assert.equal(task.title, '重排第 3 页')
  assert.match(task.waitingFor!.label, /在等「乙」.*排第 1/)
  // 三个按钮后台算好：等锁的活能叫停、能换人、能先放着。
  assert.deepEqual(task.can, { stop: true, reassign: true, shelve: true })

  // 3）图纸上那把锁：乙占着，后面排着 1 件（甲的）。
  assert.equal(view.locks.length, 1)
  assert.equal(view.locks[0]!.kind, 'fact')
  assert.equal(view.locks[0]!.holderTaskId, 't-held')
  assert.equal(view.locks[0]!.holderName, yi.name)
  assert.equal(view.locks[0]!.waiting, 1)
  // 占着锁的那件活，它的 locks 里列出占了什么（人话）。
  const yiTask = view.nodes.find((n) => n.id === yi.id)!.tasks[0]!
  assert.equal(yiTask.locks.length, 1)
  assert.equal(yiTask.locks[0]!.kind, 'fact')
  assert.equal(typeof yiTask.locks[0]!.label, 'string')
  // 已投递的活不能“先放着”，只能叫停/换人。
  assert.deepEqual(yiTask.can, { stop: true, reassign: true, shelve: false })
})

test('派活整条链：拿锁 → 投递 → 宿主报在干 → 完工放锁 → 队首自动接上（W87）', async () => {
  const { kernel, agents, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  // 乙要改的是“交到它手上的那根线”的约定（fact 锁）。
  const inbound = kernel.edgesOf('demo').find((e) => e.to === yi.id)!
  const fact = { kind: 'edge' as const, id: inbound.id }
  // 做好了沿“乙 → 甲”这根线交回去（和要改的线不是同一根——改的是进来的线，交的是出去的线）。
  const wired = await kernel.command({ commandId: 'wire-yi-jia', sheetId: 'demo', type: 'edge.connect', payload: { from: yi.id, to: jia.id, what: '改好的约定' } })
  assert.equal(wired.ok, true)
  const outbound = kernel.edgesOf('demo').find((e) => e.from === yi.id && e.to === jia.id)!

  // 1）队长给乙派一件要改某根线的活：锁空着，当场拿齐、投递。
  const first = await kernel.assignTask('s-captain', { nodeId: yi.id, title: '改连线的约定', brief: { what: '把约定改成按清单交', forWhom: '甲', caresMost: '别漏项' }, writeScope: { facts: [fact] }, edgeId: outbound.id })
  assert.equal(first.delivery, 'delivered')
  const t1 = () => store.tasks.get(first.taskId)!
  assert.equal(t1().delivery, 'delivered')
  assert.deepEqual(t1().leases.map((l) => l.kind).sort(), ['fact', 'teammate'])
  assert.ok(t1().promptMessageId, '任务单的编号要记下——宿主确认收到才算已投递')
  // 任务单真的送到乙手里了，带任务单标记和正文。
  const slip = agents.sent.find((s) => s.marker.kind === 'task' && s.marker.id === first.taskId)!
  assert.equal(slip.node.sessionId, `s-${yi.id}`)
  assert.match(slip.text, /改连线的约定/)
  assert.match(slip.text, /别漏项/)
  // 改动流里有据可查：派了、送到了。
  const kinds = [...store.changes.entries()].map(([, c]) => c.kind)
  assert.ok(kinds.includes('task.assigned'))
  assert.ok(kinds.includes('task.delivered'))

  // 2）宿主报乙在干活 → delivered 转 running。
  agents.setStatus(`s-${yi.id}`, true)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(t1().delivery, 'running')
  assert.ok([...store.changes.entries()].some(([, c]) => c.kind === 'task.started'))

  // 3）队长又给甲派一件要改**同一根线**的活：fact 锁被乙占着 → 甲在等锁，排第 1。
  const second = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '重排第 3 页', brief: { what: '重排', forWhom: '乙', caresMost: '页码对' }, writeScope: { facts: [fact] } })
  assert.equal(second.delivery, 'waiting-lock')
  const t2 = () => store.tasks.get(second.taskId)!
  assert.equal(t2().waitingFor?.kind, 'fact')
  // 人名按内核的规矩带书名号（named）。
  assert.equal(t2().waitingFor?.holderName, `「${yi.name}」`)
  assert.equal(t2().waitingFor?.position, 1)
  assert.deepEqual(t2().leases, [], '等锁的活一把锁都不占')
  // 还没送到甲手里：任务单一条都没发。
  assert.equal(agents.sent.some((s) => s.marker.kind === 'task' && s.marker.id === second.taskId), false)
  // 图上：甲在等锁，不是空闲。
  const waiting = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(waiting.nodes.find((n) => n.id === jia.id)?.badge.state, 'waiting-lock')

  // 4）乙沿“出去的线”交活 → 声明了这根线的任务完工、锁放掉 → 甲的活自动接上、任务单送到甲手里。
  await kernel.handOver(`s-${yi.id}`, outbound.id, { key: 'k1', what: '约定改好了' })
  assert.equal(t1().delivery, 'done')
  assert.equal(t1().outcome, 'handed-over')
  assert.deepEqual(t1().leases, [], '完工要放锁')
  assert.equal(t2().delivery, 'delivered', '锁一放，队首要自动接上')
  assert.deepEqual(t2().leases.map((l) => l.kind).sort(), ['fact', 'teammate'])
  assert.ok(agents.sent.some((s) => s.marker.kind === 'task' && s.marker.id === second.taskId), '队首的任务单要真的发出去')
  // 同一把锁此刻只有甲占着。
  const after = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  const lock = after.locks.find((l) => l.kind === 'fact')!
  assert.equal(lock.holderTaskId, second.taskId)
  assert.equal(lock.waiting, 0)
})

test('拿不齐就整件等：两把锁只拿到一把也不许开工；任务单没送到不算已投递（W87）', async () => {
  const { kernel, agents, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  const e1 = kernel.edgesOf('demo').find((e) => e.to === jia.id)!
  const e2 = kernel.edgesOf('demo').find((e) => e.to === yi.id)!

  // 乙占着 e2。
  await kernel.assignTask('s-captain', { nodeId: yi.id, title: '占着 e2', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [{ kind: 'edge', id: e2.id }] } })
  // 甲的活要 e1（空）+ e2（被占）：只拿到一把也不许开工，整件等 e2。
  const blocked = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '要两根线', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [{ kind: 'edge', id: e1.id }, { kind: 'edge', id: e2.id }] } })
  assert.equal(blocked.delivery, 'waiting-lock')
  const t = store.tasks.get(blocked.taskId)!
  assert.deepEqual(t.leases, [], '一次全拿：绝不拿着 e1 等 e2——那会死锁')
  assert.equal(t.waitingFor?.kind, 'fact')
  assert.equal(agents.sent.some((s) => s.marker.kind === 'task' && s.marker.id === blocked.taskId), false)

  // 宿主没确认收到就不算已投递：发送失败 → 标没做成、写明原因、锁放掉。
  agents.failNextSend = new Error('member unreachable')
  const doomed = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '送不到的活', brief: { what: '', forWhom: '', caresMost: '' } })
  const failed = store.tasks.get(doomed.taskId)!
  assert.equal(failed.delivery, 'done')
  assert.equal(failed.outcome, 'failed')
  assert.match(failed.note ?? '', /没送到/)
  assert.deepEqual(failed.leases, [], '没送到的活不能占着锁')
})

test('队员出错：它身上的活标没做成、锁放掉，队首接上（W87 §2.10 第 7 条）', async () => {
  const { kernel, agents, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  const edge = kernel.edgesOf('demo').find((e) => e.to === yi.id)!
  const fact = { kind: 'edge' as const, id: edge.id }
  await kernel.assignTask('s-captain', { nodeId: yi.id, title: '乙的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  const queued = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '甲等着的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  assert.equal(queued.delivery, 'waiting-lock')

  agents.fail(`s-${yi.id}`, '模型调用失败了')
  await new Promise((r) => setTimeout(r, 40))
  const yiTask = [...store.tasks.entries()].map(([, t]) => t).find((t) => t.title === '乙的活')!
  assert.equal(yiTask.delivery, 'done')
  assert.equal(yiTask.outcome, 'failed')
  assert.equal(store.tasks.get(queued.taskId)!.delivery, 'delivered', '出错的队员放锁后，队首要接上')
})

test('只有队长能派活；队员没出生不能派（W87）', async () => {
  const { kernel, members } = await startedTeam()
  const jia = members[0]!
  await assert.rejects(kernel.assignTask(`s-${jia.id}`, { nodeId: jia.id, title: '自己派给自己', brief: { what: '', forWhom: '', caresMost: '' } }), /只有队长能派活/)
  await assert.rejects(kernel.assignTask('s-captain', { nodeId: 'nobody', title: '派给不存在的人', brief: { what: '', forWhom: '', caresMost: '' } }), /找不到这位队员/)
})

test('task.stop：任何没做完的活都能叫停；已收尾的拒绝；锁放掉队首接上；告诉队长（§3.9）', async () => {
  const { kernel, agents, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  const fact = { kind: 'edge' as const, id: kernel.edgesOf('demo').find((e) => e.to === yi.id)!.id }
  const held = await kernel.assignTask('s-captain', { nodeId: yi.id, title: '乙的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  const queued = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '甲等着的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  assert.equal(queued.delivery, 'waiting-lock')

  // 叫停在等锁的那件：没送过任务单，不打扰队员；不占锁，队里没它了。
  agents.sent.length = 0
  const stopQueued = await kernel.command({ commandId: 'stop-1', sheetId: 'demo', type: 'task.stop', payload: { taskId: queued.taskId } })
  assert.equal(stopQueued.ok, true)
  assert.match(stopQueued.note ?? '', /已叫停/)
  const t2 = store.tasks.get(queued.taskId)!
  assert.equal(t2.delivery, 'done')
  assert.equal(t2.outcome, 'stopped')
  assert.equal(agents.sent.some((s) => s.marker.kind === 'notice' && s.text.includes('不用做了')), false, '在等锁的活没送过，不发“不用做了”')
  assert.ok(agents.sent.some((s) => s.node.sessionId === 's-captain' && s.text.includes('叫停了')), '要告诉队长')

  // 叫停已送到手里的那件：队员收到“不用做了”，锁放掉。
  agents.sent.length = 0
  const stopHeld = await kernel.command({ commandId: 'stop-2', sheetId: 'demo', type: 'task.stop', payload: { taskId: held.taskId } })
  assert.equal(stopHeld.ok, true)
  const t1 = store.tasks.get(held.taskId)!
  assert.equal(t1.outcome, 'stopped')
  assert.deepEqual(t1.leases, [], '叫停要放锁')
  assert.ok(agents.sent.some((s) => s.node.sessionId === `s-${yi.id}` && s.marker.kind === 'notice' && s.text.includes('不用做了')), '已送出的要告诉队员')

  // 收尾的不能再叫停——不装成功。
  const again = await kernel.command({ commandId: 'stop-3', sheetId: 'demo', type: 'task.stop', payload: { taskId: held.taskId } })
  assert.equal(again.ok, false)
  assert.equal(again.error?.code, 'conflict')
})

test('task.stop 叫停占锁的那件：锁放掉，等着的活自动接上（§3.9“队首接上”）', async () => {
  const { kernel, agents, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  const fact = { kind: 'edge' as const, id: kernel.edgesOf('demo').find((e) => e.to === yi.id)!.id }
  await kernel.assignTask('s-captain', { nodeId: yi.id, title: '乙占着的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  const waiting = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '甲等着的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  assert.equal(waiting.delivery, 'waiting-lock')

  agents.sent.length = 0
  const heldId = [...store.tasks.entries()].map(([, t]) => t).find((t) => t.title === '乙占着的活')!.id
  const stop = await kernel.command({ commandId: 'stop-holder', sheetId: 'demo', type: 'task.stop', payload: { taskId: heldId } })
  assert.equal(stop.ok, true)
  assert.equal(store.tasks.get(waiting.taskId)!.delivery, 'delivered', '叫停占锁的，等着的要自动接上')
  assert.ok(agents.sent.some((s) => s.marker.kind === 'task' && s.marker.id === waiting.taskId), '队首的任务单真的发出去了')
  // 同一把锁此刻只有甲占着。
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.locks.find((l) => l.kind === 'fact')?.holderTaskId, waiting.taskId)
})

test('task.reassign：换人重新排队，原队员被告知；目标没出生/不在了拒绝（§3.9）', async () => {
  const { kernel, agents, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  const held = await kernel.assignTask('s-captain', { nodeId: yi.id, title: '乙的活', brief: { what: '', forWhom: '', caresMost: '' } })
  assert.equal(held.delivery, 'delivered')

  // 换到甲：活回 waiting-lock（甲的 teammate 锁空着 → 当场又拿齐、投递），乙被告知。
  agents.sent.length = 0
  const moved = await kernel.command({ commandId: 'move-1', sheetId: 'demo', type: 'task.reassign', payload: { taskId: held.taskId, to: jia.id } })
  assert.equal(moved.ok, true)
  assert.match(moved.note ?? '', /改交给「甲」/)
  const t = store.tasks.get(held.taskId)!
  assert.equal(t.assignee, jia.id)
  assert.equal(t.delivery, 'delivered', '甲空着，换过去当场就拿齐')
  assert.ok(agents.sent.some((s) => s.node.sessionId === `s-${yi.id}` && s.text.includes('交给别人了')), '原队员要知道')
  assert.ok(agents.sent.some((s) => s.marker.kind === 'task' && s.marker.id === held.taskId && s.node.sessionId === `s-${jia.id}`), '任务单发给新队员')

  // 目标不在图纸上：拒绝，人话。
  const ghost = await kernel.command({ commandId: 'move-2', sheetId: 'demo', type: 'task.reassign', payload: { taskId: held.taskId, to: 'nobody' } })
  assert.equal(ghost.ok, false)
  assert.equal(ghost.error?.code, 'unknown')
  // 已收尾的活不能换人。
  await kernel.command({ commandId: 'stop-before-move', sheetId: 'demo', type: 'task.stop', payload: { taskId: held.taskId } })
  const late = await kernel.command({ commandId: 'move-3', sheetId: 'demo', type: 'task.reassign', payload: { taskId: held.taskId, to: yi.id } })
  assert.equal(late.ok, false)
  assert.equal(late.error?.code, 'conflict')
})

test('task.shelve 只对在等锁的活有效；task.resume 只对放着的有效；不悄悄改成别的动作（§3.9）', async () => {
  const { kernel, store, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  const fact = { kind: 'edge' as const, id: kernel.edgesOf('demo').find((e) => e.to === yi.id)!.id }
  await kernel.assignTask('s-captain', { nodeId: yi.id, title: '占着的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  const waiting = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '在等的活', brief: { what: '', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  const held = await kernel.assignTask('s-captain', { nodeId: jia.id, title: '送到手里的活', brief: { what: '', forWhom: '', caresMost: '' } })

  // 已送出的不能“先放着”——拒绝，并指路“叫停”。
  const shelveHeld = await kernel.command({ commandId: 'sh-1', sheetId: 'demo', type: 'task.shelve', payload: { taskId: held.taskId } })
  assert.equal(shelveHeld.ok, false)
  assert.equal(shelveHeld.error?.code, 'conflict')
  assert.match(shelveHeld.error?.whatYouCanDo ?? '', /叫停/)

  // 在等锁的能先放着：离开队列，不再占队位。
  const shelve = await kernel.command({ commandId: 'sh-2', sheetId: 'demo', type: 'task.shelve', payload: { taskId: waiting.taskId } })
  assert.equal(shelve.ok, true)
  assert.equal(store.tasks.get(waiting.taskId)!.delivery, 'shelved')
  assert.equal(store.tasks.get(waiting.taskId)!.waitingFor, undefined)

  // 放着的不能换人、不能再“先放着”。
  assert.equal((await kernel.command({ commandId: 'sh-3', sheetId: 'demo', type: 'task.shelve', payload: { taskId: waiting.taskId } })).ok, false)
  const mv = await kernel.command({ commandId: 'mv', sheetId: 'demo', type: 'task.reassign', payload: { taskId: waiting.taskId, to: yi.id } })
  assert.equal(mv.ok, false)
  assert.match(mv.error?.whatYouCanDo ?? '', /重新排队/)

  // 没在放着的不用重新排队。
  assert.equal((await kernel.command({ commandId: 'rs-0', sheetId: 'demo', type: 'task.resume', payload: { taskId: held.taskId } })).ok, false)

  // 重新排队：回到 waiting-lock（还在等乙放锁）。
  const resume = await kernel.command({ commandId: 'rs-1', sheetId: 'demo', type: 'task.resume', payload: { taskId: waiting.taskId } })
  assert.equal(resume.ok, true)
  assert.match(resume.note ?? '', /重新排队/)
  assert.equal(store.tasks.get(waiting.taskId)!.delivery, 'waiting-lock')

  // 放着的活能叫停（任何没做完的都能）。
  await kernel.command({ commandId: 'sh-4', sheetId: 'demo', type: 'task.shelve', payload: { taskId: waiting.taskId } })
  const stopShelved = await kernel.command({ commandId: 'st-shelved', sheetId: 'demo', type: 'task.stop', payload: { taskId: waiting.taskId } })
  assert.equal(stopShelved.ok, true)
  assert.equal(store.tasks.get(waiting.taskId)!.outcome, 'stopped')
})

test('重启：记了已投递却没确认送到的活重发；送不到的标没做成放锁；锁撞车只报不猜（§2.10 第 6 条）', async () => {
  const store = createMemoryStore()
  const first = await startedTeam({ store })
  const jia = first.members[0]!
  const yi = first.members[1]!
  const fact = { kind: 'edge' as const, id: first.kernel.edgesOf('demo').find((e) => e.to === yi.id)!.id }
  // 正常一件：已投递、有回执。
  const fine = await first.kernel.assignTask('s-captain', { nodeId: yi.id, title: '正常的活', brief: { what: '正常', forWhom: '', caresMost: '' }, writeScope: { facts: [fact] } })
  // 模拟崩在“发和记回执之间”：已投递、锁占着、但没有回执。
  const now = new Date().toISOString()
  const stale: TaskRecord = {
    id: 't-stale', sheetId: 'demo', by: 'demo-lead', assignee: jia.id, title: '崩在半路的活', brief: { what: '半路', forWhom: '', caresMost: '' },
    writeScope: { facts: [], workspace: 'own' }, delivery: 'delivered', leases: [{ kind: 'teammate', target: `s-${jia.id}`, taskId: 't-stale', since: now }], since: now, updatedAt: now,
  }
  await store.tasks.put(stale.id, stale)
  first.kernel.dispose()

  // 重启：新的内核、同一个储物柜、新的假口子。
  const agents = fakeAgents()
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: () => {} } })
  await kernel.start()

  // 崩在半路的那件：重发了（新口子的 sent 里有它），回执补上了。正常的没重发。
  // 带类型谓词的 filter：把“只留任务单”这个前提写进 resent 的类型，后面取 .id 才是有据的，不是靠运气。
  // 谓词内联写：参数类型就是 sent 的元素类型，收窄后 node / text 都还在。
  const resent = agents.sent.filter((s): s is typeof s & { marker: Extract<Marker, { kind: 'task' }> } => s.marker.kind === 'task')
  assert.deepEqual(resent.map((s) => s.marker.id), ['t-stale'], '只重发没确认的，有回执的不动')
  assert.ok(store.tasks.get('t-stale')!.promptMessageId, '重发后回执补上')
  assert.equal(store.tasks.get('t-stale')!.delivery, 'delivered')
  assert.equal(store.tasks.get(fine.taskId)!.promptMessageId, 'u1', '正常的活原样不动')
})

test('重启：没确认的活重发还送不到 → 标没做成、放锁、出声，等着的接上（§2.10 第 6 条）', async () => {
  const store = createMemoryStore()
  const first = await startedTeam({ store })
  const jia = first.members[0]!
  const yi = first.members[1]!
  const fact = { kind: 'edge' as const, id: first.kernel.edgesOf('demo').find((e) => e.to === yi.id)!.id }
  // 乙的活崩在半路：占着 fact 锁，没回执。
  const now = new Date().toISOString()
  const factTarget = JSON.stringify(fact)
  await store.tasks.put('t-stale', {
    id: 't-stale', sheetId: 'demo', by: 'demo-lead', assignee: yi.id, title: '乙崩在半路的活', brief: { what: '半路', forWhom: '', caresMost: '' },
    writeScope: { facts: [fact], workspace: 'own' }, delivery: 'delivered',
    leases: [{ kind: 'fact', target: factTarget, taskId: 't-stale', since: now }, { kind: 'teammate', target: `s-${yi.id}`, taskId: 't-stale', since: now }], since: now, updatedAt: now,
  } satisfies TaskRecord)
  // 甲在等那把 fact 锁。
  await store.tasks.put('t-waiting', {
    id: 't-waiting', sheetId: 'demo', by: 'demo-lead', assignee: jia.id, title: '甲等着的活', brief: { what: '等', forWhom: '', caresMost: '' },
    writeScope: { facts: [fact], workspace: 'own' }, delivery: 'waiting-lock', waitingFor: { kind: 'fact', target: factTarget, holderName: '「乙」', position: 1, since: now }, leases: [], since: now, updatedAt: now,
  } satisfies TaskRecord)
  first.kernel.dispose()

  // 重启，宿主对乙不可达：重发失败。
  const agents = fakeAgents()
  agents.failNextSend = new Error('member unreachable')
  const errors: string[] = []
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: (m) => errors.push(m) } })
  await kernel.start()

  const stale = store.tasks.get('t-stale')!
  assert.equal(stale.delivery, 'done')
  assert.equal(stale.outcome, 'failed')
  assert.deepEqual(stale.leases, [], '送不到的不能占着锁')
  assert.ok(errors.some((e) => /could not be redelivered/.test(e)), '要出声')
  // 锁放了 → 甲的活自动接上（这次 send 恢复了）。
  assert.equal(store.tasks.get('t-waiting')!.delivery, 'delivered')
  assert.ok(agents.sent.some((s) => s.marker.kind === 'task' && s.marker.id === 't-waiting'), '队首的任务单真的发出去')
})

test('启动分两半（适配层重载补挂靠它）：load() 认得人、一句不送；start() 才做恢复投递；重复调用无害', async () => {
  const store = createMemoryStore()
  const first = await startedTeam({ store })
  const captain = first.captain
  const jia = first.members[0]!
  const yi = first.members[1]!
  const jiaSession = `s-${jia.id}`
  const yiSession = `s-${yi.id}`
  const toYi = first.kernel.edgesOf('demo').find((e) => e.to === yi.id && e.from === captain.id)!
  const toJia = first.kernel.edgesOf('demo').find((e) => e.to === jia.id && e.from === captain.id)!
  // 账上留两样“断在半路”的活（和适配层那条重载测试同一个场面）：
  //   ① 任务单发出去了、回执没记上——内核分不清“没发出去”和“发了没记”，启动时一律重发；
  const assigned = await first.kernel.assignTask('s-captain', { nodeId: jia.id, title: '重排第 3 页', brief: { what: '把第 3 页重新排一遍', forWhom: '队长', caresMost: '别改字' }, edgeId: toJia.id })
  assert.equal(assigned.delivery, 'delivered')
  await store.tasks.update(assigned.taskId, (task) => ({ ...task, promptMessageId: undefined }))
  //   ② 线上攒着一件活：线断着交的，接回去的时候乙叫不醒，活照旧攒着。
  assert.equal((await first.kernel.command({ commandId: 'c1', sheetId: 'demo', type: 'edge.disconnect', payload: { edgeId: toYi.id } })).ok, true)
  assert.equal((await first.kernel.handOver('s-captain', toYi.id, { key: 'draft-3', what: '第 3 页的初稿' })).hoarded, true)
  first.agents.failNextSend = new Error('乙这时叫不醒')
  assert.equal((await first.kernel.command({ commandId: 'c2', sheetId: 'demo', type: 'edge.reconnect', payload: { edgeId: toYi.id } })).ok, true)
  assert.equal(store.edges.get(toYi.id)?.hoarded.length, 1, '线接着，活还攒在上面')
  first.kernel.dispose()

  // 新内核（同一个储物柜、新的假口子）：先只走前半段。
  const agents = fakeAgents()
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: () => {} } })
  await kernel.load()
  // 前半段读完：认得人（索引立好了）……
  assert.equal(kernel.nodeOfSession(jiaSession)?.nodeId, jia.id, 'load() 之后认得“这个会话是哪位队员”')
  assert.equal(kernel.nodeOfSession(yiSession)?.duty, yi.duty, '队员的职责也带出来')
  assert.equal(kernel.nodeOfSession('s-nobody'), undefined, '不是队员的会话，认不出')
  // ……可一句都没送：恢复投递在 start() 里，load() 不碰。
  // 断言长度而不是 deepEqual(…, [])：后者会让类型检查把 sent 收窄成空数组，后面几句再取 .node 就报错。
  assert.equal(agents.sent.length, 0, 'load() 不送话')
  assert.equal(store.tasks.get(assigned.taskId)?.promptMessageId, undefined, '任务单还没重发')

  // 后半段：这时候才送——先是线上攒着的那件活交给乙，再是任务单重发给甲。
  await kernel.start()
  assert.deepEqual(agents.sent.map((s) => s.node.sessionId), [yiSession, jiaSession], 'start() 的恢复投递：先交攒着的活，再重发任务单')
  assert.match(agents.sent[0]!.text, /^\[交来\] 「队长」交来：第 3 页的初稿/)
  assert.ok(agents.sent[1]!.text.startsWith(`[任务单 #${assigned.taskId}]`), '重发的就是那件断在半路的活')
  assert.ok(store.tasks.get(assigned.taskId)?.promptMessageId, '重发之后回执补上')
  // 如实记下现状（不是期望）：start() 把攒着的活交出去之后，线上的攒并不清——这一处不落盘，
  // 和 edge.reconnect 交完就记账（kernel.ts 'edge.reconnect' 那一支）不一样。后果是宿主每重启一次，
  // 同一件活就再交一遍，图纸上一直显示“线上还攒着 1 件”。这是主线既有的缺口，不在本单范围；已单独报出。
  assert.equal(store.edges.get(toYi.id)?.hoarded.length, 1, '【已知缺口】启动交活之后线上的攒没清（如实记现状，修了这里要跟着改）')

  // 重复调用无害：再来一遍 load()、start()，谁也不会再收到一句（恢复投递只做一次）。
  await kernel.load()
  await kernel.start()
  assert.deepEqual(agents.sent.map((s) => s.node.sessionId), [yiSession, jiaSession], '重复启动不重复送话')
  kernel.dispose()
})

test('启动分两半：load() 读失败不留“在读”的记号——报出来、不带着空索引往下走；修好之后第二次从头读通', async () => {
  const store = createMemoryStore()
  const agents = fakeAgents()
  // 空柜子上 load() 的第二步（建母体）要问口子有哪些技能：让它第一回抛、第二回照常。
  const listSkills = agents.listSkills.bind(agents)
  let calls = 0
  agents.listSkills = async () => {
    calls += 1
    if (calls === 1) throw new Error('技能目录这会儿读不出来')
    return listSkills()
  }
  const kernel = new Kernel({ store, agents, log: { info: () => {}, warn: () => {}, error: () => {} } })

  await assert.rejects(() => kernel.load(), /技能目录这会儿读不出来/, '读失败要报出来，不吞')
  assert.equal(kernel.nodeOfSession('s-anybody'), undefined, '读失败之后认不出人（没有带着半截索引冒充读通了）')

  // 第二次：从头读，读通了。母体建好、游标在——和头一回就成功一样。
  await kernel.load()
  assert.equal(store.sheets.get('mother')?.name, '万神殿', '第二次 load() 把母体建起来了')
  assert.equal(store.meta.get('cursor')?.kind, 'cursor')
  assert.equal(calls, 2)
  // 读通了之后再走 start()：照常，不重复建母体。
  await kernel.start()
  assert.equal(calls, 2, 'start() 不再问一遍（它用的是读通的那一份）')
  kernel.dispose()
})

test('母体督察：队长过线就报给母体队长，数字是真的；不刷屏；缓过来报一次（§3.9）', async () => {
  const { kernel, agents, store } = await startedTeam()
  // 部署把万神殿队伍搬进来，它的队长是母体队长——督察者。
  await kernel.importTeam(PANTHEON_SPEC)
  const pantheon = kernel.teamOf('pantheon')!
  await kernel.attachSession(pantheon.captain!.id, 's-mother-lead')
  await kernel.sealCaptain('pantheon')
  await kernel.designateMotherCaptain(pantheon.captain!.id)

  // 此刻一切正常：总目录卡片上 level 是 ok。
  const idle = (await kernel.read('listSheets', {}) as SheetSummary[]).find((s) => s.id === 'demo')!
  assert.equal(idle.captain.level, 'ok')
  assert.equal(idle.captain.unreadReports, 0)

  // 队长收件箱压着 7 条回报没读，且已经静默 12 分钟 → 过载（≥5 条，或 1 条 + 静默 ≥10 分钟）。
  agents.inbox.set('s-captain', 7)
  // 先让队长干完一轮（running → idle），静默才有起算点；这一次状态事件顺手过一遍督察。
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  // 刚干完：静默 0 秒，但 7 条没读已经过了 over 的线（≥5）→ 报。
  const report = agents.sent.filter((s) => s.node.sessionId === 's-mother-lead' && s.text.includes('[督察]'))
  assert.equal(report.length, 1, '过载报一次给母体队长')
  assert.match(report[0]!.text, /「做 PPT」的队长压着 7 条回报没读/)
  assert.match(report[0]!.text, /\d+ 件活没收回/, '报的是数字，不是评价')
  // 账也记了：改动流里有一条 captain.load。
  assert.ok([...store.changes.entries()].some(([, c]) => c.kind === 'captain.load' && c.sheetId === 'demo'))
  // 总目录和母体视图都看得到过载。
  const over = (await kernel.read('listSheets', {}) as SheetSummary[]).find((s) => s.id === 'demo')!
  assert.equal(over.captain.level, 'over')
  assert.equal(over.captain.unreadReports, 7)
  const mother = await kernel.read('getMother', {}) as { captains: Array<{ sheetId: string; level: string }> }
  assert.equal(mother.captains.find((c) => c.sheetId === 'demo')?.level, 'over')

  // 不刷屏：一直过载，再来的状态事件不重复报（没到 30 分钟）。
  agents.sent.length = 0
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(agents.sent.filter((s) => s.node.sessionId === 's-mother-lead' && s.text.includes('[督察]')).length, 0, '一直过载不重复报')

  // 回报读完了、回到线下 → 报一次“缓过来了”。
  agents.inbox.set('s-captain', 0)
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  const eased = agents.sent.filter((s) => s.node.sessionId === 's-mother-lead' && s.text.includes('[督察]'))
  assert.equal(eased.length, 1, '缓过来报一次')
  assert.match(eased[0]!.text, /缓过来了/)
  const back = (await kernel.read('listSheets', {}) as SheetSummary[]).find((s) => s.id === 'demo')!
  assert.equal(back.captain.level, 'ok')
  // 缓解之后再正常：不再响。
  agents.sent.length = 0
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(agents.sent.filter((s) => s.text.includes('[督察]')).length, 0, '一直正常不重复报缓解')
})

test('母体督察：没读的是 0，静默再久也不算过载——没事可做的安静不是问题（§3.9）', async () => {
  const { kernel, agents } = await startedTeam()
  await kernel.importTeam(PANTHEON_SPEC)
  const pantheon = kernel.teamOf('pantheon')!
  await kernel.attachSession(pantheon.captain!.id, 's-mother-lead')
  await kernel.sealCaptain('pantheon')
  await kernel.designateMotherCaptain(pantheon.captain!.id)
  // 队长干完一轮就闲着，收件箱是空的。
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(agents.sent.filter((s) => s.text.includes('[督察]')).length, 0, '不该报')
  const load = (await kernel.read('listSheets', {}) as SheetSummary[]).find((s) => s.id === 'demo')!
  assert.equal(load.captain.level, 'ok')
})

test('母体督察：找不到母体队长时过载——出声，不炸，账照记（§3.9）', async () => {
  const { agents, store } = await startedTeam()
  // 故意不指定母体队长。
  agents.inbox.set('s-captain', 9)
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  // 账照记（过程记录里看得到），没有人可通知——不炸、不悄悄当成通知到了。
  assert.ok([...store.changes.entries()].some(([, c]) => c.kind === 'captain.load' && c.sheetId === 'demo'), '过载这条改动要记下来')
  assert.equal(agents.sent.filter((s) => s.text.includes('[督察]')).length, 0, '没有母体队长，确实一条也没发出去')
})

test('母体督察：母体队长自己过线——不报给它自己，它那张图标“需要你”；它喊压不住了没人可送，说实话（§3.9 第 284 行）', async () => {
  const { kernel, agents, store } = await startedTeam()
  await kernel.importTeam(PANTHEON_SPEC)
  const pantheon = kernel.teamOf('pantheon')!
  await kernel.attachSession(pantheon.captain!.id, 's-mother-lead')
  await kernel.sealCaptain('pantheon')
  await kernel.designateMotherCaptain(pantheon.captain!.id)
  const reports = () => agents.sent.filter((s) => s.text.includes('[督察]'))
  const mineChanges = () => [...store.changes.entries()].map(([, c]) => c).filter((c) => c.kind === 'captain.load' && c.sheetId === 'pantheon')
  const viewOf = async () => await kernel.read('getSheet', { id: 'pantheon' }) as SheetView
  const cardOf = async () => (await kernel.read('listSheets', {}) as SheetSummary[]).find((s) => s.id === 'pantheon')!

  // 修之前的样子（Hestia 在 #17 评论里复现的）：母体队长收件箱压着 7 条回报没读、过线——
  // 那条通知发进了它自己的收件箱，正是被数的那个。
  agents.inbox.set('s-mother-lead', 7)
  agents.setStatus('s-mother-lead', true)
  agents.setStatus('s-mother-lead', false)
  await new Promise((r) => setTimeout(r, 30))
  // 账照记（过程记录里看得到），但它一条督察通知都没收到。
  assert.equal(mineChanges().length, 1, '过载这条改动要记下来')
  assert.equal(reports().length, 0, '不报给它自己')
  // 别的图纸照旧报给它：链子在它下面那几段没断。
  agents.inbox.set('s-captain', 6)
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(reports().length, 1, '别的队长过线，它照收')
  assert.match(reports()[0]!.text, /「做 PPT」的队长压着 6 条回报没读/)
  // 它自己那张图纸：标“需要你”，说的是数字；总目录也数进去。
  const mine = await viewOf()
  assert.equal(mine.sheet.status, 'needs-you')
  assert.equal(mine.nodes.find((n) => n.kind === 'captain')!.name, '母体队长')
  assert.match(mine.statusLine, /「母体队长」自己压不住了：压着 7 条回报没读、0 件活没收回，需要你搭把手/)
  assert.doesNotMatch(mine.statusLine, /一切正常/, '它自己都压不住了，不能同时说“一切正常”')
  assert.doesNotMatch(mine.statusLine.replaceAll(/「[^」]*」/g, ''), /[A-Za-z_]{3,}|\d{4,}/)
  const card = await cardOf()
  assert.equal(card.status, 'needs-you')
  assert.equal(card.statusLabel, SHEET_STATUS_LABEL['needs-you'])
  assert.equal(card.counts.needsYou, 1)
  assert.equal(card.captain.level, 'over')
  assert.equal(card.captain.unreadReports, 7)

  // 它自己喊压不住了：上面没有别的队长了，不送给它自己；账照记，回话说清为什么。
  const shouted = await kernel.escalateLoad('s-mother-lead', '七条回报堆着，额度断了读不动')
  assert.deepEqual(shouted, { sent: false, because: '你自己就是母体队长，上面没有别的队长了。你的话记下了；请直接问用户。' })
  assert.equal(reports().length, 1, '喊了也不送给它自己')
  assert.equal(mineChanges().length, 2, '自己喊的也记一笔')
  assert.match(mineChanges()[1]!.note, /「母体队长」说压不住了/)
  // 它用 captain_load 看全貌：自己的数字是真的，那一行提醒它该找谁；别人的那一行不带这句。
  const rows = await kernel.captainLoadSheet('s-mother-lead') as Array<{ sheetId: string; unreadReports: number; level: string; note?: string }>
  const own = rows.find((r) => r.sheetId === 'pantheon')!
  assert.equal(own.level, 'over')
  assert.equal(own.unreadReports, 7)
  assert.match(own.note ?? '', /直接问用户/)
  assert.equal(rows.find((r) => r.sheetId === 'demo')!.note, undefined)

  // 回报读完了、缓过来：图纸自动摘掉“需要你”（按此刻的数字算，不另存）。缓过来那次也不报给它自己。
  agents.inbox.set('s-mother-lead', 0)
  agents.setStatus('s-mother-lead', true)
  agents.setStatus('s-mother-lead', false)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(reports().length, 1, '缓过来了也不报给它自己')
  assert.equal(mineChanges().length, 3)
  assert.match(mineChanges()[2]!.note, /缓过来了/, '缓过来记一笔')
  assert.equal((await viewOf()).sheet.status, 'idle')
  assert.equal((await cardOf()).counts.needsYou, 0)
})

test('母体督察：普通队长过线时用 captain_load，不会被“你自己就是母体队长，直接问用户”带偏——它该走的是喊压不住了（§3.9）', async () => {
  const { kernel, agents } = await startedTeam()
  await kernel.importTeam(PANTHEON_SPEC)
  const pantheon = kernel.teamOf('pantheon')!
  await kernel.attachSession(pantheon.captain!.id, 's-mother-lead')
  await kernel.sealCaptain('pantheon')
  await kernel.designateMotherCaptain(pantheon.captain!.id)
  type Row = { sheetId: string; unreadReports: number; level: string; note?: string }
  // 普通队长（做 PPT 的）还没过线：只看自己那张，平平安安。
  const calm = await kernel.captainLoadSheet('s-captain') as Row[]
  assert.equal(calm.length, 1)
  assert.notEqual(calm[0]!.level, 'over')
  assert.equal(calm[0]!.note, undefined)
  // 它过线了：数字是真的，但只看自己那张，也没有那句只对母体队长成立的话。
  // 修之前：只要是自己那一行、过线，就带上“你自己就是母体队长，压不住时直接问用户”——等于叫它绕过母体队长。
  agents.inbox.set('s-captain', 6)
  agents.setStatus('s-captain', true)
  agents.setStatus('s-captain', false)
  await new Promise((r) => setTimeout(r, 30))
  const busy = await kernel.captainLoadSheet('s-captain') as Row[]
  assert.equal(busy.length, 1, '普通队长只看自己那张')
  assert.equal(busy[0]!.sheetId, 'demo')
  assert.equal(busy[0]!.level, 'over')
  assert.equal(busy[0]!.unreadReports, 6)
  assert.equal(busy[0]!.note, undefined, '那句只对母体队长成立的话，不给普通队长')
  // 它喊压不住了：照旧送到母体队长——这才是它该走的路。
  const before = agents.sent.filter((s) => s.text.includes('[督察]')).length
  assert.deepEqual(await kernel.escalateLoad('s-captain', '六条回报读不动'), { sent: true })
  const reports = agents.sent.filter((s) => s.text.includes('[督察]'))
  assert.equal(reports.length, before + 1)
  assert.match(reports.at(-1)!.text, /「队长」自己喊压不住了：六条回报读不动/)
})

test('人话：禁用词换掉，换不掉的不出门；图上不出现英文和错误码', async () => {
  assert.equal(say('你', '改了', 'x', '把节点挪了一下').text, '把队员挪了一下')
  assert.equal(say('你', '改了', 'x', '连线数据报错了').text, '连线东西遇到一个问题了')
  const guarded = say('你', '贴了一条批注', '「乙」', '贴在了 node Error ECONNREFUSED 上')
  assert.equal(guarded.text, '你贴了一条批注：「乙」')
  assert.deepEqual(guarded.parts, { who: '你', did: '贴了一条批注', what: '「乙」' })
  const { kernel, members } = await startedTeam()
  // 队员遇到一个问题：界面上看到的没有人话以外的词，真话不漏。
  const yi = members[1]!
  const agents = (kernel as unknown as { agents: AgentPort }).agents
  void agents
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  for (const text of [view.statusLine, ...view.nodes.map((n) => `${n.badge.label} ${n.badge.note}`), ...view.edges.map((e) => e.label)]) {
    assert.doesNotMatch(text.replaceAll(/「[^」]*」/g, ''), /[A-Za-z_]{3,}/, text)
  }
  void yi
})

// ---------- 改图纸记录的命令：断言落盘后的真实值，不只看回执 ----------
// 这几条是照着“回执说改好了、其实没改”那个错补的：commit 末尾固定追加的一条旧图纸，把命令自己改的那一位盖了回去。
// 以前的测试只断言 ok: true，所以三个命令一直没生效也没人发现。

test('改图纸记录：改名、排序、打开都真的落盘；版本按规矩走', async () => {
  const { kernel, store } = await startedTeam()
  const before = store.sheets.get('demo')!
  const renamed = await kernel.command({ commandId: 'n1', sheetId: 'demo', type: 'sheet.rename', payload: { id: 'demo', name: '汇报用的 PPT' } })
  assert.equal(renamed.ok, true)
  assert.equal(store.sheets.get('demo')!.name, '汇报用的 PPT', '名字要真的改了，不是只在回执里说改了')
  assert.equal(store.sheets.get('demo')!.version, before.version, '改名是小改，版本不动')
  // 改动记录里只有一条图纸写入，带着新名字和新的时间——没有第二条旧图纸把它盖回去。
  // （第一笔 sheet.imported 没有命令：找的时候先判 command 在不在，不能直接取。）
  const record = [...store.changes.entries()].map(([, c]) => c).find((c) => c.command?.commandId === 'n1')!
  const sheetWrites = record.after.filter((w) => w.table === 'sheets')
  assert.equal(sheetWrites.length, 1, '同一张图纸一条写入，不留后写盖先写的缝')
  assert.equal((sheetWrites[0]!.value as { name: string }).name, '汇报用的 PPT')

  const moved = await kernel.command({ commandId: 'n2', sheetId: 'demo', type: 'sheet.reorder', payload: { id: 'demo', toIndex: 0 } })
  assert.equal(moved.ok, true)
  assert.equal(store.sheets.get('demo')!.order, 0, '顺序要真的变了')
  assert.equal(store.sheets.get('demo')!.name, '汇报用的 PPT', '排序不能把上一笔改的名字弄丢')

  const opened = await kernel.command({ commandId: 'n3', sheetId: 'demo', type: 'sheet.open', payload: { id: 'demo' } })
  assert.equal(opened.ok, true)
  assert.ok(store.sheets.get('demo')!.openedAt, '打开的时刻要真的记下来')
})

// ---------- 撤销改图纸名 ----------
// 上面那条让改名第一次真的落盘，这个洞才露出来：撤销、重做把图纸表整张滤掉了（怕把运行时状态倒回去），
// 改名那一位跟着没了——回执说“撤销了”、过程记录也记了，名字没变，撤销的机会还被用掉。

test('撤销改图纸名：带编号（提示条、过程记录里的“撤销”）名字真的回去，重做再变回来；图纸记录上别的没被倒回去', async () => {
  const { kernel, store } = await startedTeam()
  const original = store.sheets.get('demo')!
  const renamed = await kernel.command({ commandId: 'n1', sheetId: 'demo', type: 'sheet.rename', payload: { id: 'demo', name: '季度汇报' } })
  assert.equal(renamed.ok, true)
  if (!renamed.ok) return
  // 改名之后，图纸记录又被别的命令动过，两种都来：打开（添了一位“打开时刻”，改名之前它不存在）、
  // 排序（改了一位改名之前就有的“顺序”）。撤销改名只放行名字那一位，这两位都不许被倒回去。
  const opened = await kernel.command({ commandId: 'n2', sheetId: 'demo', type: 'sheet.open', payload: { id: 'demo' } })
  assert.equal(opened.ok, true)
  const openedAt = store.sheets.get('demo')!.openedAt
  assert.ok(openedAt)
  const reordered = await kernel.command({ commandId: 'n3', sheetId: 'demo', type: 'sheet.reorder', payload: { id: 'demo', toIndex: 1 } })
  assert.equal(reordered.ok, true)
  assert.equal(store.sheets.get('demo')!.order, 1, '前提：顺序真的变了（改名之前是另一个数）')
  assert.notEqual(store.sheets.get('demo')!.order, original.order)

  const undo = await kernel.command({ commandId: 'u1', sheetId: 'demo', type: 'undo', payload: { changeId: renamed.changeId } })
  assert.equal(undo.ok, true)
  if (!undo.ok) return
  assert.match(undo.note, /^撤销了：图纸改名为/)
  // 那一笔标成“被这一笔撤了”；这一笔自己记着撤的是谁。
  assert.equal(store.changes.get(renamed.changeId)?.supersededBy, undo.changeId)
  assert.equal(store.changes.get(undo.changeId)?.undoOf, renamed.changeId)
  assert.equal(store.sheets.get('demo')!.name, original.name, '名字要真的回去，不是只在回执里说撤了')
  assert.equal(store.sheets.get('demo')!.openedAt, openedAt, '只放行改名那一位：之后记下的打开时刻不许被倒回去')
  assert.equal(store.sheets.get('demo')!.order, 1, '只放行改名那一位：之后改过的顺序不许被倒回去')
  assert.equal(store.sheets.get('demo')!.version, original.version, '改名、撤销改名都是小改，版本不动')
  // 落盘的那一条图纸写入带着旧名字——重启重放时一位不缺。
  const sheetWrites = store.changes.get(undo.changeId)!.after.filter((w) => w.table === 'sheets')
  assert.equal(sheetWrites.length, 1)
  assert.equal((sheetWrites[0]!.value as SheetRecord).name, original.name)

  const redo = await kernel.command({ commandId: 'r1', sheetId: 'demo', type: 'redo', payload: {} })
  assert.equal(redo.ok, true)
  if (!redo.ok) return
  assert.match(redo.note, /^恢复了：图纸改名为/)
  assert.equal(store.sheets.get('demo')!.name, '季度汇报', '重做要把名字再改回去')
  assert.equal(store.sheets.get('demo')!.openedAt, openedAt, '重做也只放行改名那一位')
  assert.equal(store.sheets.get('demo')!.order, 1, '重做也只放行改名那一位')
  assert.equal(store.sheets.get('demo')!.version, original.version)
  assert.equal(store.changes.get(undo.changeId)?.supersededBy, redo.changeId)
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.sheet.name, '季度汇报', '界面读到的也是新名字')
})

test('撤销改图纸名：不带编号（图纸页的“撤销”按钮）撤的是最近那一条改名；再撤一次是重做', async () => {
  const { kernel, store } = await startedTeam()
  const first = await kernel.command({ commandId: 'n1', sheetId: 'demo', type: 'sheet.rename', payload: { id: 'demo', name: '季报' } })
  assert.equal(first.ok, true)
  if (!first.ok) return
  const second = await kernel.command({ commandId: 'n2', sheetId: 'demo', type: 'sheet.rename', payload: { id: 'demo', name: '季度汇报' } })
  assert.equal(second.ok, true)
  if (!second.ok) return
  // 图纸页按钮上的提示说的是最近这一条。
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.deepEqual(view.undo, { available: true, label: `撤销：${second.note}` })

  const undo = await kernel.command({ commandId: 'u1', sheetId: 'demo', type: 'undo', payload: {} })
  assert.equal(undo.ok, true)
  if (!undo.ok) return
  assert.equal(store.sheets.get('demo')!.name, '季报', '撤的是最近那一条：回到上一步的名字，不是最初的名字')
  assert.equal(store.changes.get(second.changeId)?.supersededBy, undo.changeId)
  assert.equal(store.changes.get(first.changeId)?.supersededBy, undefined, '上一步的改名没被撤')

  // 最近一条本身是一次撤销：不带编号再撤一次，撤的就是它——重做。
  const redo = await kernel.command({ commandId: 'u2', sheetId: 'demo', type: 'undo', payload: {} })
  assert.equal(redo.ok, true)
  if (!redo.ok) return
  assert.match(redo.note, /^恢复了：图纸改名为「季度汇报」$/)
  assert.equal(store.sheets.get('demo')!.name, '季度汇报', '重做把最近那条改名的名字再写回去')
})

test('撤销：这一步没改东西（改成同一个名字）就如实拒绝——不写“撤销了”，撤销的机会也没被用掉', async () => {
  const { kernel, store } = await startedTeam()
  const original = store.sheets.get('demo')!
  const renamed = await kernel.command({ commandId: 'n1', sheetId: 'demo', type: 'sheet.rename', payload: { id: 'demo', name: original.name } })
  assert.equal(renamed.ok, true)
  if (!renamed.ok) return

  const undo = await kernel.command({ commandId: 'u1', sheetId: 'demo', type: 'undo', payload: {} })
  assert.equal(undo.ok, false)
  if (undo.ok) return
  assert.equal(undo.error.message, '这一步没改东西，没什么可撤的')
  // 什么都没记：没有一笔挂着这条命令号，那一笔改名也没被标成“撤过了”。
  assert.equal([...store.changes.entries()].some(([, c]) => c.command?.commandId === 'u1'), false)
  assert.equal(store.changes.get(renamed.changeId)?.supersededBy, undefined)
  // 机会还在：换带编号的调法再撤一次，还是同一句如实回答——不是“已经撤过了”。
  const again = await kernel.command({ commandId: 'u2', sheetId: 'demo', type: 'undo', payload: { changeId: renamed.changeId } })
  assert.equal(again.ok, false)
  if (again.ok) return
  assert.equal(again.error.message, '这一步没改东西，没什么可撤的')
})

// ---------- 试一次（negotiation-runtime §2.1）----------

test('试一次：话真的送到队长才算开始；记 run.started、图纸记下这一轮；不可撤销', async () => {
  const { kernel, store, agents, got, captain } = await startedTeam()
  const versionBefore = store.sheets.get('demo')!.version

  // 还没跑过：能点，图纸上没有进行中的一轮。
  const idle = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(idle.canRun, true)
  assert.equal(idle.run, undefined)

  const receipt = await kernel.command({ commandId: 'r1', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '做一份 10 页的季度汇报' } })
  assert.equal(receipt.ok, true)

  // 1）话送到了队长那里，不是别人；内容照 §2.1 的原文，带用户的原话。
  const toCaptain = agents.sent.filter((s) => s.node.nodeId === captain.id)
  assert.equal(toCaptain.length, 1, '给队长发了恰好一句')
  assert.match(toCaptain[0]!.text, /^\[通知\] 开始一轮。/)
  assert.match(toCaptain[0]!.text, /用户的要求：做一份 10 页的季度汇报/)
  assert.equal(agents.sent.filter((s) => s.node.nodeId !== captain.id).length, 0, '内核不替队长派活：队员一个字都没收到')

  // 2）图纸上有这一轮：编号、开始时刻、你的原话、那句“开始一轮”的消息编号（重启后对账用）。
  const sheet = store.sheets.get('demo')!
  assert.ok(sheet.run, '图纸要记下这一轮')
  assert.match(sheet.run!.id, /^run-/)
  assert.equal(sheet.run!.input, '做一份 10 页的季度汇报')
  // 图纸上记的回执 = 队长会话里真多出来的那一句的编号（重启后对账要靠它认出“这句送过了”）。从会话记录里读，不另记。
  const history = await agents.conversation({ sheetId: 'demo', nodeId: captain.id, sessionId: 's-captain', kind: 'captain', name: captain.name })
  const delivered = history.at(-1)!
  assert.equal(delivered.by, 'user')
  assert.match(delivered.text, /^\[通知\] 开始一轮。/)
  assert.equal(sheet.run!.promptMessageId, delivered.id)

  // 3）改动流：一条 run.started，带版本 +1（大改），图纸那一条写入里就有 run。
  const record = [...store.changes.entries()].map(([, c]) => c).find((c) => c.command?.commandId === 'r1')!
  assert.equal(record.kind, 'run.started')
  assert.equal(sheet.version, versionBefore + 1, '开始一轮是大改，版本 +1')
  const sheetWrite = record.after.find((w) => w.table === 'sheets')!
  assert.equal((sheetWrite.value as SheetRecord).run?.id, sheet.run!.id, '改动记录里就带着这一轮，重启重放一位不缺')

  // 4）开始过的试运行只能“再做一次”，抹不掉：撤销不可用。
  const view = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.undo.available, false)
  assert.equal(view.run?.startedAt, sheet.run!.startedAt)
  assert.equal(view.run?.costSoFar, '花费还没算', '钱的账还没有：如实说还没算，不编一个 0')

  // 5）界面收到了状态推送；队长身上挂一句“在读你的要求”。宿主还没报 running 的这一小会儿也不能画成
  //    “空闲 等着接活”——那看着就像点了没反应。
  assert.ok(got.pushes.some((p) => p.kind === 'sheet.changed'))
  const badge = view.nodes.find((n) => n.id === captain.id)!.badge
  assert.equal(badge.state, 'working')
  assert.match(`${badge.label} ${badge.note}`, /正在读你的要求/)
  assert.equal(view.sheet.status, 'working', '图纸跟着进“正在工作”，不是“一切照旧”')

  // 6）这一小会儿里不能再点：再点就给队长发第二句“开始一轮”。
  assert.equal(view.canRun, false, '刚点完、队长还没动：按钮已经暗掉')
  const twice = await kernel.command({ commandId: 'r1b', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '再点一次' } })
  assert.equal(twice.ok, false)
  assert.equal(agents.sent.filter((s) => s.node.nodeId === captain.id).length, 1, '队长只被叫了一次')
})

test('试一次：话没送到队长，就一个字都不记——图上不能显示在跑而实际没人动', async () => {
  const { kernel, store, agents, got } = await startedTeam()
  const before = [...store.changes.entries()].length
  const versionBefore = store.sheets.get('demo')!.version
  // run.start 只发一句话（给队长的“开始一轮”）。让假口子的下一句发不出去。
  agents.failNextSend = new Error('captain unreachable')
  const receipt = await kernel.command({ commandId: 'r2', sheetId: 'demo', type: 'run.start', payload: { id: 'demo' } })
  assert.equal(receipt.ok, false, '送不到就不能说开始了')
  assert.equal(store.sheets.get('demo')!.run, undefined, '图纸上一轮都没记')
  assert.equal(store.sheets.get('demo')!.version, versionBefore, '版本不动')
  assert.equal([...store.changes.entries()].length, before, '改动流一条没多')
  assert.equal([...store.changes.entries()].some(([, c]) => c.kind === 'run.started'), false)
  assert.equal(got.of('toast').length, 0, '不弹“开始了一轮”的提示')
})

test('试一次：上一轮还在跑就拒绝，按钮同时是暗的；队长收工、活都收回了才能再来一轮', async () => {
  const { kernel, agents, captain } = await startedTeam()
  const first = await kernel.command({ commandId: 'r3', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '第一轮' } })
  assert.equal(first.ok, true)
  // 队长正在干活（宿主报 running）：上一轮在跑。
  agents.setStatus('s-captain', true)
  const busy = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(busy.canRun, false, '在跑的时候按钮暗掉')
  const again = await kernel.command({ commandId: 'r4', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '第二轮' } })
  assert.equal(again.ok, false)
  if (!again.ok) {
    assert.equal(again.error.code, 'conflict')
    assert.match(again.error.message, /上一轮还没做完/)
  }
  assert.equal(agents.sent.filter((s) => s.node.nodeId === captain.id).length, 1, '队长没有被第二次叫起来')

  // 队长干完了、活也都收回了：可以再来一轮，图纸上换成新的一轮。
  agents.setStatus('s-captain', false)
  const idle = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(idle.canRun, true)
  const second = await kernel.command({ commandId: 'r5', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '第二轮' } })
  assert.equal(second.ok, true)
  assert.equal(agents.sent.filter((s) => s.node.nodeId === captain.id).length, 2)
  const runs = await kernel.read('getSheet', { id: 'demo' }) as SheetView
  assert.notEqual(runs.run?.id, idle.run?.id, '图纸上现在是新的一轮')
})

test('试一次：队伍还在组、队长还没出生、图纸先停着——都不开始，说的是人话', async () => {
  const agents = fakeAgents()
  const store = createMemoryStore()
  const kernel = new Kernel({ store, agents })
  await kernel.start()
  await kernel.importTeam(SPEC)

  // 刚搬进来：队伍还在组（图纸 assembling）。这是最先拦住的那一道。
  const assembling = await kernel.command({ commandId: 'r6', sheetId: 'demo', type: 'run.start', payload: { id: 'demo' } })
  assert.equal(assembling.ok, false)
  if (!assembling.ok) assert.match(assembling.error.message, /队伍还在组/)
  assert.equal((await kernel.read('getSheet', { id: 'demo' }) as SheetView).canRun, false, '组队的时候按钮暗掉')

  // 组好了、队长封印了，但队长还没有会话：还没出生。
  const team = kernel.teamOf('demo')!
  await kernel.sealCaptain('demo')
  const unborn = await kernel.command({ commandId: 'r7', sheetId: 'demo', type: 'run.start', payload: { id: 'demo' } })
  assert.equal(unborn.ok, false)
  if (!unborn.ok) assert.match(unborn.error.message, /还没上岗/)

  // 就位了：能点。
  await kernel.attachSession(team.captain!.id, 's-captain')
  for (const member of team.members) await kernel.attachSession(member.id, `s-${member.id}`)
  assert.equal((await kernel.read('getSheet', { id: 'demo' }) as SheetView).canRun, true, '就位了、没停着：能点')

  // 图纸先停着（直接把那一位写上：“先停下”这条命令是另一块还没做的）。
  await store.sheets.update('demo', (s) => ({ ...s, paused: true }))
  const paused = await kernel.command({ commandId: 'r8', sheetId: 'demo', type: 'run.start', payload: { id: 'demo' } })
  assert.equal(paused.ok, false)
  if (!paused.ok) assert.match(paused.error.message, /先停着/)
  assert.equal((await kernel.read('getSheet', { id: 'demo' }) as SheetView).canRun, false, '停着的时候按钮暗掉')

  assert.equal(agents.sent.length, 0, '三次都没开始，队长一个字没收到')
  assert.equal(store.sheets.get('demo')!.run, undefined, '图纸上没有一轮')
})

test('试一次：重启后这一轮还在，回执一位不缺（改动记录里就有它，重放不丢）', async () => {
  const store = createMemoryStore()
  const agents = fakeAgents()
  const first = await startedTeam({ store, agents })
  const receipt = await first.kernel.command({ commandId: 'r8', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '重启前开始的' } })
  assert.equal(receipt.ok, true)
  const landed = store.sheets.get('demo')!.run!
  assert.ok(landed.promptMessageId, '开始的时候记下了那句“开始一轮”的消息编号')

  // 冒充“记了、没写上”就崩了：改动记录标成没办完，图纸退回开始一轮之前的样子（记录里存着改之前的值）。
  // 只标“没办完”而表里已是改完的样子，重启只会被认成“早就写上了”，走不到重放那一步——测不到东西。
  const record = [...store.changes.entries()].map(([, c]) => c).find((c) => c.kind === 'run.started')!
  const sheetIndex = record.after.findIndex((w) => w.table === 'sheets')
  await store.sheets.put(record.after[sheetIndex]!.key, record.before[sheetIndex]!.value as SheetRecord)
  assert.equal(store.sheets.get('demo')!.run, undefined, '退回去了：图纸上这一轮没了')
  await store.changes.put(record.id, { ...record, applied: false })
  first.kernel.dispose()

  // 重启：内核按改动记录把它补回来——这一轮和它的消息编号都在，不是一份缺了回执的残缺记录。
  const second = new Kernel({ store, agents })
  await second.start()
  const after = store.sheets.get('demo')!.run!
  assert.deepEqual(after, landed, '重启后这一轮一位不缺：编号、时刻、原话、消息编号都在')
  assert.equal(store.changes.get(record.id)!.applied, true)
  assert.equal(store.sheets.get('demo')!.version, record.after[sheetIndex]!.value && (record.after[sheetIndex]!.value as SheetRecord).version, '版本也补回到 +1 之后')
  const view = await second.read('getSheet', { id: 'demo' }) as SheetView
  assert.equal(view.run?.id, landed.id, '界面上这一轮没有凭空消失')
})

test('试一次：“刚下”有保底——宿主一直不报队长动过，过了时限按钮亮回来，不会永远暗着', async () => {
  // 时钟由测试拨，不赌真实时间。
  const agents = fakeAgents()
  const store = createMemoryStore()
  let now = Date.parse('2026-12-01T10:00:00.000Z')
  const clock = { now: () => new Date(now).toISOString() }
  const kernel = new Kernel({ store, agents, clock })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const team = kernel.teamOf('demo')!
  await kernel.attachSession(team.captain!.id, 's-captain')
  for (const member of team.members) await kernel.attachSession(member.id, `s-${member.id}`)
  await kernel.sealCaptain('demo')
  const captainId = team.captain!.id
  const look = async (k: Kernel) => {
    const view = await k.read('getSheet', { id: 'demo' }) as SheetView
    return { badge: view.nodes.find((n) => n.id === captainId)!.badge, canRun: view.canRun }
  }

  assert.equal((await kernel.command({ commandId: 'g1', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '第一轮' } })).ok, true)
  const fresh = await look(kernel)
  assert.equal(fresh.badge.state, 'working')
  assert.match(fresh.badge.note, /在读你的要求/)
  assert.equal(fresh.canRun, false)

  // 时限之内重启：它确实还没为这一轮动过，照实说，按钮仍暗。
  now += 5 * 60 * 1000
  kernel.dispose()
  const restarted = new Kernel({ store, agents, clock })
  await restarted.start()
  const within = await look(restarted)
  assert.equal(within.badge.state, 'working', '时限之内：重启后仍在读你的要求')
  assert.equal(within.canRun, false)

  // 过了保底时限（§2.4 的 10 分钟）宿主还是一声没报：不再替它说“在读”，按钮亮回来，能再开始一轮。
  now += 6 * 60 * 1000
  const past = await look(restarted)
  assert.notEqual(past.badge.state, 'working')
  assert.equal(past.canRun, true, '保底：按钮亮回来')
  const again = await restarted.command({ commandId: 'g2', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '再来一轮' } })
  assert.equal(again.ok, true)
  assert.equal(again.ok, true)
  assert.equal(agents.sent.filter((s) => s.node.nodeId === captainId).length, 2)
})

test('试一次：两条同时到，只成立一条——第二条在队里看到的是第一条办完之后的样子（不给队长发第二句）', async () => {
  const { kernel, agents, captain, store } = await startedTeam()
  // 几乎同时按下两次（都不等第一条回执）。修之前：两条都在入队前读图，拿到同一份没有 run 的旧图，第二条照样放行。
  const [a, b] = await Promise.all([
    kernel.command({ commandId: 'q1', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '第一条' } }),
    kernel.command({ commandId: 'q2', sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input: '第二条' } }),
  ])
  const oks = [a, b].filter((r) => r.ok)
  assert.equal(oks.length, 1, `只有一条成立：${JSON.stringify([a, b])}`)
  const refused = [a, b].find((r) => !r.ok)
  assert.ok(refused !== undefined, '被拒绝的那一条也有回执')
  if (!refused.ok) {
    assert.equal(refused.error.code, 'conflict')
    assert.match(refused.error.message, /上一轮还没做完/)
  }
  // 队长只收到一句话；图纸上只记一轮，是被拒绝之外的另一条、落盘的是同一轮。
  const prompts = agents.sent.filter((s) => s.node.nodeId === captain.id && s.text.includes('开始一轮'))
  assert.equal(prompts.length, 1, '不给队长发第二句')
  const landed = store.sheets.get('demo')!.run!
  assert.equal(prompts[0]!.text.includes(landed.input), true, '落盘的那一轮就是队长收到的那一句')
  assert.equal([...store.changes.entries()].map(([, c]) => c).filter((c) => c.kind === 'run.started' && c.sheetId === 'demo').length, 1, '只记一笔')
})

test('试一次：保底到点主动推一次界面——不靠别的事件来推；重启后接着走；内核关掉闹钟清掉', async () => {
  // 时钟和闹钟都由测试拨：闹钟多久响照内核的时钟算，不用等真的过去十分钟。
  const agents = fakeAgents()
  const store = createMemoryStore()
  let now = Date.parse('2026-12-01T10:00:00.000Z')
  let serial = 0
  const alarms = new Map<number, { due: number; ring: () => void }>()
  const clock: ClockPort = {
    now: () => new Date(now).toISOString(),
    after(ms, ring) {
      const id = ++serial
      alarms.set(id, { due: now + ms, ring })
      return () => { alarms.delete(id) }
    },
  }
  // 时间往前拨 ms 毫秒；到点的闹钟一路响完。
  const advance = (ms: number): void => {
    now += ms
    for (;;) {
      const due = [...alarms].find(([, alarm]) => alarm.due <= now)
      if (due === undefined) return
      alarms.delete(due[0])
      due[1].ring()
    }
  }
  type Changed = Extract<Push, { kind: 'sheet.changed' }>
  const views = (c: Collector): Changed[] => c.pushes.filter((p): p is Changed => p.kind === 'sheet.changed' && p.sheetId === 'demo')
  const start = (k: Kernel, n: string, input: string) => k.command({ commandId: n, sheetId: 'demo', type: 'run.start', payload: { id: 'demo', input } })

  const kernel = new Kernel({ store, agents, clock })
  await kernel.start()
  await kernel.importTeam(SPEC)
  const team = kernel.teamOf('demo')!
  await kernel.attachSession(team.captain!.id, 's-captain')
  for (const member of team.members) await kernel.attachSession(member.id, `s-${member.id}`)
  await kernel.sealCaptain('demo')
  const captainId = team.captain!.id
  const got = collector()
  kernel.subscribe(got.on)

  assert.equal((await start(kernel, 'x1', '第一轮')).ok, true)
  // 话送到之后的那次推送：队长还在“读你的要求”，闹钟上着一个。
  const first = views(got).at(-1)!
  assert.equal(first.view.nodes.find((n) => n.id === captainId)!.badge.state, 'working')
  assert.equal(first.view.canRun, false)
  assert.equal(alarms.size, 1)

  // 宿主一声不报。离时限还差一毫秒：没到点，不推。
  got.pushes.length = 0
  advance(10 * 60 * 1000 - 1)
  assert.equal(views(got).length, 0, '没到点不推')
  // 到点：没有人来读、没有别的事件，内核自己推一次——不再替它说“在读”，按钮亮回来。
  // 修之前：内核没有闹钟，保底只在有人来读的时候才算数，界面一直停在“正在工作、按钮暗着”。
  advance(1)
  const pushed = views(got)
  assert.equal(pushed.length, 1, `到点推了 ${pushed.length} 次图纸`)
  assert.notEqual(pushed[0]!.view.nodes.find((n) => n.id === captainId)!.badge.state, 'working', '不再替它说在读')
  assert.equal(pushed[0]!.view.canRun, true, '按钮亮回来')
  assert.deepEqual(pushed[0]!.changes, [], '这不是一笔改动')
  assert.equal(alarms.size, 0, '响过的闹钟不再上')
  // 之后再拨多久也不重复推。
  got.pushes.length = 0
  advance(60 * 1000)
  assert.equal(views(got).length, 0, '同一个到点只推一次')

  // 再开一轮，走到一半重启：闹钟接着走，到点照样推（那时还没有别的事件来推）。
  assert.equal((await start(kernel, 'x2', '第二轮')).ok, true)
  advance(5 * 60 * 1000)
  assert.equal(alarms.size, 1)
  kernel.dispose()
  assert.equal(alarms.size, 0, '关掉内核，闹钟清掉')
  const restarted = new Kernel({ store, agents, clock })
  await restarted.start()
  assert.equal(alarms.size, 1, '重启时给图纸上记着的那一轮重新上闹钟')
  const late = collector()
  restarted.subscribe(late.on)
  advance(5 * 60 * 1000)
  const restored = views(late)
  assert.equal(restored.length, 1, `重启后到点推了 ${restored.length} 次图纸`)
  assert.notEqual(restored[0]!.view.nodes.find((n) => n.id === captainId)!.badge.state, 'working')
  assert.equal(restored[0]!.view.canRun, true, '重启后按钮也亮回来')

  // 还没到点就关掉：闹钟清掉，之后不再推。
  assert.equal((await start(restarted, 'x3', '第三轮')).ok, true)
  assert.equal(alarms.size, 1)
  restarted.dispose()
  assert.equal(alarms.size, 0)
  late.pushes.length = 0
  advance(20 * 60 * 1000)
  assert.equal(views(late).length, 0, '关掉之后不再推')
})

// ---------- 出错留痕（W284 的 C）：队员身上带着标记，图纸据此说“需要你”，不只走一闪而过的提示条 ----------

/** 一般出错时“你能做什么”那一句（内核现有的；字待 Athena 定）。 */
const PROBLEM_HINT = '过一会儿再看；还在的话，看看过程记录'
const sheetViewOf = async (kernel: Kernel): Promise<SheetView> => kernel.read('getSheet', { id: 'demo' }) as Promise<SheetView>
const needsYouOf = async (kernel: Kernel): Promise<number | undefined> =>
  ((await kernel.read('listSheets', {})) as SheetSummary[]).find((s) => s.id === 'demo')?.counts.needsYou
const systemNotesOf = async (kernel: Kernel, nodeId: string): Promise<string[]> =>
  (await kernel.read('getConversation', { sheetId: 'demo', target: JSON.stringify({ kind: 'node', id: nodeId }) }) as { messages: Array<{ by: string; text: string }> })
    .messages.filter((m) => m.by === 'system').map((m) => m.text)
/** 过程记录里“出问题”记了几笔（flow.problem）。 */
const problemsIn = (store: ReturnType<typeof createMemoryStore>): number => [...store.changes.entries()].filter(([, change]) => change.kind === 'flow.problem').length
/** 内核记那条系统说明要先拿位置，晚几毫秒；等它落定。 */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
const badgeOf = (view: SheetView, id: string): { state: string; note: string } => {
  const badge = view.nodes.find((n) => n.id === id)!.badge
  return { state: badge.state, note: badge.note }
}

test('队员出错：图纸说“需要你”、底栏不再写“一切正常”、页头下留一条常驻说明、总目录数上它；图纸那一下排在提示条前面', async () => {
  const { kernel, store, agents, got, members } = await startedTeam()
  const jia = members[0]!
  const yi = members[1]!
  try {
    const before = await sheetViewOf(kernel)
    assert.equal(before.sheet.status, 'idle')
    assert.equal(before.standingNotice, undefined, '没出错就没有说明，这一位整个不在')
    assert.equal(await needsYouOf(kernel), 0)
    got.pushes.length = 0

    // 宿主报甲出错了（和修之前一模一样的事件）。
    const PROBLEM = '「甲」遇到一个问题：连不上 AI'
    agents.fail(`s-${jia.id}`, '连不上 AI')
    await settle()
    const view = await sheetViewOf(kernel)
    assert.deepEqual(badgeOf(view, jia.id), { state: 'needs-you', note: '遇到一个问题：连不上 AI' }, '甲的角标')
    assert.equal(view.sheet.status, 'needs-you', '图纸知道这位队员身上刚出过错')
    assert.equal(view.statusLine, PROBLEM, '底栏说这一句，不再写“一切正常”')
    assert.deepEqual(view.standingNotice, { reason: 'node-problem', message: PROBLEM, whatYouCanDo: PROBLEM_HINT }, '页头下的常驻说明：整句，界面照抄')
    assert.equal(await needsYouOf(kernel), 1, '总目录“需要我”数上它')
    assert.equal(view.canRun, true, '队员出一回错不该暗掉“试一次”：可能只是网络抖了一下')
    // 以前就有的三样一样不少：对话里的系统说明、过程记录那一笔、提示条。标记先立先推：图纸那一下在提示条前面。
    assert.deepEqual(await systemNotesOf(kernel, jia.id), [PROBLEM])
    assert.equal(problemsIn(store), 1)
    const sheetPush = got.pushes.findIndex((p) => p.kind === 'sheet.changed' && p.sheetId === 'demo' && p.view.standingNotice !== undefined)
    const toastPush = got.pushes.findIndex((p) => p.kind === 'error')
    assert.ok(sheetPush >= 0, '推过一张带说明的图纸')
    assert.ok(toastPush > sheetPush, `图纸该先于提示条说话；实际次序：${got.pushes.map((p) => p.kind).join(', ')}`)

    // 乙也出错了：说明条还是排在前面的那一位的（多位同时带着时怎么说，待 Athena 定；现在如实给第一位）。两位各算一件。
    agents.fail(`s-${yi.id}`, '超时了')
    await settle()
    const both = await sheetViewOf(kernel)
    assert.deepEqual(both.standingNotice, { reason: 'node-problem', message: PROBLEM, whatYouCanDo: PROBLEM_HINT })
    assert.deepEqual(badgeOf(both, yi.id), { state: 'needs-you', note: '遇到一个问题：超时了' })
    assert.equal(await needsYouOf(kernel), 2)
    assert.equal(problemsIn(store), 2)
  } finally {
    kernel.dispose()
  }
})

test('出过错之后：宿主只报“闲着”不清标记（不然说明当场就没了）；报“在干活”才清，推给界面', async () => {
  const { kernel, agents, got, members } = await startedTeam()
  const jia = members[0]!
  const sessionId = `s-${jia.id}`
  try {
    agents.fail(sessionId, '连不上 AI')
    await settle()
    assert.equal((await sheetViewOf(kernel)).sheet.status, 'needs-you')
    // 出错之后宿主紧接着报的就是“闲着”：那不是好了。
    agents.setStatus(sessionId, false)
    await settle()
    assert.equal((await sheetViewOf(kernel)).standingNotice?.message, '「甲」遇到一个问题：连不上 AI', '报“闲着”说明还在')
    assert.equal(await needsYouOf(kernel), 1)
    // 在干活了：标记当场清、推给界面。
    got.pushes.length = 0
    agents.setStatus(sessionId, true)
    const working = await sheetViewOf(kernel)
    assert.equal(working.sheet.status, 'working')
    assert.equal(working.standingNotice, undefined, '它又动起来了，说明自己没了')
    assert.deepEqual(badgeOf(working, jia.id).state, 'working')
    assert.equal(await needsYouOf(kernel), 0)
    assert.ok(got.pushes.some((p) => p.kind === 'sheet.changed' && p.sheetId === 'demo' && p.view.standingNotice === undefined), '清掉这件事推给了界面')
    // 干完了回“闲着”：说明不回来。
    agents.setStatus(sessionId, false)
    const idle = await sheetViewOf(kernel)
    assert.equal(idle.sheet.status, 'idle')
    assert.equal(idle.standingNotice, undefined)
    assert.deepEqual(badgeOf(idle, jia.id), { state: 'idle', note: '等着接活' })
  } finally {
    kernel.dispose()
  }
})

test('出过错之后：它自己说话了，标记清', async () => {
  const { kernel, agents, members } = await startedTeam()
  const jia = members[0]!
  const sessionId = `s-${jia.id}`
  try {
    agents.fail(sessionId, '连不上 AI')
    await settle()
    assert.equal(await needsYouOf(kernel), 1)
    agents.reply(sessionId, '好了，刚才只是断了一下')
    await settle()
    const view = await sheetViewOf(kernel)
    assert.equal(view.standingNotice, undefined, '它说话了，身上那件事到此为止')
    assert.equal(view.sheet.status, 'idle')
    assert.equal(await needsYouOf(kernel), 0)
  } finally {
    kernel.dispose()
  }
})

test('出过错之后：适配层把它叫活了（onReady），标记清、推给界面', async () => {
  const { kernel, agents, got, members } = await startedTeam()
  const jia = members[0]!
  const sessionId = `s-${jia.id}`
  try {
    agents.fail(sessionId, '连不上 AI')
    await settle()
    assert.equal(await needsYouOf(kernel), 1)
    got.pushes.length = 0
    agents.ready(sessionId)
    const view = await sheetViewOf(kernel)
    assert.equal(view.standingNotice, undefined)
    assert.equal(await needsYouOf(kernel), 0)
    assert.ok(got.pushes.some((p) => p.kind === 'sheet.changed' && p.sheetId === 'demo' && p.view.standingNotice === undefined), '叫活了这件事推给了界面')
    // 没带标记的队员报 ready：没什么可清，也不白推一张图纸。
    got.pushes.length = 0
    agents.ready(sessionId)
    assert.equal(got.pushes.length, 0)
  } finally {
    kernel.dispose()
  }
})

test('同一件错反复报：标记不重写、过程记录只记一笔、提示条只弹一次；换了一句才再记', async () => {
  const { kernel, store, agents, got, members } = await startedTeam()
  const jia = members[0]!
  const sessionId = `s-${jia.id}`
  try {
    agents.fail(sessionId, '连不上 AI')
    await settle()
    agents.fail(sessionId, '连不上 AI')
    agents.fail(sessionId, '连不上 AI')
    await settle()
    assert.equal(problemsIn(store), 1, `同一句、中间没好过，过程记录只该有一笔；实际 ${problemsIn(store)}`)
    assert.equal(got.of('error').length, 1, `提示条只该弹一次；实际 ${got.of('error').length}`)
    assert.deepEqual(await systemNotesOf(kernel, jia.id), ['「甲」遇到一个问题：连不上 AI'])
    // 换了一句：是另一件事，再记。
    agents.fail(sessionId, '连不上网络')
    await settle()
    assert.equal(problemsIn(store), 2)
    assert.equal((await sheetViewOf(kernel)).statusLine, '「甲」遇到一个问题：连不上网络')
    // 中间好过了（在干活），同一句再来也算新的。
    agents.setStatus(sessionId, true)
    assert.equal((await sheetViewOf(kernel)).standingNotice, undefined)
    agents.fail(sessionId, '连不上网络')
    await settle()
    assert.equal(problemsIn(store), 3)
    assert.equal((await sheetViewOf(kernel)).statusLine, '「甲」遇到一个问题：连不上网络')
  } finally {
    kernel.dispose()
  }
})

test('没有 AI 可用那一路（适配层给的定稿整句）：说明照原样给、角标后不带“遇到一个问题”、不另弹提示条；“试一次”不暗', async () => {
  const { kernel, store, agents, got, captain } = await startedTeam()
  // 这两句是测试自己的（产品那两句在适配层 phrases.ts）。
  const SAID = { message: '现在用不了 AI：这支队伍还没配 AI', whatYouCanDo: '去设置里选一个模型' }
  try {
    assert.equal((await sheetViewOf(kernel)).canRun, true)
    agents.fail('s-captain', SAID.message, SAID)
    await settle()
    const view = await sheetViewOf(kernel)
    assert.deepEqual(badgeOf(view, captain.id), { state: 'needs-you', note: SAID.message }, '队长角标后面就是那句整话')
    assert.equal(view.sheet.status, 'needs-you')
    assert.equal(view.statusLine, SAID.message, '底栏写那句整话')
    assert.deepEqual(view.standingNotice, { reason: 'node-problem', message: SAID.message, whatYouCanDo: SAID.whatYouCanDo }, '说明两行都是定稿的整句，不拼')
    assert.equal(await needsYouOf(kernel), 1)
    // 回执、底栏、页头下的说明已经说了：不另发提示条。
    assert.equal(got.of('error').length, 0, `这一路不该发提示条；实际 ${got.of('error').length}`)
    // 对话里的系统说明和过程记录那一笔照旧有（带名字，内核的老规矩）。
    assert.deepEqual(await systemNotesOf(kernel, captain.id), [`「队长」遇到一个问题：${SAID.message}`])
    assert.equal(problemsIn(store), 1)
    // “试一次”不暗：暗了，用户配好模型之后就没法再试，标记也就没人来清（它只在队长被叫活时清）。
    assert.equal(view.canRun, true)
    // 同一句再报：不重记。
    agents.fail('s-captain', SAID.message, SAID)
    await settle()
    assert.equal(problemsIn(store), 1)
    // 队长被叫活了：说明没了。
    agents.ready('s-captain')
    const back = await sheetViewOf(kernel)
    assert.equal(back.standingNotice, undefined)
    assert.equal(back.sheet.status, 'idle')
    assert.equal(await needsYouOf(kernel), 0)
  } finally {
    kernel.dispose()
  }
})

test('coldCaptains()：回的是此刻冷着的队长——活着的、图纸停着的、母体那张空壳都不算', async () => {
  const agents = fakeAgents()
  const { kernel, store } = await startedTeam({ agents })
  try {
    assert.deepEqual(kernel.coldCaptains(), [], '假口子里大家都活着')
    // 宿主重启了：一个活着的都没有。
    agents.status = () => ({ live: false, running: false })
    const captain = kernel.teamOf('demo')!.captain!
    assert.deepEqual(kernel.coldCaptains(), [refOf(captain)], '只有队长：队员不归这件事管')
    // 图纸停着：用户让它先停，不去叫。
    await store.sheets.update('demo', (sheet) => ({ ...sheet, paused: true }))
    assert.deepEqual(kernel.coldCaptains(), [], '停着的图纸不算')
    await store.sheets.update('demo', (sheet) => ({ ...sheet, paused: false }))
    assert.deepEqual(kernel.coldCaptains(), [refOf(captain)])
    // 队伍还没出生（队长没有会话编号）：没什么可叫的。
    const unborn = new Kernel({ store: createMemoryStore(), agents: fakeAgents(), log: { info: () => {}, warn: () => {}, error: (m) => console.error(m) } })
    try {
      await unborn.start()
      await unborn.importTeam(SPEC)
      assert.deepEqual(unborn.coldCaptains(), [], '没出生的队长不算；母体那张空壳图纸没有队长，也不出东西')
    } finally {
      unborn.dispose()
    }
  } finally {
    kernel.dispose()
  }
})
