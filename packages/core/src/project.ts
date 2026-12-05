/**
 * 投影：把存下来的真相，画成界面要看的样子（contracts.md 第 1 节）。
 *
 * 图纸是状态，改动是日志；界面拿到的每一样都是从状态算出来的——角标、状态、总数，
 * 一个都不存（存了就会和真相打架）。所有给人看的字也在这里写。
 */
import type {
  AnnotationView,
  CaptainLoad,
  DomainView,
  EdgeView,
  LockView,
  NegotiationView,
  NodeState,
  NodeView,
  SheetStatus,
  SheetSummary,
  SheetView,
  StandingNotice,
  TaskView,
} from '../../contract/src/index.ts'
import { AnchorRecordSchema } from './model.ts'
import type { AnnotationRecord, ChangeRecord, DomainRecord, EdgeRecord, Lease, MotherDomain, NegotiationRecord, NodeRecord, SheetRecord, TaskRecord } from './model.ts'
import type { StorePort } from './store.ts'
import type { AgentPort, NodeRef } from './ports.ts'
import { isUndoableKind } from './changes.ts'
import { describeCounts } from './captain-load.ts'
import { MOTHER_ID } from './mother.ts'
import { legacyTeamLayout } from './team-layout.ts'
import { ANNOTATION_STATUS_LABEL, LEASE_KIND_LABEL, NODE_STATE_LABEL, SHEET_STATUS_LABEL, elapsedText, excerpt, named, toolLabel } from './plain.ts'

/** 一位队员身上带着的一件没解决的事（内核内存里的标记：出错时立，它再动起来、说话，或者被叫活时清；W284 的 C）。 */
export interface StandingProblem {
  /** 页头下那条常驻说明的两句（整句，界面照抄）。 */
  notice: StandingNotice
  /** 角标后面那一句：不带名字，卡片上有。 */
  note: string
  /**
   * 没有 AI 可用那一路（适配层按定稿的两句拒的），不是一般的出错：提示条不再另弹——回执、底栏、页头下的说明已经说了。
   * “试一次”不因此暗掉：暗了，用户配好模型之后就没法再试，标记也就没人来清。
   */
  refusal: boolean
}

/** 投影要用的东西。内核提供；索引都在内核里，这里只问不扫表。 */
export interface ViewContext {
  store: StorePort
  agents: AgentPort
  /** 宿主现在有的本事（逻辑名）。 */
  availableTools: readonly string[]
  /** 这位队员刚才在干什么（内核记的一句话），没有就按状态给默认的。 */
  activityNote(nodeId: string): string | undefined
  /** 这位队员身上带着的没解决的事，没有就 undefined。 */
  standingProblemOf(nodeId: string): StandingProblem | undefined
  nodesOf(sheetId: string): NodeRecord[]
  edgesOf(sheetId: string): EdgeRecord[]
  domainsOf(sheetId: string): DomainRecord[]
  annotationsOf(sheetId: string): AnnotationRecord[]
  negotiationsOf(sheetId: string): NegotiationRecord[]
  /** 这张图纸的活（W87）。按数据算，没有就是真的没有。 */
  tasksOf(sheetId: string): TaskRecord[]
  /** 这位队长的负荷（§3.9）：三个数 + 级别，内核判。 */
  captainLoadOf(sheetId: string): CaptainLoad
  /** 现在能不能点“试一次”（§2.1）。和内核拒绝 run.start 的理由是同一个出处，界面只照抄。 */
  canRunOf(sheet: SheetRecord): boolean
  /**
   * 这一轮刚下、队长还没为它干完过一轮（§2.1）。按事实算，不按时间：队长干完一轮之后就不算了。
   * 用在宿主还没报 running 的那一小会儿——不让刚被叫起来的队长画成“空闲”。
   */
  runJustStarted(sheet: SheetRecord): boolean
  /** 母体队长所在的那张图纸；还没就位是 undefined。它自己过线时图纸标“需要你”（§3.9 第 284 行）。 */
  motherCaptainSheetId(): string | undefined
  domainsOfNode(nodeId: string): DomainRecord[]
  motherDomain(id: string): MotherDomain | undefined
  /** 图册里所有图纸，按顺序（母体排最后）。 */
  allSheets(): SheetRecord[]
}

const nodeNameOf = (ctx: ViewContext, id: string): string => ctx.store.nodes.get(id)?.name ?? '一位队员'
const captainNameOf = (ctx: ViewContext, sheetId: string): string => ctx.nodesOf(sheetId).find((n) => n.kind === 'captain')?.name ?? '队长'

// ---------- 队员的状态（negotiation-runtime §1.1，全是算出来的） ----------
export interface DerivedNode {
  state: NodeState
  note: string
  /**
   * 这位队员此刻够不着（note 说的是怎么回事）。lost＝找不到它此刻住在哪；held＝还没出生、出生被搁下（要队长派出来，队长够不着）。
   * 底栏把两种分开数，有哪一种都不写“一切正常”。
   */
  unreachable?: 'lost' | 'held'
  /**
   * 这位队员够得着，可它身上万神殿的工具没挂全（只有接上来的 Bot 会这样：挂的时候出了事，放行了）。
   * 图上照画“需要你”；底栏另数一句，不和“找不到”混在一起——找得到、说得上话，只是接不了图上的活。
   */
  toolsIncomplete?: true
}

export function deriveNode(ctx: ViewContext, sheet: SheetRecord, node: NodeRecord): DerivedNode {
  if (node.departedAt !== undefined) return { state: 'idle', note: '不在了' }
  const status = ctx.agents.status(refOf(node))
  // 够不着的队员排在最前面（仅次于“不在了”）：它什么都收不到，画成“在商量 / 在改 / 在干活 / 等着接活”都是骗人。
  // 暂停的图纸上也照画，和“商量了太多轮”一个待遇——暂停解决不了它，底栏和名牌得让你看见。
  if (status.unreachable !== undefined) return { state: 'needs-you', note: status.unreachable.message, unreachable: status.held === true ? 'held' : 'lost' }
  // 工具没挂全的（接上来的 Bot 本人）：也照画“需要你”，也排在暂停前面——暂停解决不了它。
  // 可它够得着，和上面那种分开记（底栏另数一句）：照着“找不到”去找一位说得上话的队员，是白找。
  if (status.toolsIncomplete !== undefined) return { state: 'needs-you', note: status.toolsIncomplete.message, toolsIncomplete: true }
  // 身上带着一件没解决的事（刚出过错、还没好）：图纸状态得知道，不能只走一闪而过的提示条。
  // 排在“停着”前面——能照着做的事比“你让它先停着”要紧，和图纸那一层出生被拒排在最前面是同一个理。
  // 排在够不着、没挂全的后面：那两样是现问出来的事实——这位此刻收不到话、接不了活，比“它刚才出过错”要紧；
  // 而且那两样只在这儿带着标记（底栏靠它另数一句），先被这一条挡了就哪儿都看不出了。标记上那两句另有页头下的说明和底栏在说，不会丢。
  const standing = ctx.standingProblemOf(node.id)
  if (standing !== undefined) return { state: 'needs-you', note: standing.note }
  if (sheet.paused) return { state: 'paused', note: '你让它先停着，随时可以继续' }
  const negotiations = ctx.negotiationsOf(sheet.id).filter((n) => n.parties.includes(node.id))
  if (negotiations.some((n) => n.status === 'escalated')) return { state: 'needs-you', note: '商量了太多轮没谈拢，请你定' }
  const open = negotiations.find((n) => n.status === 'open')
  if (open !== undefined) {
    const other = open.parties.find((p) => p !== node.id)
    return { state: 'negotiating', note: `和${named(nodeNameOf(ctx, other ?? ''))}商量${excerpt(open.topic, 14)}` }
  }
  const fixing = ctx.annotationsOf(sheet.id).find((a) => a.status === 'fixing' && a.anchor.kind === 'node' && a.anchor.id === node.id)
  if (fixing !== undefined) return { state: 'fixing', note: ctx.activityNote(node.id) ?? `正在照批注改：${excerpt(fixing.text)}` }
  // 在等锁：永远不能画成“空闲”（W87）。要在宿主的 running 之前判——等锁的人宿主那边还没跑，
  // 只看宿主状态就会落成“等着接活”，正是这一条要消灭的错。
  const waiting = ctx.tasksOf(sheet.id).find((t) => t.assignee === node.id && t.delivery === 'waiting-lock')
  if (waiting?.waitingFor !== undefined) {
    return { state: 'waiting-lock', note: `在等${named(waiting.waitingFor.holderName)}${LEASE_KIND_LABEL[waiting.waitingFor.kind]}，排第 ${waiting.waitingFor.position}` }
  }
  if (status.running) return { state: 'working', note: ctx.activityNote(node.id) ?? '正在干活' }
  // 队长身上有一轮刚下、宿主还没报它在干：也不能画成“空闲”。你刚点了“试一次”，话已经送到，
  // 宿主要过一小会儿才报 running——这一小会儿里画成“等着接活”，看着就像点了没反应。
  // 从已记的事实推（图纸上的这一轮 + 没人在替它干活），不另存一位。
  if (node.kind === 'captain' && sheet.run !== undefined && ctx.runJustStarted(sheet)) {
    return { state: 'working', note: ctx.activityNote(node.id) ?? '在读你的要求，想怎么派活' }
  }
  // 有上游、但上游的线全断着：等着接活。
  const upstream = ctx.edgesOf(sheet.id).filter((e) => e.to === node.id)
  if (upstream.length > 0 && upstream.every((e) => e.state !== 'connected')) return { state: 'queued', note: '等着接活：上游断开了' }
  return { state: 'idle', note: '等着接活' }
}

/**
 * 内核眼里的这位队员（AgentPort 的入参）。只带口子用得上的几位；没有的不带键——
 * 测试拿 deepEqual 比整个对象，多一个值是 undefined 的键就不一样了。botId 也照这个规矩：档案上有才带。
 */
export const refOf = (node: NodeRecord): NodeRef => ({
  sheetId: node.sheetId,
  nodeId: node.id,
  ...(node.sessionId === undefined ? {} : { sessionId: node.sessionId }),
  kind: node.kind,
  name: node.name,
  ...(node.cwd === undefined ? {} : { cwd: node.cwd }),
  ...(node.botId === undefined ? {} : { botId: node.botId }),
})

export function projectNode(ctx: ViewContext, sheet: SheetRecord, node: NodeRecord): NodeView {
  const derived = deriveNode(ctx, sheet, node)
  const domains = ctx.domainsOfNode(node.id)
  // 这位队员交给下游、暂时被攒着的活。
  const hoarded = ctx.edgesOf(sheet.id).filter((e) => e.from === node.id && e.state !== 'connected').flatMap((e) => e.hoarded)
  const missing = node.tools.filter((tool) => !ctx.availableTools.includes(tool))
  const assembling = sheet.assembling
  const departed = node.departedAt !== undefined
  return {
    id: node.id,
    kind: node.kind,
    name: node.name,
    duty: node.duty,
    ...(node.roleId === undefined ? {} : { roleId: node.roleId }),
    accent: node.accent,
    badge: { state: derived.state, label: NODE_STATE_LABEL[derived.state], note: derived.note },
    domains: domains.map((d) => ({ id: d.id, name: d.name, inFrame: d.shape === 'frame', gives: d.gives })),
    layout: { ...node.layout },
    departed,
    ...(hoarded.length > 0 ? { hoarding: hoarded.length, hoardSummary: `${hoarded.length} 件：${hoarded.slice(0, 2).map((t) => t.what).join('、')}${hoarded.length > 2 ? '…' : ''}` } : {}),
    ...(missing.length > 0 ? { missingTools: missing.map(toolLabel) } : {}),
    // 这位队员身上的活（W87）。按数据算；没有就是空数组——是真空，不是忘了。
    tasks: ctx.tasksOf(sheet.id).filter((t) => t.assignee === node.id).map((t) => projectTask(ctx, t)),
    can: {
      talk: !departed && !assembling,
      annotate: !departed,
      depart: !departed && node.kind !== 'captain',
      requirements: !departed,
    },
  }
}

/** 一把锁占的是什么，说成人话：fact 带那样东西的名字，workspace 是共用的树。 */
function leaseLabel(ctx: ViewContext, lease: { kind: Lease['kind']; target: string }): string {
  if (lease.kind === 'fact') {
    // target 是 Anchor 的 JSON；解析不了就说“图上的一样东西”，不把原文漏到界面上。
    try {
      const anchor = AnchorRecordSchema.parse(JSON.parse(lease.target))
      return anchorLabel(ctx, anchor)
    } catch {
      return '图上的一样东西'
    }
  }
  if (lease.kind === 'workspace') return '共用的那棵树'
  if (lease.kind === 'capacity') return '一个在场席位'
  return ctx.store.nodes.get(lease.target)?.name ?? '这位队员'
}

/** 一件活怎么画（contracts §1 TaskView）。三个按钮后台算好，界面照抄。 */
export function projectTask(ctx: ViewContext, task: TaskRecord): TaskView {
  const open = task.delivery !== 'done'
  return {
    id: task.id,
    title: task.title,
    delivery: task.delivery,
    ...(task.outcome === undefined ? {} : { outcome: task.outcome }),
    ...(task.waitingFor === undefined
      ? {}
      : {
          waitingFor: {
            kind: task.waitingFor.kind,
            holderName: task.waitingFor.holderName,
            position: task.waitingFor.position,
            since: task.waitingFor.since,
            label: `在等${named(task.waitingFor.holderName)}${LEASE_KIND_LABEL[task.waitingFor.kind]}，排第 ${task.waitingFor.position}`,
          },
        }),
    // 契约的 locks 只列 fact 和 workspace：teammate / capacity 是内核排队用的，不是“占着图上什么东西”。
    locks: task.leases
      .filter((l): l is Lease & { kind: 'fact' | 'workspace' } => l.kind === 'fact' || l.kind === 'workspace')
      .map((l) => ({ kind: l.kind, label: leaseLabel(ctx, l) })),
    since: task.since,
    updatedAt: task.updatedAt,
    can: { stop: open, reassign: open, shelve: task.delivery === 'waiting-lock' },
  }
}

/** 这张图纸此刻的锁（contracts §1 LockView）：每把被谁占着、后面排着几件。 */
export function projectLocks(ctx: ViewContext, sheetId: string): LockView[] {
  const tasks = ctx.tasksOf(sheetId)
  const held = new Map<string, { lease: Lease; task: TaskRecord }>()
  for (const task of tasks) {
    for (const lease of task.leases) {
      const key = `${lease.kind}:${lease.target}`
      // 同一把锁同一时刻只有一件活持有；真撞上了两件，第一件留着，另一件不出声地丢掉才是错，所以这里不合并。
      if (!held.has(key)) held.set(key, { lease, task })
    }
  }
  return [...held.entries()].map(([key, { lease, task }]) => ({
    kind: lease.kind,
    label: leaseLabel(ctx, lease),
    holderTaskId: task.id,
    holderName: ctx.store.nodes.get(task.assignee)?.name ?? '一位队员',
    since: lease.since,
    // 排在后面的件数：waitingFor 里直接记着在等哪把锁（kind:target），不用猜。
    waiting: tasks.filter((t) => t.delivery === 'waiting-lock' && t.waitingFor !== undefined && `${t.waitingFor.kind}:${t.waitingFor.target}` === key).length,
  }))
}

// ---------- 图纸的状态（negotiation-runtime §1） ----------
export function deriveSheetStatus(ctx: ViewContext, sheet: SheetRecord): SheetStatus {
  // 出生被拒排在“正在组队”前面：被拒的队伍 assembling 还是真，可它等的已经不是“组好了”，是你去配模型。
  // 排在后面的话目录卡片一直画“正在组队”、底栏也不数它，像是什么都没发生。
  if (sheet.birthRefused !== undefined) return 'needs-you'
  if (sheet.assembling) return 'assembling'
  // 母体队长自己过线：链子走到头了，它上面只有用户（§3.9 第 284 行）。按此刻的数字算，不另存。
  if (motherOverloaded(ctx, sheet)) return 'needs-you'
  const nodes = ctx.nodesOf(sheet.id)
  const states = nodes.map((n) => deriveNode(ctx, sheet, n).state)
  if (states.includes('needs-you')) return 'needs-you'
  if (sheet.paused) return 'paused'
  if (states.includes('negotiating')) return 'negotiating'
  if (states.includes('working') || states.includes('fixing')) return 'working'
  return 'idle'
}

/** 这张图纸的队长是不是母体队长、此刻是不是过载了（§3.9 第 284 行）。母体那张空壳图纸没有队长，永远是 false。 */
function motherOverloaded(ctx: ViewContext, sheet: SheetRecord): boolean {
  if (sheet.id !== ctx.motherCaptainSheetId()) return false
  return ctx.captainLoadOf(sheet.id).level === 'over'
}

/**
 * 页头下那条常驻说明：出生被拒的那两句，或者第一位带着标记的队员那一句（多位同时带着时怎么说，待 Athena 定；
 * 现在如实给排在前面的那一位）。都没有就 undefined。只看还在的队员：走了的队员身上带没带过标记，都不是这张图纸现在的事。
 */
export function standingNoticeOf(ctx: ViewContext, sheet: SheetRecord): StandingNotice | undefined {
  const refused = sheet.birthRefused
  if (refused !== undefined) return { reason: 'birth-refused', message: refused.message, ...(refused.whatYouCanDo === undefined ? {} : { whatYouCanDo: refused.whatYouCanDo }) }
  for (const node of ctx.nodesOf(sheet.id)) {
    if (node.departedAt !== undefined) continue
    const problem = ctx.standingProblemOf(node.id)
    if (problem !== undefined) return problem.notice
  }
  return undefined
}

/** 底部状态栏那一句。 */
export function statusLineOf(ctx: ViewContext, sheet: SheetRecord): string {
  // 出生被拒、或者有队员身上带着没解决的事：只说那一句（和页头下说明的第一行是同一句）。别的数此刻都不是用户要知道的事。
  const standing = standingNoticeOf(ctx, sheet)
  if (standing !== undefined) return standing.message
  if (motherOverloaded(ctx, sheet)) return `「${captainNameOf(ctx, sheet.id)}」自己压不住了：${describeCounts(ctx.captainLoadOf(sheet.id))}，需要你搭把手`
  const nodes = ctx.nodesOf(sheet.id).filter((n) => n.departedAt === undefined)
  const derived = nodes.map((n) => deriveNode(ctx, sheet, n))
  const states = derived.map((d) => d.state)
  const count = (state: NodeState): number => states.filter((s) => s === state).length
  // 够不着的队员单独数，排在最前面；有它在就不写“一切正常”（名牌已经画成“需要你”，底栏不能说没事）。
  // 队长找不到时点名说队长（A3）：树根不在线和一位队员不在线不是一回事，用户要一眼分得清。
  // 还没出生的（出生被搁下）另数一句：它不是“找不到”——照着“找不到”去对话列表里找一位没出生的队员，是找不到的。
  const lostOnes = nodes.filter((_n, i) => derived[i]?.unreachable === 'lost')
  const held = nodes.filter((_n, i) => derived[i]?.unreachable === 'held').length
  const lost = lostOnes.length
  // 工具没挂全的（接上来的 Bot 本人，挂的时候出了事、放行了）另数一句：它不是“找不到”——找得到、说得上话，只是接不了图上的活。
  // 队长没挂上时点名说队长，和“找不到”同一条理由：树根和一位队员不是一回事，用户要一眼分得清。
  const untooledOnes = nodes.filter((_n, i) => derived[i]?.toolsIncomplete === true)
  const untooled = untooledOnes.length
  const negotiating = ctx.negotiationsOf(sheet.id).filter((n) => n.status === 'open' || n.status === 'escalated').length
  const needs = ctx.negotiationsOf(sheet.id).filter((n) => n.status === 'escalated').length
  const working = count('working') + count('fixing')
  const idle = count('idle')
  const inherited = ctx.domainsOf(sheet.id).filter((d) => d.origin.kind === 'inherited').length
  const parts: string[] = []
  if (lostOnes.some((n) => n.kind === 'captain')) parts.push(lost > 1 ? `队长和另 ${lost - 1} 位队员找不到，需要你看一眼` : '队长找不到，需要你看一眼')
  else if (lost > 0) parts.push(`${lost} 位队员找不到，需要你看一眼`)
  if (held > 0) parts.push(`${held} 位队员还没出生`)
  if (untooledOnes.some((n) => n.kind === 'captain')) parts.push(untooled > 1 ? `队长和另 ${untooled - 1} 位队员接不了图上的活，需要你看一眼` : '队长派不了活，需要你看一眼')
  else if (untooled > 0) parts.push(`${untooled} 位队员接不了图上的活，需要你看一眼`)
  if (needs > 0) parts.push(`需要你定 ${needs} 件事`)
  if (negotiating > 0) parts.push(`正在商量 ${negotiating} 件事，不用你管`)
  if (working > 0) parts.push(`${working} 位队员正在工作`)
  if (lost === 0 && held === 0 && untooled === 0 && needs === 0 && negotiating === 0 && working === 0) parts.push('一切正常')
  if (idle > 0) parts.push(`${idle} 位队员等着接活`)
  parts.push(`继承 ${inherited} 个圈`)
  return parts.join(' · ')
}

// ---------- 圈、连线、批注、商量 ----------
function settingViews(domain: DomainRecord, mother: MotherDomain | undefined): DomainView['settings'] {
  if (mother === undefined) return []
  const views: DomainView['settings'] = []
  for (const spec of mother.adjustable) {
    if (spec.scope === 'sheet') {
      const value = domain.settings.sheet[spec.key]
      views.push({
        key: spec.key,
        label: spec.label,
        value: value ?? spec.choices?.[0]?.value ?? spec.min ?? 0,
        kind: spec.kind,
        ...(spec.unit === undefined ? {} : { unit: spec.unit }),
        ...(spec.min === undefined ? {} : { min: spec.min }),
        ...(spec.max === undefined ? {} : { max: spec.max }),
        ...(spec.choices === undefined ? {} : { choices: spec.choices }),
        scope: 'sheet',
        locked: false,
      })
    } else {
      for (const memberId of domain.members.map((m) => m.nodeId)) {
        const value = domain.settings.node[memberId]?.[spec.key]
        views.push({
          key: spec.key,
          label: spec.label,
          value: value ?? spec.choices?.[0]?.value ?? spec.min ?? 0,
          kind: spec.kind,
          ...(spec.unit === undefined ? {} : { unit: spec.unit }),
          ...(spec.min === undefined ? {} : { min: spec.min }),
          ...(spec.max === undefined ? {} : { max: spec.max }),
          ...(spec.choices === undefined ? {} : { choices: spec.choices }),
          scope: 'node',
          nodeId: memberId,
          locked: false,
        })
      }
    }
  }
  return views
}

export function projectDomain(ctx: ViewContext, domain: DomainRecord, layout = domain.layout): DomainView {
  const mother = domain.origin.kind === 'own' ? undefined : ctx.motherDomain(domain.origin.from)
  return {
    id: domain.id,
    name: mother?.name ?? domain.name,
    gives: mother?.gives ?? domain.gives,
    accent: domain.accent,
    origin: domain.origin.kind,
    ...(mother === undefined ? {} : { fromName: mother.name }),
    locked: domain.locked,
    shape: domain.shape,
    ...(domain.ownerId === undefined ? {} : { ownerId: domain.ownerId }),
    members: domain.members.map((m) => m.nodeId),
    layout: structuredClone(layout),
    settings: settingViews(domain, mother),
  }
}

export function edgeLabel(ctx: ViewContext, edge: EdgeRecord): string {
  return `把${named(nodeNameOf(ctx, edge.from))}交来的${edge.contract.what}，交给${named(nodeNameOf(ctx, edge.to))}`
}

/** 连线两头的简写：「甲」→「乙」。 */
export const edgeShort = (ctx: ViewContext, edge: EdgeRecord): string => `${named(nodeNameOf(ctx, edge.from))}→${named(nodeNameOf(ctx, edge.to))}`

export function projectEdge(ctx: ViewContext, sheet: SheetRecord, edge: EdgeRecord): EdgeView {
  const from = ctx.store.nodes.get(edge.from)
  const to = ctx.store.nodes.get(edge.to)
  const negotiation = ctx.negotiationsOf(sheet.id).find((n) => n.about.kind === 'edge' && n.about.id === edge.id && (n.status === 'open' || n.status === 'escalated'))
  const fromWorking = from !== undefined && ctx.agents.status(refOf(from)).running
  const toWorking = to !== undefined && ctx.agents.status(refOf(to)).running
  const departed = [from, to].find((n) => n?.departedAt !== undefined)
  const thing = fromWorking ? (from !== undefined ? ctx.activityNote(from.id) : undefined) : toWorking ? (to !== undefined ? ctx.activityNote(to.id) : undefined) : undefined
  return {
    id: edge.id,
    from: edge.from,
    to: edge.to,
    state: edge.state,
    label: edgeLabel(ctx, edge),
    contract: { what: edge.contract.what, terms: [...edge.contract.terms], version: edge.contract.version },
    flow: negotiation !== undefined ? 'negotiating' : edge.state === 'connected' && (fromWorking || toWorking) ? 'flowing' : 'none',
    ...(thing === undefined ? {} : { flowingThing: thing }),
    ...(edge.hoarded.length > 0 ? { hoarded: edge.hoarded.length } : {}),
    ...(departed === undefined ? {} : { departedName: departed.name }),
    ...(negotiation === undefined ? {} : { negotiationId: negotiation.id }),
    can: {
      disconnect: edge.state === 'connected',
      reconnect: edge.state === 'disconnected',
      remove: true,
      annotate: true,
      retarget: edge.state === 'cut' || edge.state === 'disconnected',
    },
  }
}

export const anchorLabel = (ctx: ViewContext, anchor: AnnotationRecord['anchor']): string => {
  switch (anchor.kind) {
    case 'captain': return '队长'
    case 'node': return named(nodeNameOf(ctx, anchor.id ?? ''))
    case 'edge': {
      const edge = anchor.id === undefined ? undefined : ctx.store.edges.get(anchor.id)
      return edge === undefined ? '一根连线' : edgeShort(ctx, edge)
    }
    case 'domain': {
      const domain = anchor.id === undefined ? undefined : ctx.store.domains.get(anchor.id)
      return domain === undefined ? '一个圈' : named(ctx.motherDomain(domain.origin.kind === 'own' ? '' : domain.origin.from)?.name ?? domain.name)
    }
  }
}

export function projectAnnotation(ctx: ViewContext, annotation: AnnotationRecord): AnnotationView {
  const change = (id: string): { id: string; note: string } => {
    const record = ctx.store.changes.get(id)
    return { id, note: record?.note ?? '' }
  }
  return {
    id: annotation.id,
    kind: annotation.kind,
    anchor: { kind: annotation.anchor.kind, ...(annotation.anchor.id === undefined ? {} : { id: annotation.anchor.id }), label: anchorLabel(ctx, annotation.anchor) },
    text: annotation.text,
    ...(annotation.pit === undefined ? {} : { pit: annotation.pit }),
    ...(annotation.fix === undefined ? {} : { fix: annotation.fix }),
    status: annotation.status,
    statusLabel: ANNOTATION_STATUS_LABEL[annotation.status],
    replies: annotation.replies.map((r) => ({ byName: r.by === 'captain' ? '队长' : nodeNameOf(ctx, r.by), at: r.at, text: r.text })),
    changes: annotation.changes.map(change),
  }
}

export function projectNegotiation(ctx: ViewContext, n: NegotiationRecord): NegotiationView {
  const [a, b] = n.parties
  const state = (n.status === 'escalated' ? 'needs-you' : n.status === 'cancelled' ? 'suspended' : n.status) as NegotiationView['state']
  const started = Date.parse(n.startedAt)
  const turns: NegotiationView['turns'] = n.rounds.flatMap((round) =>
    round.turns.map((turn) => ({
      side: turn.by === a ? ('A' as const) : ('B' as const),
      name: nodeNameOf(ctx, turn.by),
      text: turn.text,
      at: turn.at,
    })),
  )
  return {
    id: n.id,
    parties: [
      { name: nodeNameOf(ctx, a), side: 'A' },
      { name: nodeNameOf(ctx, b), side: 'B' },
    ],
    about: { label: n.about.label },
    state,
    round: n.rounds.length,
    budget: n.budget,
    startedAt: n.startedAt,
    elapsed: elapsedText(Number.isNaN(started) ? 0 : Date.now() - started),
    turns,
    ...(n.outcome === undefined ? {} : { outcome: { note: n.outcome.kind === 'contract-change' ? '它们改了图上的一处约定' : n.outcome.kind === 'cognition-update' ? '它们更新了理解' : '要你来定', changeId: n.outcome.changeId ?? '' } }),
    canGrant: state === 'needs-you',
  }
}

// ---------- 整张图纸、总目录 ----------
export function projectSheet(ctx: ViewContext, sheetId: string): SheetView | undefined {
  const sheet = ctx.store.sheets.get(sheetId)
  if (sheet === undefined) return undefined
  const sheets = ctx.allSheets()
  const index = sheets.findIndex((s) => s.id === sheet.id) + 1
  const domains = ctx.domainsOf(sheet.id)
  const negotiations = ctx.negotiationsOf(sheet.id)
  const undo = latestUndoable(ctx.store.changes, sheet.id)
  const captainDomain = domains.find((d) => d.ownerId !== undefined && ctx.store.nodes.get(d.ownerId)?.kind === 'captain')
  const nodes = ctx.nodesOf(sheet.id)
  const legacy = legacyTeamLayout(nodes.find((n) => n.id === captainDomain?.ownerId), captainDomain, domains, ctx.store.changes)
  // 没有队长的图纸（比如母体）：给一个空着的框，界面上不画。
  const captain: DomainView = captainDomain === undefined
    ? { id: `${sheet.id}/captain`, name: '', gives: '', accent: 0, origin: 'own', locked: false, shape: 'frame', members: [], layout: { x: 0, y: 0, w: 0, h: 0 }, settings: [] }
    : projectDomain(ctx, captainDomain, legacy?.frames.get(captainDomain.id))
  // 队伍出生被拒：名牌照旧写圈名（“队长 · 名字 · N 位队员”），不换字。名牌是为短名字做的小牌子，那句“现在怎么了”
  // 放进去会被卡片压住、只露半截（Athena 07 号《没配 AI 的时候，图纸上怎么说》A 节定稿；W280 去掉了以前写进名牌的做法）。
  // 那一句走底栏（statusLineOf）和被拒的回执；图纸页页头下那条常驻说明在 standingNotice 那一位（Athena 07 号清单第 1 条）。
  // 队长够不着（接上来的 Bot 找不到它现在的对话）、它身上的工具没挂全：同一个做法，名牌也照旧写圈名（07 号的 H 节）。
  // 为什么、怎么办走底栏那句（队长找不到 / 队长派不了活，需要你看一眼）和点“开始”时留的话（内核 run.start）；
  // 「你能做什么」那句等页头下那条说明接上，今天没有地方常驻显示。
  const status = deriveSheetStatus(ctx, sheet)
  const standing = standingNoticeOf(ctx, sheet)
  return {
    apiVersion: 1,
    sheet: { id: sheet.id, name: sheet.name, purpose: sheet.purpose, version: sheet.version, status, isMother: sheet.id === MOTHER_ID, assembling: sheet.assembling },
    statusLine: statusLineOf(ctx, sheet),
    ...(standing === undefined ? {} : { standingNotice: standing }),
    header: { name: sheet.name, index, total: sheets.length },
    inherited: domains.filter((d) => d.origin.kind === 'inherited').map((d) => projectDomain(ctx, d, legacy?.frames.get(d.id))),
    own: domains.filter((d) => d.origin.kind === 'own').map((d) => projectDomain(ctx, d)),
    captain,
    nodes: nodes.map((n) => projectNode(ctx, sheet, legacy?.captain && n.id === legacy.captainId ? { ...n, layout: legacy.captain } : n)),
    edges: ctx.edgesOf(sheet.id).map((e) => projectEdge(ctx, sheet, e)),
    annotations: ctx.annotationsOf(sheet.id).map((a) => projectAnnotation(ctx, a)),
    negotiations: negotiations.filter((n) => n.status !== 'cancelled').slice(-8).map((n) => projectNegotiation(ctx, n)),
    locks: projectLocks(ctx, sheet.id),
    undo: undo === undefined ? { available: false, label: '没有可以撤销的了' } : { available: true, label: `撤销：${undo.note}` },
    canRun: ctx.canRunOf(sheet),
    // 进行中的这一轮。花费那一位现在如实说“还没算”：内核里没有一分钱的账（§10 说由宿主的 token 计量、在每轮结束时读）。
    // 不编一个“¥0.00”——单价表默认是空的，没人知道花了多少钱。等花费那块做好，只改 COST_NOT_COUNTED 这一处。
    ...(sheet.run === undefined ? {} : { run: { id: sheet.run.id, startedAt: sheet.run.startedAt, costSoFar: COST_NOT_COUNTED } }),
    deliveries: [],
  }
}

/** 一轮进行中、花费还没算出来时，界面上那一位写的话。 */
export const COST_NOT_COUNTED = '花费还没算'

/** 最近一条能撤销、还没被撤销的大改或小改。 */
export function latestUndoable(changes: StorePort['changes'], sheetId: string): ChangeRecord | undefined {
  let latest: ChangeRecord | undefined
  for (const [, change] of changes.entries()) {
    if (change.sheetId !== sheetId || change.undoOf !== undefined || change.supersededBy !== undefined || !isUndoableKind(change.kind)) continue
    if (latest === undefined || change.seq > latest.seq) latest = change
  }
  return latest
}

export function projectSummary(ctx: ViewContext, sheet: SheetRecord): SheetSummary {
  const nodes = ctx.nodesOf(sheet.id).filter((n) => n.departedAt === undefined)
  const derived = nodes.map((n) => deriveNode(ctx, sheet, n))
  const states = derived.map((d) => d.state)
  const count = (state: NodeState): number => states.filter((s) => s === state).length
  const annotations = ctx.annotationsOf(sheet.id)
  const domains = ctx.domainsOf(sheet.id)
  const status = deriveSheetStatus(ctx, sheet)
  return {
    id: sheet.id,
    name: sheet.name,
    purpose: sheet.purpose,
    status,
    statusLabel: SHEET_STATUS_LABEL[status],
    counts: {
      working: count('working') + count('fixing'),
      negotiating: ctx.negotiationsOf(sheet.id).filter((n) => n.status === 'open' || n.status === 'escalated').length,
      // 出生被拒也算一件“需要我”的事：它等的是用户去配模型，没有别人能替他做。
      // 够不着的队员（接上的 Bot 找不到它现在的对话）、出生被搁下的队员同理，一位一件：等的是用户去看它为什么找不到 / 去把队长找回来。
      // 工具没挂全的队员（接上的 Bot 本人）也是一位一件：等的是用户把插件关掉再打开，给它再挂一次。
      // 身上带着没解决的事的队员（刚出过错、还没好）也一样。数的是“有几位队员的事等着我”：同一位身上同时有两样，也只算一件。
      needsYou: ctx.negotiationsOf(sheet.id).filter((n) => n.status === 'escalated').length + (sheet.birthRefused !== undefined ? 1 : 0) + (motherOverloaded(ctx, sheet) ? 1 : 0) + nodes.filter((_n, i) => derived[i]?.unreachable !== undefined || derived[i]?.toolsIncomplete === true || ctx.standingProblemOf(nodes[i].id) !== undefined).length,
      freshLessons: 0,
      pendingPits: annotations.filter((a) => a.kind === 'pit' && a.status === 'open').length,
    },
    members: nodes.map((n) => ({ name: n.name, duty: n.duty })),
    domains: domains.filter((d) => d.origin.kind === 'own').length,
    inherited: domains.filter((d) => d.origin.kind === 'inherited').length,
    openedAt: sheet.openedAt ?? sheet.updatedAt,
    isMother: sheet.id === MOTHER_ID,
    // 母体没有队长（只有定义表，没有锁、没有活），负荷就是 ok——不是说它没事，是它没这个概念。
    captain: sheet.id === MOTHER_ID ? { unreadReports: 0, openDelegations: 0, silenceSeconds: 0, level: 'ok' } : ctx.captainLoadOf(sheet.id),
  }
}
