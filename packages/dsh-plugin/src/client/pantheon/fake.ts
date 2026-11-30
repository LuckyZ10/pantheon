/**
 * 假后台：PantheonClient 的内存实现。
 *
 * 为什么要有它：Atlas 的真后台还没到，界面不能等。这一个文件照 contracts.md 的
 * 接口形状返回假数据，数据照 validate-pantheon.md 步 2 的样子摆七位神。
 * 界面只和 PantheonClient 说话，所以真后台到的那天，只换这一个文件的实现。
 *
 * 它刻意“像真的”：命令会改数据、会推推送；有一个定时器模拟队员状态在变。
 * 所有给人看的字都在这里生成（后台的职责），界面一个字不拼。
 */
import type {
  AnnotationView,
  Command,
  CommandReceipt,
  Conversation,
  ConversationTarget,
  DomainView,
  EdgeView,
  ErrorCode,
  LogEntry,
  Message,
  MotherView,
  NegotiationView,
  NodeView,
  PantheonClient,
  Push,
  RequirementView,
  SheetStatus,
  SheetSummary,
  SheetView,
} from './types.ts'

const now = () => new Date().toISOString()
let seq = 0
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`

// ---------- 七位神 ----------
// 名字、一句话职责照 AGENTS.md。色相槽位后台分配：队长用 0（蓝），其余轮流。
type Seed = { id: string; name: string; duty: string; x: number; y: number; accent: 0 | 1 | 2 | 3 | 4 }
const GODS: Seed[] = [
  { id: 'prometheus', name: 'Prometheus', duty: '产品经理：让不懂代码的人也能造软件', x: 150, y: 268, accent: 2 },
  { id: 'daedalus', name: 'Daedalus', duty: '架构师：设计协商式运行时内核与所有契约', x: 420, y: 268, accent: 1 },
  { id: 'iris', name: 'Iris', duty: '前端开发：画布与一切看得见的交互', x: 690, y: 268, accent: 3 },
  { id: 'atlas', name: 'Atlas', duty: '后端开发：超图模型、协商运行时、托管基座', x: 150, y: 420, accent: 4 },
  { id: 'athena', name: 'Athena', duty: 'UI 设计：把计算机的复杂藏进人的直觉', x: 420, y: 420, accent: 1 },
  { id: 'hestia', name: 'Hestia', duty: '开源管家：守着万神殿的家', x: 690, y: 420, accent: 2 },
]

const INHERITED: { id: string; name: string; gives: string; accent: 0 | 1 | 2 | 3 | 4; frame: { x: number; y: number; w: number; h: number } }[] = [
  { id: 'pantheon-canvas', name: '画布', gives: '在图上看得见、点得开、改得回', accent: 1, frame: { x: 36, y: 170, w: 940, h: 400 } },
  { id: 'pantheon-llm', name: '大模型管理', gives: '用哪档 AI、最多商量几轮、花了多少记着账', accent: 0, frame: { x: 60, y: 194, w: 892, h: 352 } },
  { id: 'pantheon-toolbox', name: '工具箱', gives: '会用的工具：读文件、写文件、上网查', accent: 2, frame: { x: 84, y: 218, w: 844, h: 304 } },
]

const SETTING_LLM = [
  { key: 'maxRounds', label: '最多商量几轮', value: 5, kind: 'number' as const, unit: '轮', min: 1, max: 10, scope: 'sheet' as const, locked: false },
  { key: 'aiTier', label: '回答问题的 AI', value: 'smart', kind: 'choice' as const, choices: [{ value: 'smart', label: '聪明款' }, { value: 'smarter', label: '更聪明的' }], scope: 'sheet' as const, locked: false },
]

// ---------- 一张图纸的真相（存储模型的极简版，只为了能投影） ----------
type UndoEntry = { id: string; note: string; undoable: boolean; restore: () => void }
type SheetState = {
  id: string
  name: string
  purpose: string
  version: number
  status: SheetStatus
  isMother: boolean
  assembling: boolean
  openedAt: string
  nodes: NodeView[]
  domains: DomainView[]
  edges: EdgeView[]
  annotations: AnnotationView[]
  negotiations: NegotiationView[]
  undoStack: UndoEntry[]
  redoStack: UndoEntry[]
  conversations: Map<string, { messages: Message[]; requirements: RequirementView[] }>
  log: LogEntry[]
}

function badgeFor(id: string): NodeView['badge'] {
  const m: Record<string, [NodeView['badge']['state'], string, string]> = {
    prometheus: ['idle', '空闲', '等着接活'],
    daedalus: ['working', '正在工作', '正在把契约里“商量怎么取话”那段再想清楚一点'],
    iris: ['idle', '空闲', '等着接活'],
    atlas: ['working', '正在工作', '正在造内核的储物柜'],
    athena: ['idle', '空闲', '等着接活'],
    hestia: ['idle', '空闲', '等着接活'],
  }
  const [state, label, note] = m[id] ?? ['idle', '空闲', '等着接活']
  return { state: state as NodeView['badge']['state'], label, note }
}

function buildPantheon(): SheetState {
  const nodes: NodeView[] = GODS.map((g) => ({
    id: g.id,
    kind: 'worker',
    name: g.name,
    duty: g.duty,
    accent: g.accent,
    badge: badgeFor(g.id),
    domains: [],
    layout: { x: g.x, y: g.y },
    departed: false,
    can: { talk: true, annotate: true, depart: true, requirements: true },
  }))
  const captainNode: NodeView = {
    id: 'hermes',
    kind: 'captain',
    name: 'Hermes',
    duty: '领袖：翻译意图、分派任务、仲裁磨合、把决策带回给用户',
    accent: 0,
    badge: { state: 'idle', label: '空闲', note: '等着接活' },
    domains: [],
    // 队长站在自己框的正上方：线从它往下扇形展开到每位神，不穿过别人的卡片
    layout: { x: 400, y: 40 },
    departed: false,
    can: { talk: true, annotate: true, depart: false, requirements: true },
  }

  const memberIds = nodes.map((n) => n.id)
  const inherited: DomainView[] = INHERITED.map((d) => ({
    id: d.id,
    name: d.name,
    gives: d.gives,
    accent: d.accent,
    origin: 'inherited',
    fromName: '万神殿',
    locked: true,
    shape: 'frame',
    members: [...memberIds, 'hermes'],
    layout: { ...d.frame },
    settings: d.id === 'pantheon-llm' ? SETTING_LLM : [],
  }))
  // 队长的框：derived ← mother/lead，成员是六位神（队长自己站框上）
  const captain: DomainView = {
    id: 'pantheon-captain',
    name: '万神殿',
    gives: '带队伍的规矩：分派、守上限、仲裁、带回决策',
    accent: 0,
    origin: 'derived',
    fromName: '领袖',
    locked: false,
    shape: 'frame',
    ownerId: 'hermes',
    members: memberIds,
    layout: { x: 100, y: 242, w: 812, h: 324 },
    settings: [],
  }

  for (const n of [...nodes, captainNode]) {
    n.domains = [...inherited, captain]
      .filter((d) => d.members.includes(n.id))
      .map((d) => ({ id: d.id, name: d.name, inFrame: d.id === captain.id, gives: d.gives }))
  }

  // 连线：队长派活给每位神（任务单），固定存在
  const edges: EdgeView[] = nodes.map((n) => ({
    id: `edge-hermes-${n.id}`,
    from: 'hermes',
    to: n.id,
    state: 'connected',
    label: `Hermes 把任务单交给 ${n.name}`,
    contract: { what: '任务单', terms: ['写明找谁、做什么、交回什么'], version: 1 },
    flow: n.badge.state === 'working' ? 'flowing' : 'none',
    flowingThing: n.badge.state === 'working' ? '一张任务单' : undefined,
    can: { disconnect: true, reconnect: false, remove: false, annotate: true, retarget: false },
  }))

  return {
    id: 'pantheon',
    name: '万神殿',
    purpose: '造平台、造团队',
    version: 1,
    status: 'working',
    isMother: false,
    assembling: false,
    openedAt: now(),
    nodes: [...nodes, captainNode],
    domains: [...inherited, captain],
    edges,
    annotations: [],
    negotiations: [],
    undoStack: [],
    redoStack: [],
    conversations: new Map(),
    log: [
      { at: now(), text: '七位神都搬进来了', kind: 'ok' },
      { at: now(), text: 'Daedalus 开始想“商量怎么取话”', kind: 'busy' },
      { at: now(), text: 'Atlas 开始造储物柜', kind: 'busy' },
    ],
  }
}

// ---------- 投影：存储 → SheetView ----------
function statusLineOf(s: SheetState): string {
  const working = s.nodes.filter((n) => n.badge.state === 'working').length
  const negotiating = s.nodes.filter((n) => n.badge.state === 'negotiating').length
  const needs = s.nodes.filter((n) => n.badge.state === 'needs-you').length
  const idle = s.nodes.filter((n) => n.badge.state === 'idle').length
  const inherited = s.domains.filter((d) => d.origin === 'inherited').length
  const parts: string[] = []
  if (needs) parts.push(`需要你定 ${needs} 件事`)
  if (negotiating) parts.push(`正在商量 ${negotiating} 件事，不用你管`)
  if (working) parts.push(`${working} 位队员正在工作`)
  if (!working && !negotiating && !needs) parts.push('一切正常')
  if (idle) parts.push(`${idle} 位队员等着接活`)
  parts.push(`继承 ${inherited} 个圈`)
  return parts.join(' · ')
}

function sheetStatusOf(s: SheetState): SheetStatus {
  if (s.assembling) return 'assembling'
  if (s.nodes.some((n) => n.badge.state === 'needs-you')) return 'needs-you'
  if (s.nodes.some((n) => n.badge.state === 'negotiating')) return 'negotiating'
  if (s.nodes.some((n) => n.badge.state === 'working' || n.badge.state === 'fixing')) return 'working'
  return 'idle'
}

function project(s: SheetState, total: number, index: number): SheetView {
  const status = sheetStatusOf(s)
  return {
    apiVersion: 1,
    sheet: { id: s.id, name: s.name, purpose: s.purpose, version: s.version, status, isMother: s.isMother, assembling: s.assembling },
    statusLine: statusLineOf(s),
    header: { name: s.name, index, total },
    inherited: s.domains.filter((d) => d.origin === 'inherited'),
    own: s.domains.filter((d) => d.origin === 'own'),
    captain: s.domains.find((d) => d.id === 'pantheon-captain')!,
    nodes: s.nodes,
    edges: s.edges,
    annotations: s.annotations,
    negotiations: s.negotiations,
    undo: s.undoStack.length
      ? { available: true, label: `撤销：${s.undoStack[s.undoStack.length - 1].note}` }
      : { available: false, label: '没有可以撤销的了' },
    canRun: !s.assembling,
    deliveries: [],
  }
}

function summaryOf(s: SheetState): SheetSummary {
  const status = sheetStatusOf(s)
  const label: Record<SheetStatus, string> = {
    idle: '一切正常', working: '正在工作', negotiating: '正在商量', 'needs-you': '需要你', paused: '先停着', done: '做好了', assembling: '正在组队',
  }
  return {
    id: s.id,
    name: s.name,
    purpose: s.purpose,
    status,
    statusLabel: label[status],
    counts: {
      working: s.nodes.filter((n) => n.badge.state === 'working').length,
      negotiating: s.nodes.filter((n) => n.badge.state === 'negotiating').length,
      needsYou: s.nodes.filter((n) => n.badge.state === 'needs-you').length,
      freshLessons: 0,
      pendingPits: s.annotations.filter((a) => a.kind === 'pit' && (a.status === 'open' || a.status === 'pending')).length,
    },
    members: s.nodes.map((n) => ({ name: n.name, duty: n.duty })),
    domains: s.domains.filter((d) => d.origin === 'own').length,
    inherited: s.domains.filter((d) => d.origin === 'inherited').length,
    openedAt: s.openedAt,
    isMother: s.isMother,
  }
}

// ---------- 假后台 ----------
export function createFakePantheonClient(): PantheonClient {
  const sheets = new Map<string, SheetState>()
  sheets.set('pantheon', buildPantheon())
  const order = ['pantheon']
  const listeners = new Set<(p: Push) => void>()
  let timer: ReturnType<typeof setInterval> | null = null

  const emit = (p: Push) => { for (const l of listeners) l(p) }
  const idx = (id: string) => order.indexOf(id) + 1
  const pushSheet = (s: SheetState, changes: { id: string; note: string; undoable: boolean }[] = [], extra: Partial<Push> = {}) =>
    emit({ kind: 'sheet.changed', sheetId: s.id, view: project(s, order.length, idx(s.id)), changes, ...extra } as Push)
  const pushList = () => emit({ kind: 'sheet.list', sheets: order.map((id) => summaryOf(sheets.get(id)!)) })
  const pushStatus = (s: SheetState) => emit({ kind: 'sheet.status', sheetId: s.id, status: sheetStatusOf(s), statusLine: statusLineOf(s) })
  const toast = (s: SheetState, text: string, changeId?: string, undoable = !!changeId) =>
    emit({ kind: 'toast', sheetId: s.id, changeId, text, undoable })

  const convKey = (t: ConversationTarget) => (t.kind === 'captain' ? 'captain' : `${t.kind}:${t.id}`)
  const convOf = (s: SheetState, t: ConversationTarget) => {
    const k = convKey(t)
    if (!s.conversations.has(k)) s.conversations.set(k, { messages: [], requirements: [] })
    return s.conversations.get(k)!
  }
  const targetNode = (s: SheetState, t: ConversationTarget) =>
    t.kind === 'captain' ? s.nodes.find((n) => n.id === 'hermes') : t.kind === 'node' ? s.nodes.find((n) => n.id === t.id) : undefined

  // 改一处 + 记一笔可撤销的
  function commit(s: SheetState, note: string, restore: () => void, undoable = true): string {
    const id = uid('chg')
    s.version += 1
    s.redoStack = []
    if (undoable) s.undoStack.push({ id, note, undoable, restore })
    return id
  }

  function reply(s: SheetState, t: ConversationTarget, text: string, change?: Message['change']) {
    const c = convOf(s, t)
    const m: Message = { id: uid('m'), by: 'node', text, at: now(), change }
    c.messages.push(m)
    s.log.push({ at: now(), text: `${targetNode(s, t)?.name ?? '它'}：${text}`, kind: change ? 'ok' : 'busy' })
    emit({ kind: 'conversation', sheetId: s.id, target: t, messages: [...c.messages], requirements: c.requirements, status: targetNode(s, t)?.badge.state })
  }

  // 定时发事件：让图“活”起来。每 4 秒挑一位空闲的神去干活，过一会儿干完。
  function tick() {
    const s = sheets.get('pantheon')
    if (!s) return
    const idle = s.nodes.filter((n) => n.id !== 'hermes' && n.badge.state === 'idle')
    const working = s.nodes.filter((n) => n.badge.state === 'working')
    if (idle.length && (working.length === 0 || Math.random() < 0.4)) {
      const n = idle[Math.floor(Math.random() * idle.length)]
      n.badge = { state: 'working', label: '正在工作', note: `正在做 Hermes 派的活` }
      const e = s.edges.find((x) => x.to === n.id)
      if (e) { e.flow = 'flowing'; e.flowingThing = '一张任务单' }
      s.log.push({ at: now(), text: `${n.name} 开始干活`, kind: 'busy' })
      commit(s, `${n.name} 开始干活`, () => {}, false)
      pushSheet(s)
      pushStatus(s)
      emit({ kind: 'conversation', sheetId: s.id, target: { kind: 'node', id: n.id }, messages: [...convOf(s, { kind: 'node', id: n.id }).messages], status: 'working' })
    } else if (working.length) {
      const n = working[Math.floor(Math.random() * working.length)]
      n.badge = { state: 'idle', label: '空闲', note: '等着接活' }
      const e = s.edges.find((x) => x.to === n.id)
      if (e) { e.flow = 'none'; e.flowingThing = undefined }
      s.log.push({ at: now(), text: `${n.name} 做好了手里的话，等着接活`, kind: 'ok' })
      commit(s, `${n.name} 做好了`, () => {}, false)
      pushSheet(s)
      pushStatus(s)
      emit({ kind: 'conversation', sheetId: s.id, target: { kind: 'node', id: n.id }, messages: [...convOf(s, { kind: 'node', id: n.id }).messages], status: 'idle' })
    }
  }

  const client: PantheonClient = {
    async listSheets() { return order.map((id) => summaryOf(sheets.get(id)!)) },
    async getSheet(id) {
      const s = sheets.get(id)
      if (!s) throw new Error('no such sheet')
      return project(s, order.length, idx(id))
    },
    async listDeliveries() { return [] },
    async getConversation(sheetId, target) {
      const s = sheets.get(sheetId)!
      const c = convOf(s, target)
      const n = targetNode(s, target)
      return {
        title: n?.name ?? '圈',
        subtitle: n ? (n.kind === 'captain' ? '这个项目的总管，帮你张罗全队' : n.duty) : '',
        status: n ? { state: n.badge.state, note: n.badge.note } : undefined,
        messages: [...c.messages],
        more: false,
        requirements: [...c.requirements],
        quickReplies: ['你现在在做什么？', '提一个新要求', '让它改回来'],
        canSend: !!n?.can.talk,
      } satisfies Conversation
    },
    async uploadFile(_sheetId, file) { return { id: uid('f'), name: file.name, size: file.size } },
    async getNode(sheetId, nodeId) {
      const s = sheets.get(sheetId)!
      const v = s.nodes.find((n) => n.id === nodeId)!
      return { view: v, cognition: [], tools: [{ name: '读文件', present: true }, { name: '写文件', present: true }, { name: '上网查', present: false }] }
    },
    async getNegotiation(id) {
      const s = sheets.get('pantheon')!
      return s.negotiations.find((n) => n.id === id)!
    },
    async getLog(sheetId) { return [...sheets.get(sheetId)!.log] },
    async getAnnotations(sheetId) { return [...sheets.get(sheetId)!.annotations] },
    async getMother() {
      const s = sheets.get('pantheon')!
      const mother: MotherView = {
        domains: s.domains.filter((d) => d.origin === 'inherited').map((d) => ({ id: d.id, name: d.name, gives: d.gives, settings: d.settings })),
        lessons: [],
        newLessonCount: 0,
        skills: [],
      }
      return mother
    },
    async previewDepart(_sheetId, nodeId) {
      const s = sheets.get('pantheon')!
      return { pendingTasks: 0, edgesAffected: s.edges.filter((e) => e.from === nodeId || e.to === nodeId).length, keepDays: 30, handOverOptions: [] }
    },
    async previewChange(_sheetId, changeId) {
      const s = sheets.get('pantheon')!
      const a = s.annotations.find((x) => x.changes.some((c) => c.id === changeId))
      return { beforeText: a?.text ?? '（改之前）', afterText: a?.fix ?? '（改之后）', note: a?.changes.find((c) => c.id === changeId)?.note ?? '' }
    },
    async getPhraseBook(context) {
      const book = {
        annotate: ['字太多', '换个说法', '这一块不要了', '重画'],
        talk: ['你现在在做什么？', '提一个新要求', '让它改回来'],
        negotiate: ['让它们继续', '我来定', '先停下'],
      } as const
      return [...book[context]]
    },
    async listVersions(sheetId) {
      const s = sheets.get(sheetId)!
      return [{ version: s.version, at: now(), note: '现在' }]
    },

    async command(sheetId, cmd): Promise<CommandReceipt> {
      const s = sheets.get(sheetId)
      if (!s) return { ok: false, error: { code: 'unknown', message: '这张图纸打不开了', whatYouCanDo: '回到总目录再点一次' } }
      const fail = (code: ErrorCode, message: string, whatYouCanDo?: string): CommandReceipt =>
        ({ ok: false, error: { code, message, whatYouCanDo } })

      switch (cmd.type) {
        case 'node.talk': {
          const n = s.nodes.find((x) => x.id === cmd.payload.nodeId)
          if (!n) return fail('unknown', '找不到这位队员了', '回到总目录再点一次')
          if (!n.can.talk) return fail('node-busy', `「${n.name}」现在不能说话`, '稍后再来')
          const t: ConversationTarget = { kind: 'node', id: n.id }
          const echo: Message = { id: uid('m'), by: 'user', text: cmd.payload.text, at: now() }
          convOf(s, t).messages.push(echo)
          const changeId = commit(s, `跟「${n.name}」说了一句话`, () => { convOf(s, t).messages.pop() })
          n.badge = { state: 'working', label: '正在工作', note: '正在想你刚才说的话' }
          const e = s.edges.find((x) => x.to === n.id)
          if (e) { e.flow = 'flowing'; e.flowingThing = '你刚说的那句话' }
          s.log.push({ at: now(), text: `你跟 ${n.name} 说了一句话`, kind: 'busy' })
          pushSheet(s, [{ id: changeId, note: `跟「${n.name}」说了一句话`, undoable: true }])
          pushStatus(s)
          // 稍等一下它回一句固定话（模拟“跟手出现 → 它回”）
          setTimeout(() => {
            n.badge = { state: 'idle', label: '空闲', note: '等着接活' }
            if (e) { e.flow = 'none'; e.flowingThing = undefined }
            const cid = commit(s, `「${n.name}」改了它的要求`, () => {})
            convOf(s, t).requirements.push({ text: '每页图顶部都留一行放标题', at: now(), fresh: true })
            reply(s, t, `好，收到。以后我照这句话做：${cmd.payload.text.slice(0, 24)}${cmd.payload.text.length > 24 ? '…' : ''}`, { id: cid, note: '已改：给它的要求里加了一条' })
            pushSheet(s, [{ id: cid, note: `「${n.name}」改了它的要求`, undoable: true }])
            pushStatus(s)
          }, 900)
          return { ok: true, changeId, note: `跟「${n.name}」说了一句话`, echo }
        }

        case 'node.setRequirements': {
          const n = s.nodes.find((x) => x.id === cmd.payload.nodeId)!
          const t: ConversationTarget = { kind: 'node', id: n.id }
          const c = convOf(s, t)
          const before = [...c.requirements]
          if (cmd.payload.mode === 'append') cmd.payload.texts.forEach((text) => c.requirements.push({ text, at: now(), fresh: true }))
          else if (cmd.payload.mode === 'replace') c.requirements = cmd.payload.texts.map((text) => ({ text, at: now(), fresh: true }))
          else c.requirements = c.requirements.filter((r) => !cmd.payload.texts.includes(r.text))
          const changeId = commit(s, `改了「${n.name}」的要求`, () => { c.requirements = before })
          emit({ kind: 'conversation', sheetId: s.id, target: t, messages: [...c.messages], requirements: [...c.requirements], status: n.badge.state })
          toast(s, `已改：「${n.name}」的要求`, changeId)
          return { ok: true, changeId, note: `已改：「${n.name}」的要求` }
        }

        case 'annotation.create': {
          const a = cmd.payload.anchor
          const target = a.kind === 'node' ? { kind: 'node' as const, id: a.id! } : { kind: 'captain' as const }
          const n = targetNode(s, target)
          const ann: AnnotationView = {
            id: uid('a'),
            kind: 'note',
            anchor: a,
            text: cmd.payload.text,
            status: 'pending',
            statusLabel: '待改',
            replies: [],
            changes: [],
          }
          s.annotations.push(ann)
          const changeId = commit(s, `贴了一条批注在「${a.label}」上`, () => { s.annotations = s.annotations.filter((x) => x.id !== ann.id) })
          ann.changes.push({ id: changeId, note: '已贴上批注' })
          const cid = commit(s, `贴了一条批注：贴在「${a.label}」上`, () => {})
          pushSheet(s, [{ id: cid, note: `贴了一条批注：贴在「${a.label}」上`, undoable: true }])
          toast(s, '已贴上批注', cid)
          // 它收到 → 在改 → 回一句 → 改好
          setTimeout(() => {
            ann.status = 'fixing'; ann.statusLabel = '在改'
            if (n) n.badge = { state: 'fixing', label: '正在改', note: `正在照批注改：${cmd.payload.text.slice(0, 18)}…` }
            ann.replies.push({ byName: n?.name ?? '它', at: now(), text: '收到，我改一下，两分钟。' })
            if (n && target.kind === 'node') reply(s, target, '收到，我改一下，两分钟。')
            pushSheet(s)
          }, 700)
          setTimeout(() => {
            ann.status = 'done'; ann.statusLabel = '已改'
            ann.fix = `照批注改了：${cmd.payload.text.slice(0, 18)}`
            const fid = commit(s, `改好了「${a.label}」上的批注`, () => {})
            ann.changes.push({ id: fid, note: '已改 1 处' })
            if (n) n.badge = { state: 'idle', label: '空闲', note: '等着接活' }
            if (n && target.kind === 'node') reply(s, target, `改好了：${ann.fix}`, { id: fid, note: '已改 1 处' })
            pushSheet(s, [{ id: fid, note: `改好了「${a.label}」上的批注`, undoable: true }])
          }, 2800)
          return { ok: true, changeId, note: `已贴上批注：贴在「${a.label}」上` }
        }

        case 'annotation.reply': {
          const ann = s.annotations.find((x) => x.id === cmd.payload.annotationId)!
          const before = ann.replies.length
          ann.replies.push({ byName: '你', at: now(), text: cmd.payload.text })
          const changeId = commit(s, '回了一句批注', () => { ann.replies.length = before })
          pushSheet(s, [{ id: changeId, note: '回了一句批注', undoable: true }])
          return { ok: true, changeId, note: '回了一句批注' }
        }

        case 'annotation.cancel': {
          const ann = s.annotations.find((x) => x.id === cmd.payload.annotationId)!
          const prev = ann.status, prevLabel = ann.statusLabel
          ann.status = 'cancelled'; ann.statusLabel = '算了'
          const changeId = commit(s, '算了一条批注', () => { ann.status = prev; ann.statusLabel = prevLabel })
          pushSheet(s, [{ id: changeId, note: '算了一条批注', undoable: true }])
          toast(s, '算了一条批注', changeId)
          return { ok: true, changeId, note: '算了一条批注' }
        }

        case 'edge.disconnect': {
          const e = s.edges.find((x) => x.id === cmd.payload.edgeId)!
          if (!e.can.disconnect) return fail('locked', '这根线不能断开', '它是队长派活用的')
          const prev = e.state, prevFlow = e.flow, prevThing = e.flowingThing
          e.state = 'disconnected'; e.flow = 'none'; e.flowingThing = undefined; e.hoarded = 0
          e.can = { ...e.can, reconnect: true }
          const changeId = commit(s, `先断开了：${e.label}`, () => { e.state = prev; e.flow = prevFlow; e.flowingThing = prevThing; e.can.reconnect = false })
          const down = s.nodes.find((n) => n.id === e.to)
          if (down && down.badge.state === 'idle') down.badge = { state: 'idle', label: '等着接活', note: '上游断开了' }
          pushSheet(s, [{ id: changeId, note: `先断开了：${e.label}`, undoable: true }])
          toast(s, '先断开了', changeId)
          // 过一会儿上游攒活
          setTimeout(() => {
            if (e.state !== 'disconnected') return
            e.hoarded = 2
            const up = s.nodes.find((n) => n.id === e.from)
            const upNode = up && up.id !== 'hermes' ? up : undefined
            if (upNode) upNode.hoarding = 2
            pushSheet(s)
          }, 2000)
          return { ok: true, changeId, note: `先断开了：${e.label}` }
        }

        case 'edge.reconnect': {
          const e = s.edges.find((x) => x.id === cmd.payload.edgeId)!
          if (e.state !== 'disconnected') return fail('unknown', '这根线没有断开', '不用接')
          const hoarded = e.hoarded ?? 0
          e.state = 'connected'; e.can = { ...e.can, reconnect: false }
          e.hoarded = undefined
          const up = s.nodes.find((n) => n.id === e.from)
          if (up && up.id !== 'hermes') up.hoarding = undefined
          const down = s.nodes.find((n) => n.id === e.to)
          if (down && down.badge.note === '上游断开了') down.badge = { state: 'idle', label: '空闲', note: '等着接活' }
          const changeId = commit(s, `接回了：${e.label}`, () => { e.state = 'disconnected'; e.hoarded = hoarded; e.can.reconnect = true })
          const note = hoarded ? `已接回 · 攒着的 ${hoarded} 件活交过去了` : '已接回'
          pushSheet(s, [{ id: changeId, note, undoable: true }])
          toast(s, note, changeId)
          return { ok: true, changeId, note }
        }

        case 'undo': {
          const h = cmd.payload.changeId ? s.undoStack.find((x) => x.id === cmd.payload.changeId) : s.undoStack[s.undoStack.length - 1]
          if (!h) return fail('unknown', '前面没有可以撤销的了', '')
          s.undoStack = s.undoStack.filter((x) => x !== h)
          h.restore()
          s.redoStack.push(h)
          s.version += 1
          const note = `撤销了：${h.note}`
          toast(s, note, undefined, false)
          pushSheet(s)
          pushStatus(s)
          return { ok: true, changeId: h.id, note }
        }

        case 'redo': {
          const h = s.redoStack[s.redoStack.length - 1]
          if (!h) return fail('unknown', '没有刚撤销的那一步', '')
          s.redoStack.pop()
          s.undoStack.push(h)
          s.version += 1
          const note = `恢复了：${h.note}`
          toast(s, note, undefined, false)
          pushSheet(s)
          pushStatus(s)
          return { ok: true, changeId: h.id, note }
        }

        case 'sheet.open': {
          const t = sheets.get(cmd.payload.id)
          if (!t) return fail('unknown', '这张图纸打不开了', '回到总目录再点一次')
          t.openedAt = now()
          pushList()
          return { ok: true, changeId: uid('chg'), note: `打开了「${t.name}」` }
        }

        default:
          // 其余命令第一版壳用不到；如实回“还没做好”，不装成功
          return fail('unknown', '这一步还没做好', '过一会儿再试')
      }
    },

    subscribe(handler) {
      listeners.add(handler)
      if (listeners.size === 1) timer = setInterval(tick, 4000)
      return () => {
        listeners.delete(handler)
        if (listeners.size === 0 && timer) { clearInterval(timer); timer = null }
      }
    },
  }
  return client
}

export type { Command }
