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
/** 对话每页最多 50 条（契约 §12.2） */
const PAGE = 50

// ---------- 七位神 ----------
// 名字照 AGENTS.md；职责写成日常话、要短（卡片只有两行的地方；用词表：一句话不超过 20 个字）。
// AGENTS.md 里“协商式运行时内核”“超图模型”是给神看的内部词，不给用户看（用词表第八节）。
// 色相槽位后台分配：队长用 0（蓝），其余轮流。
//
// 摆位（图纸坐标）：最上面是队长的卡片，下面两行三列是六位队员。
//   队长卡片 96–190；第一行 310–404；第二行 458–552（行距 54，列距 52）。
//   队长和第一行之间留 120：放得下“选中时的小工具条”（卡片上方 40）和断线的小标签（28 高），互不打架。
type Seed = { id: string; name: string; duty: string; x: number; y: number; accent: 0 | 1 | 2 | 3 | 4 }
const GODS: Seed[] = [
  { id: 'prometheus', name: 'Prometheus', duty: '产品：让不懂代码的人也能造软件', x: 136, y: 310, accent: 2 },
  { id: 'daedalus', name: 'Daedalus', duty: '架构：设计队伍怎么搭、谁跟谁怎么说话', x: 400, y: 310, accent: 1 },
  { id: 'iris', name: 'Iris', duty: '前端：把东西画出来，让你看得懂', x: 664, y: 310, accent: 3 },
  { id: 'atlas', name: 'Atlas', duty: '后端：让队伍真的转起来、东西存得住', x: 136, y: 458, accent: 4 },
  { id: 'athena', name: 'Athena', duty: '设计：把计算机的复杂藏进人的直觉', x: 400, y: 458, accent: 1 },
  { id: 'hestia', name: 'Hestia', duty: '开源管家：守着万神殿的家', x: 664, y: 458, accent: 2 },
]

// 母体的三个圈，名字是用户在 A10 亲自定的（“大模型管理”“画布”“工具箱”），照原样用，不做机械替换。
// 三个继承圈套在一起，一层隔 24，把七位队员全包进去——名牌上写的就是“7 位队员”，图和话得说同一套
// （Athena 走查 W54：原来队长画在三个圈外）。最外层 36–976 × 24–646。
const INHERITED: { id: string; name: string; gives: string; accent: 0 | 1 | 2 | 3 | 4; frame: { x: number; y: number; w: number; h: number } }[] = [
  { id: 'pantheon-canvas', name: '画布', gives: '在图上看得见、点得开、改得回', accent: 1, frame: { x: 36, y: 24, w: 940, h: 622 } },
  { id: 'pantheon-llm', name: '大模型管理', gives: '管用哪个 AI、最多商量几轮、花了多少钱', accent: 0, frame: { x: 60, y: 48, w: 892, h: 574 } },
  { id: 'pantheon-toolbox', name: '工具箱', gives: '会用的工具：读文件、写文件、上网查', accent: 2, frame: { x: 84, y: 72, w: 844, h: 526 } },
]

const SETTING_LLM = [
  { key: 'maxRounds', label: '最多商量几轮', value: 5, kind: 'number' as const, unit: '轮', min: 1, max: 10, scope: 'sheet' as const, locked: false },
  { key: 'aiTier', label: '回答问题的 AI', value: 'smart', kind: 'choice' as const, choices: [{ value: 'smart', label: '聪明款' }, { value: 'smarter', label: '更聪明的' }], scope: 'sheet' as const, locked: false },
]

// ---------- 一张图纸的真相（存储模型的极简版，只为了能投影） ----------
type UndoEntry = { id: string; note: string; undoable: boolean; undo: () => void; redo: () => void }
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
    daedalus: ['working', '正在工作', '正在想：两位队员怎么商量，话才说得清'],
    iris: ['idle', '空闲', '等着接活'],
    atlas: ['working', '正在工作', '正在搭存东西的地方'],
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
    duty: '队长：替你张罗全队，把该你定的事带回来',
    accent: 0,
    badge: { state: 'idle', label: '空闲', note: '等着接活' },
    domains: [],
    // 队长站在继承圈里、自己框的上方（96–190）：线从它往下扇形展开到每位神，不穿过别人的卡片
    layout: { x: 400, y: 96 },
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
  // 队长的框：derived ← mother/lead，成员是六位神（队长自己站在框的上方、三个继承圈里）。
  // 108–904 × 212–574，整整齐齐套在最里层的继承圈（84–928 × 72–598）里面，四周各隔 24；
  // 原来它和继承圈的底边互相穿插，看着像两个圈打架
  const captain: DomainView = {
    id: 'pantheon-captain',
    name: '万神殿',
    gives: '派活、守上限、把该你定的事带回来',
    accent: 0,
    origin: 'derived',
    fromName: '领袖',
    locked: false,
    shape: 'frame',
    ownerId: 'hermes',
    members: memberIds,
    layout: { x: 108, y: 212, w: 796, h: 362 },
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
    // Daedalus 的对话预放 60 条：两页多一点，让“看更早的话”和分页合并能被验证到（契约 §12.2）
    conversations: new Map([['daedalus', {
      messages: Array.from({ length: 60 }, (_, i) => ({
        id: `seed-m${i}`,
        by: i % 2 ? 'node' : 'user',
        text: i % 2 ? `第 ${i + 1} 句：好的，我想一下再回你。` : `第 ${i + 1} 句：帮我看看这一段。`,
        at: new Date(Date.now() - (60 - i) * 60_000).toISOString(),
      })) as Message[],
      requirements: [],
    }]]),
    log: [
      { at: now(), text: '七位神都搬进来了', kind: 'ok' },
      { at: now(), text: 'Daedalus 开始想“两位队员怎么商量才说得清”', kind: 'busy' },
      { at: now(), text: 'Atlas 开始搭存东西的地方', kind: 'busy' },
    ],
  }
}

// ---------- 投影：存储 → SheetView ----------
function statusLineOf(s: SheetState): string {
  // 走了的人不计数。谁在干什么要如实概括：在改、断开着都写（设计语言“三层信任规矩”第 1 条）
  const live = s.nodes.filter((n) => !n.departed)
  const count = (state: NodeView['badge']['state']) => live.filter((n) => n.badge.state === state).length
  const needs = count('needs-you'), negotiating = count('negotiating'), working = count('working'), fixing = count('fixing'), idle = count('idle')
  const cut = s.edges.filter((e) => e.state === 'disconnected').length
  const inherited = s.domains.filter((d) => d.origin === 'inherited').length
  const parts: string[] = []
  if (needs) parts.push(`需要你定 ${needs} 件事`)
  if (negotiating) parts.push(`正在商量 ${negotiating} 件事，不用你管`)
  if (working) parts.push(`${working} 位队员正在工作`)
  if (fixing) parts.push(`${fixing} 位队员正在照批注改`)
  if (cut) parts.push(`${cut} 根连线断开着`)
  if (!working && !negotiating && !needs && !fixing) parts.push('一切正常')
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
      working: s.nodes.filter((n) => !n.departed && n.badge.state === 'working').length,
      negotiating: s.nodes.filter((n) => !n.departed && n.badge.state === 'negotiating').length,
      needsYou: s.nodes.filter((n) => !n.departed && n.badge.state === 'needs-you').length,
      freshLessons: 0,
      pendingPits: s.annotations.filter((a) => a.kind === 'pit' && (a.status === 'open' || a.status === 'pending')).length,
    },
    members: s.nodes.filter((n) => !n.departed).map((n) => ({ name: n.name, duty: n.duty })),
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

  const convOf = (s: SheetState, t: ConversationTarget) => {
    const k = convKey(s, t)
    if (!s.conversations.has(k)) s.conversations.set(k, { messages: [], requirements: [] })
    return s.conversations.get(k)!
  }
  // 目标 → 真实队员。队长有 node / captain 两种入口，是同一个人（契约 §12.2）；
  // 圈指圈主，没圈主指本图纸队长。按图纸里的真实编号找，不写死名字（§12.3）
  const captainOf = (s: SheetState) => s.nodes.find((n) => n.kind === 'captain')
  const ownerOf = (s: SheetState, domainId: string) => s.domains.find((d) => d.id === domainId)?.ownerId
  const speakerOf = (s: SheetState, t: ConversationTarget) =>
    t.kind === 'node' ? s.nodes.find((n) => n.id === t.id)
    : t.kind === 'captain' ? captainOf(s)
    : s.nodes.find((n) => n.id === ownerOf(s, t.id)) ?? captainOf(s)
  const targetNode = speakerOf
  // 会话按“人”存，不按入口存：队长的 node 入口和 captain 入口打开是同一段对话
  const convKey = (s: SheetState, t: ConversationTarget) => speakerOf(s, t)?.id ?? (t.kind === 'captain' ? 'captain' : `${t.kind}:${t.id}`)

  // 改一处 + 记一笔可撤销的。undo 和 redo 是一对真动作：撤销要退回原样，重做要再做一遍
  function commit(s: SheetState, note: string, undo: () => void, redo: () => void = () => {}, undoable = true): string {
    const id = uid('chg')
    s.version += 1
    s.redoStack = []
    if (undoable) s.undoStack.push({ id, note, undoable, undo, redo })
    return id
  }

  function reply(s: SheetState, t: ConversationTarget, text: string, change?: Message['change']) {
    const c = convOf(s, t)
    const m: Message = { id: uid('m'), by: 'node', text, at: now(), change }
    c.messages.push(m)
    s.log.push({ at: now(), text: `${targetNode(s, t)?.name ?? '它'}：${text}`, kind: change ? 'ok' : 'busy' })
    pushConversation(s, { kind: 'node', id: speakerOf(s, t)!.id })
  }

  /**
   * 推一段对话：messages 是“最近最多 50 条的快照”，不是完整历史（契约 §12.2）。
   * 规范目标是实际接话人的 { kind: 'node', id }；兼容期如果是队长，再同时推一条旧的 captain 目标——
   * 界面要认出这是同一个人、按消息编号去重。status 是字符串，说明放 statusNote。
   */
  function pushConversation(s: SheetState, t: ConversationTarget) {
    const n = speakerOf(s, t)
    const c = convOf(s, t)
    const snapshot = c.messages.slice(-PAGE)
    const base = { sheetId: s.id, messages: snapshot, requirements: c.requirements, status: n?.badge.state, statusNote: n?.badge.note }
    emit({ kind: 'conversation', target: { kind: 'node', id: n!.id }, ...base } as Push)
    if (n?.kind === 'captain') emit({ kind: 'conversation', target: { kind: 'captain' }, ...base } as Push)
  }

  // 定时发事件：让图“活”起来。每 4 秒挑一位空闲的神去干活，过一会儿干完。
  function tick() {
    const s = sheets.get('pantheon')
    if (!s) return
    const idle = s.nodes.filter((n) => n.kind !== 'captain' && !n.departed && n.badge.state === 'idle')
    const working = s.nodes.filter((n) => !n.departed && n.badge.state === 'working')
    if (idle.length && (working.length === 0 || Math.random() < 0.4)) {
      const n = idle[Math.floor(Math.random() * idle.length)]
      n.badge = { state: 'working', label: '正在工作', note: '正在做队长派的活' }
      const e = s.edges.find((x) => x.to === n.id && x.state === 'connected')
      if (e) { e.flow = 'flowing'; e.flowingThing = '一张任务单' }
      s.log.push({ at: now(), text: `${n.name} 开始干活`, kind: 'busy' })
      commit(s, `${n.name} 开始干活`, () => {}, () => {}, false)
      pushSheet(s)
      pushStatus(s)
      pushConversation(s, { kind: 'node', id: n.id })
    } else if (working.length) {
      const n = working[Math.floor(Math.random() * working.length)]
      n.badge = { state: 'idle', label: '空闲', note: '等着接活' }
      const e = s.edges.find((x) => x.to === n.id && x.state === 'connected')
      if (e) { e.flow = 'none'; e.flowingThing = undefined }
      s.log.push({ at: now(), text: `${n.name} 做好了手里的活，等着接活`, kind: 'ok' })
      commit(s, `${n.name} 做好了`, () => {}, () => {}, false)
      pushSheet(s)
      pushStatus(s)
      pushConversation(s, { kind: 'node', id: n.id })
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
    async getConversation(sheetId, target, beforeMessageId) {
      const s = sheets.get(sheetId)
      if (!s) throw new Error('no such sheet')
      const c = convOf(s, target)
      const n = targetNode(s, target)
      // 分页照契约 §12.2：不带游标给最新一页；带游标给严格早于它的上一页；每页最多 50；
      // more 只在前面确实还有时为真（恰好 50 条且再没有更早的 → false）；
      // 游标不属于这段对话 → 明确报错，不把最新一页冒充成功
      // 带游标：只给严格早于游标的那一段；不带游标：只给最新的一页
      const end = beforeMessageId === undefined ? c.messages.length : c.messages.findIndex((m) => m.id === beforeMessageId)
      if (end < 0) throw new Error('unknown cursor')
      const start = Math.max(0, end - PAGE)
      return {
        title: n?.name ?? '圈',
        subtitle: n ? (n.kind === 'captain' ? '这个项目的队长，替你张罗全队' : n.duty) : '',
        status: n ? { state: n.badge.state, note: n.badge.note } : undefined,
        messages: c.messages.slice(start, end),
        more: start > 0,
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
    /**
     * 请走之前先把后果说清楚（设计语言“底色”第 4 条；原型 g2）：手里几件活、几根线会断、保留几天、可以交给谁。
     * 数字都是照这张图纸此刻的样子数的，不编。
     */
    async previewDepart(sheetId, nodeId) {
      const s = sheets.get(sheetId) ?? sheets.get('pantheon')!
      const n = s.nodes.find((x) => x.id === nodeId)
      const busy = !!n && (n.badge.state === 'working' || n.badge.state === 'fixing' || n.badge.state === 'negotiating')
      return {
        pendingTasks: (busy ? 1 : 0) + (n?.hoarding ?? 0),
        edgesAffected: s.edges.filter((e) => (e.from === nodeId || e.to === nodeId) && e.state === 'connected').length,
        keepDays: 30,
        handOverOptions: s.nodes
          .filter((x) => x.id !== nodeId && !x.departed)
          .sort((x, y) => (x.kind === 'captain' ? 0 : 1) - (y.kind === 'captain' ? 0 : 1))
          .map((x) => ({ id: x.id, name: x.kind === 'captain' ? `${x.name}（队长）` : x.name })),
      }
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
          // 说出去的话不进撤销栈：用户已经说出口的话，不能用“撤销图纸”假装没说过（对账单 §3）
          const changeId = commit(s, `跟「${n.name}」说了一句话`, () => {}, () => {}, false)
          n.badge = { state: 'working', label: '正在工作', note: '正在想你刚才说的话' }
          const e = s.edges.find((x) => x.to === n.id)
          if (e) { e.flow = 'flowing'; e.flowingThing = '你刚说的那句话' }
          s.log.push({ at: now(), text: `你跟 ${n.name} 说了一句话`, kind: 'busy' })
          // 说出去的话不可撤销：推送里如实写 undoable: false
          pushSheet(s, [{ id: changeId, note: `跟「${n.name}」说了一句话`, undoable: false }])
          pushStatus(s)
          // 稍等一下它回一句固定话（模拟“跟手出现 → 它回”）
          setTimeout(() => {
            n.badge = { state: 'idle', label: '空闲', note: '等着接活' }
            if (e) { e.flow = 'none'; e.flowingThing = undefined }
            const c = convOf(s, t)
            const addedReq = '每页图顶部都留一行放标题'
            const reqBefore = c.requirements.length
            const cid = commit(s, `「${n.name}」改了它的要求`, () => { c.requirements.length = reqBefore }, () => { if (c.requirements.length === reqBefore) c.requirements.push({ text: addedReq, at: now(), fresh: true }) })
            c.requirements.push({ text: addedReq, at: now(), fresh: true })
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
          const after = c.requirements
          const changeId = commit(s, `改了「${n.name}」的要求`, () => { c.requirements = before }, () => { c.requirements = after })
          pushConversation(s, t)
          toast(s, `已改：「${n.name}」的要求`, changeId)
          return { ok: true, changeId, note: `已改：「${n.name}」的要求` }
        }

        case 'annotation.create': {
          const a = cmd.payload.anchor
          // 贴在连线上的批注：两头的人都看得到，由收东西的那位动手改（原型 f5：“两头的人都会看到、一起改”）
          const edge = a.kind === 'edge' ? s.edges.find((x) => x.id === a.id) : undefined
          const target: ConversationTarget = a.kind === 'node' ? { kind: 'node', id: a.id! } : edge ? { kind: 'node', id: edge.to } : { kind: 'captain' }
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
          // 只建一笔改动：回执、推送、toast 都指它。之前建了两笔、toast 指空的那笔，点撤销什么也不撤（对账单 §3）
          const changeId = commit(s, `贴了一条批注：贴在「${a.label}」上`,
            () => { s.annotations = s.annotations.filter((x) => x.id !== ann.id) },
            () => { if (!s.annotations.includes(ann)) s.annotations.push(ann) })
          ann.changes.push({ id: changeId, note: '已贴上批注' })
          pushSheet(s, [{ id: changeId, note: `贴了一条批注：贴在「${a.label}」上`, undoable: true }])
          toast(s, '已贴上批注', changeId)
          // 它收到 → 在改 → 回一句 → 改好
          setTimeout(() => {
            if (!s.annotations.includes(ann)) return   // 已经被撤销了
            ann.status = 'fixing'; ann.statusLabel = '在改'
            if (n) n.badge = { state: 'fixing', label: '正在改', note: `正在照批注改：${cmd.payload.text.slice(0, 18)}…` }
            ann.replies.push({ byName: n?.name ?? '它', at: now(), text: '收到，我改一下，两分钟。' })
            if (n) reply(s, target, '收到，我改一下，两分钟。')
            pushSheet(s)
            pushStatus(s)
          }, 700)
          setTimeout(() => {
            if (!s.annotations.includes(ann) || ann.status !== 'fixing') return
            const prevStatus = ann.status, prevLabel = ann.statusLabel
            ann.status = 'done'; ann.statusLabel = '已改'
            ann.fix = `照批注改了：${cmd.payload.text.slice(0, 18)}`
            // 这一笔也能真撤：退回“在改”，卡片退回“正在改”
            const doneFix = ann.fix, doneNote = n?.badge.note ?? ''
            const fid = commit(s, `改好了「${a.label}」上的批注`,
              () => {
                ann.status = prevStatus; ann.statusLabel = prevLabel; ann.fix = undefined
                if (n) n.badge = { state: 'fixing', label: '正在改', note: `正在照批注改：${cmd.payload.text.slice(0, 18)}…` }
              },
              () => {
                ann.status = 'done'; ann.statusLabel = '已改'; ann.fix = doneFix
                if (n) n.badge = { state: 'idle', label: '空闲', note: doneNote }
              })
            ann.changes.push({ id: fid, note: '已改 1 处' })
            if (n) n.badge = { state: 'idle', label: '空闲', note: '等着接活' }
            if (n) reply(s, target, `改好了：${ann.fix}`, { id: fid, note: '已改 1 处' })
            pushSheet(s, [{ id: fid, note: `改好了「${a.label}」上的批注`, undoable: true }])
            pushStatus(s)
          }, 2800)
          return { ok: true, changeId, note: `已贴上批注：贴在「${a.label}」上` }
        }

        case 'annotation.reply': {
          const ann = s.annotations.find((x) => x.id === cmd.payload.annotationId)!
          const before = ann.replies.length
          const said = { byName: '你', at: now(), text: cmd.payload.text }
          ann.replies.push(said)
          const changeId = commit(s, '回了一句批注', () => { ann.replies.length = before }, () => { if (ann.replies.length === before) ann.replies.push(said) })
          pushSheet(s, [{ id: changeId, note: '回了一句批注', undoable: true }])
          return { ok: true, changeId, note: '回了一句批注' }
        }

        case 'annotation.cancel': {
          const ann = s.annotations.find((x) => x.id === cmd.payload.annotationId)!
          const prev = ann.status, prevLabel = ann.statusLabel
          ann.status = 'cancelled'; ann.statusLabel = '算了'
          const changeId = commit(s, '算了一条批注', () => { ann.status = prev; ann.statusLabel = prevLabel }, () => { ann.status = 'cancelled'; ann.statusLabel = '算了' })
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
          const changeId = commit(s, `先断开了：${e.label}`,
            () => { e.state = prev; e.flow = prevFlow; e.flowingThing = prevThing; e.can.reconnect = false; e.hoarded = undefined },
            () => { e.state = 'disconnected'; e.flow = 'none'; e.flowingThing = undefined; e.can.reconnect = true })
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
          const changeId = commit(s, `接回了：${e.label}`,
            () => { e.state = 'disconnected'; e.hoarded = hoarded; e.can.reconnect = true; if (up && up.kind !== 'captain') up.hoarding = hoarded || undefined },
            () => { e.state = 'connected'; e.can.reconnect = false; e.hoarded = undefined; if (up && up.kind !== 'captain') up.hoarding = undefined })
          const note = hoarded ? `已接回 · 攒着的 ${hoarded} 件活交过去了` : '已接回'
          pushSheet(s, [{ id: changeId, note, undoable: true }])
          toast(s, note, changeId)
          return { ok: true, changeId, note }
        }

        case 'edge.remove': {
          // 拆掉一根线（和“先断开”是两回事：拆了线就没了）。拆了也能撤销（原型 b6）
          const e = s.edges.find((x) => x.id === cmd.payload.edgeId)
          if (!e) return fail('unknown', '找不到这根线了', '回到总目录再点一次')
          if (!e.can.remove) return fail('locked', '这根线拆不掉', '它是队长派活用的')
          const at = s.edges.indexOf(e)
          s.edges.splice(at, 1)
          const changeId = commit(s, `拆掉了：${e.label}`,
            () => s.edges.splice(Math.min(at, s.edges.length), 0, e),
            () => { s.edges = s.edges.filter((x) => x !== e) })
          pushSheet(s, [{ id: changeId, note: `拆掉了：${e.label}`, undoable: true }])
          toast(s, `拆掉了：${e.label}`, changeId)
          return { ok: true, changeId, note: `拆掉了：${e.label}` }
        }

        case 'undo': {
          const h = cmd.payload.changeId ? s.undoStack.find((x) => x.id === cmd.payload.changeId) : s.undoStack[s.undoStack.length - 1]
          if (!h) return fail('unknown', '前面没有可以撤销的了', '')
          s.undoStack = s.undoStack.filter((x) => x !== h)
          h.undo()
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
          h.redo()
          s.undoStack.push(h)
          s.version += 1
          const note = `恢复了：${h.note}`
          toast(s, note, undefined, false)
          pushSheet(s)
          pushStatus(s)
          return { ok: true, changeId: h.id, note }
        }

        case 'node.depart': {
          // 请走一位：卡片没了，线断在原地、标着“X 不在了 · 换个人接”；没做完的活可以交给别人（原型 g2、g3）
          const n = s.nodes.find((x) => x.id === cmd.payload.nodeId)
          if (!n || n.departed) return fail('unknown', '找不到这位队员了', '回到总目录再点一次')
          if (!n.can.depart) return fail('locked', `「${n.name}」不能请走`, '它是队长')
          const taker = cmd.payload.handOverTo ? s.nodes.find((x) => x.id === cmd.payload.handOverTo && !x.departed) : undefined
          if (cmd.payload.handOverTo && !taker) return fail('unknown', '找不到接活的那位', '换一个人')
          const live = s.edges.filter((e) => (e.from === n.id || e.to === n.id) && e.state === 'connected')
          const before = live.map((e) => ({ e, state: e.state, flow: e.flow, thing: e.flowingThing, hoarded: e.hoarded, can: { ...e.can } }))
          const prevBadge = n.badge, takerPrev = taker?.badge, hadWork = prevBadge.state !== 'idle'
          const depart = () => {
            n.departed = true
            n.badge = { state: 'idle', label: '不在了', note: '已经离开队伍' }
            for (const b of before) {
              b.e.state = 'cut'; b.e.flow = 'none'; b.e.flowingThing = undefined; b.e.hoarded = undefined; b.e.departedName = n.name
              b.e.can = { ...b.e.can, disconnect: false, reconnect: false, annotate: false }
            }
            if (taker && hadWork) taker.badge = { state: 'working', label: '正在工作', note: `正在做「${n.name}」留下的活` }
          }
          const restore = () => {
            n.departed = false; n.badge = prevBadge
            for (const b of before) Object.assign(b.e, { state: b.state, flow: b.flow, flowingThing: b.thing, hoarded: b.hoarded, departedName: undefined, can: b.can })
            if (taker && takerPrev) taker.badge = takerPrev
          }
          depart()
          const changeId = commit(s, `请走了「${n.name}」`, restore, depart)
          const note = taker && hadWork ? `请走了「${n.name}」· 活交给了「${taker.name}」` : `请走了「${n.name}」`
          pushSheet(s, [{ id: changeId, note: `请走了「${n.name}」`, undoable: true }])
          toast(s, note, changeId)
          pushStatus(s)
          return { ok: true, changeId, note }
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
