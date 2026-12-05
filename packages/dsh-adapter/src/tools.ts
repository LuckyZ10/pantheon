/**
 * 给每位队员挂上内核给它的几样东西（ADR-008：圈的本事 = 在 agent/created 时给它的 agent.ctx 按成员关系注册）。
 *
 *   - 系统提示里的一节：你是谁、管什么、不管什么、给你的要求、你的连线通到谁（见 briefingText）；
 *   - 队员那套工具（MEMBER_TOOLS，六个）：交活、发起商量、记约定、看商量、接批注、改好了；
 *   - 队长多一套（CAPTAIN_TOOLS，五个）：派活、看锁和队、仲裁商量、看负荷、上报压不住。
 *
 * 这里的工具定义会被宿主真的 defineTool 核一遍，参数写法有它自己的规矩（对象必须明写
 * additionalProperties；必填只能写成属性自己的 required: true）。写错了不是类型检查能拦的
 * （dsh-modules.d.ts 里手抄的声明什么都收）——靠 test/tools-mount.test.ts 用宿主真的工具服务把两套都构造、
 * 注册、按名核对一遍。改了这里的工具，那份测试的清单（MEMBER_TOOLS / CAPTAIN_TOOLS）要一起改。
 *
 * 第一版不收窄队员手里的宿主工具（read/write/bash……）——收窄要一张“逻辑名 → 实际名”的准表，
 * 表不对会让队员出生失败。这是已知缺口，记在 lessons 里。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { KernelError, type Briefing, type LoggerPort } from '../../core/src/index.ts'
import type { Kernel } from '../../core/src/index.ts'
import { ATTACHED_CAPTAIN_TOOLS_INCOMPLETE, ATTACHED_TOOLS_INCOMPLETE } from './phrases.ts'
import { translateAssign } from './tool-args.ts'
import type { DshAgent, DshContentBlock, DshContext, DshToolDefinition, DshToolExec } from './dsh.ts'

/** 和 ds-bot 一样：工具的返回是一段文字。 */
const output = {
  schema: { type: 'string' },
  render: (_args: unknown, value: unknown): readonly DshContentBlock[] => [{ type: 'text', text: String(value) }],
}

/** 把内核的拒绝翻成队员看得懂的话（队员是模型，这里可以有术语，但不能骗它）。 */
const refusal = (error: unknown): string => {
  if (error instanceof KernelError) return `${error.message}${error.whatYouCanDo === undefined ? '' : `（${error.whatYouCanDo}）`}`
  return '这件事没办成。把情况写进你的结果里，让队长知道。'
}

/** 队员工具的名字，按挂的顺序。挂载之后按它核对：少一个就是没挂上。 */
export const MEMBER_TOOLS = ['hand_over', 'raise_issue', 'agree', 'negotiation_status', 'ack_annotation', 'resolve_annotation'] as const
/** 队长比队员多的那几样，按挂的顺序。 */
export const CAPTAIN_TOOLS = ['task_assign', 'task_status', 'decide_negotiation', 'captain_load', 'escalate_load'] as const

export function memberTools(kernel: Kernel, log: LoggerPort): DshToolDefinition[] {
  const sessionOf = (exec: DshToolExec): string => {
    if (exec.agent === undefined) throw new Error('no agent in this tool call')
    return exec.agent.id
  }
  return [
    defineTool({
      name: 'hand_over',
      description: '把你做好的一件东西交给连线的另一头。edge_id 是从你出发的那根连线的编号（你的连线在系统提示里列着）。key 是这件东西的短名，用来去重；what 是它是什么；detail 是详情。线先断开着，它会攒在线上，等接上了再交。',
      parameters: {
        edge_id: { type: 'string', required: true, description: '从你出发的连线编号' },
        key: { type: 'string', required: true, description: '这件东西的短名，比如「第3页的图」' },
        what: { type: 'string', required: true, description: '它是什么，一句话' },
        detail: { type: 'string', description: '详情' },
      },
      output,
      async execute(args, exec) {
        try {
          const result = await kernel.handOver(sessionOf(exec), String(args.edge_id), { key: String(args.key), what: String(args.what), ...(args.detail === undefined ? {} : { detail: String(args.detail) }) })
          return result.hoarded ? '线先断开着，这件东西攒在线上了，接上以后会交过去。' : '交过去了。'
        } catch (error) {
          log.warn(`pantheon: hand_over failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'raise_issue',
      description: '你接不了某根交到你手上的线时发起商量。edge_id 是系统提示里交到你的那根线编号；topic 说清卡在哪，want 说清你需要对方怎么配合。',
      parameters: {
        edge_id: { type: 'string', required: true, description: '交到你手上的连线编号' },
        topic: { type: 'string', required: true, description: '现在卡在哪' },
        want: { type: 'string', required: true, description: '你希望对方怎么配合' },
      },
      output,
      async execute(args, exec) {
        try {
          const result = await kernel.raiseIssue(sessionOf(exec), String(args.edge_id), String(args.topic), String(args.want), exec.callId)
          return `已发起商量，编号 ${result.negotiationId}。等对方回应。`
        } catch (error) {
          log.warn(`pantheon: raise_issue failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'agree',
      description: '你和对方已经谈妥时记录约定。what 是新的交付约定，terms 是补充条件；如果发现了坑，pit 写问题，fix 写避免再踩的方法。',
      parameters: {
        negotiation_id: { type: 'string', required: true, description: '商量编号' },
        what: { type: 'string', description: '谈妥后的交付约定' },
        terms: { type: 'array', items: { type: 'string' }, description: '补充条件' },
        pit: { type: 'string', description: '发现的问题' },
        fix: { type: 'string', description: '避免再踩的方法' },
      },
      output,
      async execute(args, exec) {
        try {
          await kernel.agree(sessionOf(exec), String(args.negotiation_id), {
            ...(args.what === undefined ? {} : { what: String(args.what) }),
            ...(Array.isArray(args.terms) ? { terms: args.terms.map(String) } : {}),
            ...(args.pit === undefined ? {} : { pit: String(args.pit) }),
            ...(args.fix === undefined ? {} : { fix: String(args.fix) }),
          })
          return '约定已记下，双方会收到通知。'
        } catch (error) {
          log.warn(`pantheon: agree failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'negotiation_status',
      description: '查看这张图纸里正在商量或需要队长定的事项，也可以传 negotiation_id 查其中一场。',
      parameters: { negotiation_id: { type: 'string', description: '可选；指定商量编号' } },
      output,
      async execute(args, exec) {
        try {
          const rows = await kernel.negotiationStatus(sessionOf(exec), args.negotiation_id === undefined ? undefined : String(args.negotiation_id))
          return JSON.stringify(rows)
        } catch (error) {
          log.warn(`pantheon: negotiation_status failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'ack_annotation',
      description: '你收到了一条以「[批注 #编号]」开头的话：先回一句你打算怎么改，然后去改。',
      parameters: {
        id: { type: 'string', required: true, description: '批注编号（方括号里 # 后面那串）' },
        reply: { type: 'string', required: true, description: '回给用户的一句话' },
      },
      output,
      async execute(args, exec) {
        try {
          await kernel.ackAnnotation(sessionOf(exec), String(args.id), String(args.reply))
          return '记下了：你在改。改完调 resolve_annotation。'
        } catch (error) {
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'resolve_annotation',
      description: '你照一条批注改好了：说一句改了什么。changes 是你在图上做过的改动的编号（没有就不给）。',
      parameters: {
        id: { type: 'string', required: true, description: '批注编号' },
        summary: { type: 'string', required: true, description: '改了什么，一句话人话' },
        changes: { type: 'array', items: { type: 'string' }, description: '图上的改动编号' },
      },
      output,
      async execute(args, exec) {
        try {
          await kernel.resolveAnnotation(sessionOf(exec), String(args.id), String(args.summary), Array.isArray(args.changes) ? args.changes.map(String) : [])
          return '记下了：这条批注改好了。'
        } catch (error) {
          return refusal(error)
        }
      },
    }),
  ]
}

/**
 * 只有队长才挂的工具：派活、查锁和队、仲裁商量。
 * 内核那边本来就只许队长做这三件事（队员调会被拒），这里按种类分开挂，
 * 是为了工具的可见性和权限一致——不给队员看一个它按不动的“派活”。
 */
export function captainTools(kernel: Kernel, log: LoggerPort): DshToolDefinition[] {
  const sessionOf = (exec: DshToolExec): string => {
    if (exec.agent === undefined) throw new Error('no agent in this tool call')
    return exec.agent.id
  }
  return [
    defineTool({
      name: 'task_assign',
      description: '给一位队员派一件活。内核先拿锁、拿齐了才送去：要占哪位队员、要改图上哪样东西、要不要写共用的文件夹，都在 write_scope 里声明。拿不到锁的活会排队，图上写明在等谁、排第几——你用 task_status 查得到。',
      parameters: {
        node_id: { type: 'string', required: true, description: '派给谁（队员编号，系统提示里的连线那头）' },
        title: { type: 'string', required: true, description: '这件活的人话短名，比如「重排第 3 页」' },
        what: { type: 'string', required: true, description: '做什么' },
        for_whom: { type: 'string', required: true, description: '给谁做的' },
        cares_most: { type: 'string', required: true, description: '最在乎什么' },
        edge_id: { type: 'string', description: '做好了沿哪根线交回去（从那位队员出发的连线编号）' },
        // 对象必须明写 additionalProperties（宿主的规矩，不写就构造失败）；必填只能写在每个属性自己身上（required: true）。
        write_scope: {
          type: 'object',
          additionalProperties: false,
          description: '这件活要占什么。不填就是只写它自己的文件夹、不改图上的东西。',
          properties: {
            facts: {
              type: 'array',
              description: '图上要改的东西',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: { kind: { type: 'string', required: true, description: 'edge / node / domain' }, id: { type: 'string', required: true } },
              },
            },
            workspace: { type: 'string', description: 'own（只写自己的文件夹）或 shared（要写队伍共用的那棵树）' },
          },
        },
        deadline_ms: { type: 'number', description: '等多久算太久（毫秒）。不填用默认' },
        cost_cap: { type: 'number', description: '花费上限' },
      },
      output,
      async execute(args, exec) {
        try {
          const { input, droppedFacts } = translateAssign(args)
          const result = await kernel.assignTask(sessionOf(exec), input)
          // 有一句说一句：丢了几条不合规的 fact，要让队长知道，不悄悄吞掉。
          const dropped = droppedFacts > 0 ? ` 注意：write_scope 里有 ${droppedFacts} 条不合规的 fact 没被采纳（要有 kind 和 id）。` : ''
          return (result.delivery === 'waiting-lock'
            ? `活记下了（${result.taskId}），但要占的东西正被别人占着，先排在队里。用 task_status 看在等谁。`
            : `活记下并送到了（${result.taskId}）。`) + dropped
        } catch (error) {
          log.warn(`pantheon: task_assign failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'task_status',
      description: '看这张图纸此刻的锁和队：谁占着什么、谁在等、排第几。派活前先看一眼，就知道哪些活会排队。',
      parameters: {},
      output,
      async execute(_args, exec) {
        try {
          return JSON.stringify(await kernel.taskStatus(sessionOf(exec)))
        } catch (error) {
          log.warn(`pantheon: task_status failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'decide_negotiation',
      description: '商量满预算升级给你后，用这个工具给出你能决定的交付约定和简短理由。只有取决于用户本人意愿的事才向上报告，请用宿主的 ask_user_question 工具让树根问用户。',
      parameters: {
        negotiation_id: { type: 'string', required: true, description: '商量编号' },
        decision: { type: 'string', required: true, description: '最终采用的交付约定' },
        reason: { type: 'string', required: true, description: '为什么这样定' },
      },
      output,
      async execute(args, exec) {
        try {
          await kernel.decideNegotiation(sessionOf(exec), String(args.negotiation_id), String(args.decision), String(args.reason))
          return '你的决定已写回连线，双方会收到通知；它记在改动里，可以撤销。'
        } catch (error) {
          log.warn(`pantheon: decide_negotiation failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'captain_load',
      description: '看队长的负荷：每张图纸的队长压着几条回报没读、几件活没收回、静默多久，以及此刻在等的活和每把锁在谁手里。母体队长看全貌；别的队长只看自己那张。督察靠它拿数字，不靠转述。你自己就是母体队长、自己过线了时，你那一行会带一句 note 提醒你直接问用户。',
      parameters: { sheet_id: { type: 'string', description: '可选；只看这一张图纸' } },
      output,
      async execute(args, exec) {
        try {
          return JSON.stringify(await kernel.captainLoadSheet(sessionOf(exec), args.sheet_id === undefined ? undefined : String(args.sheet_id)))
        } catch (error) {
          log.warn(`pantheon: captain_load failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
    defineTool({
      name: 'escalate_load',
      description: '你自己压不住了的时候用：说清卡在哪。内核会把你此刻的负荷数字连同你的话一起送给母体队长——它拿着数字决定派人还是改派。不改你的账。你自己就是母体队长时没有人可送：内核只记账，并提醒你直接问用户。',
      parameters: { reason: { type: 'string', required: true, description: '卡在哪，一句话' } },
      output,
      async execute(args, exec) {
        try {
          const result = await kernel.escalateLoad(sessionOf(exec), String(args.reason))
          // 没送到要说实话——不能让队长以为已经有人知道了。
          if (result.sent) return '已经把你的话和此刻的数字送给母体队长了。'
          return result.because ?? '你的话记下了，但现在找不到母体队长，没送出去。等一会儿再试，或者看看过程记录。'
        } catch (error) {
          log.warn(`pantheon: escalate_load failed: ${String(error)}`)
          return refusal(error)
        }
      },
    }),
  ]
}

/** 系统提示里的一节：每位队员看到自己的那份，别的 agent 什么也看不到。 */
export function briefingText(briefing: Briefing): string {
  const lines = [
    '# 你在这支队伍里',
    `你是「${briefing.name}」。${briefing.duty}`,
    briefing.charter,
    briefing.bounds === '' ? '' : `不管的事：${briefing.bounds}`,
    briefing.requirements.length === 0 ? '' : `给你的要求：\n${briefing.requirements.map((r) => `- ${r}`).join('\n')}`,
  ]
  if (briefing.edges.length > 0) {
    lines.push('你的连线（做好了用 hand_over 交给它，带上连线编号）：')
    for (const edge of briefing.edges) lines.push(`- ${edge.id}：把「${edge.what}」交给「${edge.toName}」${edge.state === 'connected' ? '' : edge.state === 'disconnected' ? '（现在先断开着，交的东西会攒着）' : '（那头的人不在了）'}${edge.terms.length > 0 ? `。约定：${edge.terms.join('；')}` : ''}`)
  }
  lines.push('规矩：收到以「[批注 #编号]」开头的话，先调 ack_annotation 回一句，改完调 resolve_annotation。只有用户知道的事，写进你的结果里，让队长去问，不要自己猜。')
  if (briefing.kind === 'captain') {
    lines.push(
      '你是队长，多五样本事：',
      '- 派活用 task_assign：一件活一张任务单，在 write_scope 里说清它要占什么。内核先拿锁、拿齐了才送去；拿不到的会排队，不会悄悄跳过。',
      '- 派活前后用 task_status 看锁和队：谁占着什么、谁在等、排第几。',
      '- 商量满了次数会升级给你：能定的用 decide_negotiation 定下来（会写回连线、可撤销）；只有用户知道的事才用宿主的 ask_user_question 去问，不要替用户拿主意。',
      '- 用户叫停、换人、让活先放着，内核会通知你。别重派同一件活，先 task_status 看一眼。',
      '- 你自己压不住了（回报堆着读不完、活收不回、卡在某处）：用 escalate_load 说清卡在哪，母体队长会拿到你的数字来接手。想先看自己的负荷用 captain_load。别硬撑着不吭声——内核看见的只是数字，卡在哪只有你自己知道。你自己就是母体队长时没有人可报：直接问用户。',
    )
  }
  return lines.filter((line) => line !== '').join('\n')
}

/** 给一位 agent 挂工具要用的东西。工具定义只构造一次（见 buildMemberToolkits），这里只拿现成的。 */
export interface MemberMountOptions {
  ctx: DshContext
  kernel: Kernel
  log: LoggerPort
  /** 还没来得及写进档案的会话（队员刚出生）：先在这里认。 */
  pending: Map<string, string>
  /**
   * 两套工具定义。插件启动时构造一次（buildMemberToolkits）；不传就每次挂载现构造——
   * 只有测试和“还没接上启动流程”的老调用会走这条，正常启动都传。
   */
  toolkits?: MemberToolkits
  /**
   * 挂过谁、各挂了哪些的账（MemberMounts）：补挂时先照它卸旧的；挂成功记进去。不传就不记账——
   * 那就没有“卸载时跟着卸”这回事，只有测试里一次性的挂载可以不传。
   */
  mounts?: MemberMountsLike
  /**
   * 接上来的队员（带 botId）身上工具没挂全的账（MemberToolFailures）：挂不上时往里记，挂上了划掉；agents.ts 的 status 读它。
   * 不传 ＝ 不记，那图上就看不出这位的工具没挂全——只有测试里一次性的挂载可以不传，插件启动一定传。
   */
  failures?: MemberToolFailuresLike
}

/**
 * 两套工具的定义：队员那套，队长那套（队长 = 队员那套 + 这套）。
 */
export interface MemberToolkits {
  member: DshToolDefinition[]
  captain: DshToolDefinition[]
}

/**
 * 我们在谁身上挂过东西的账（见 MemberMounts）。插件启动时造一本，整个寿命里用同一本——
 * 插件卸载时照它全卸。测试里每次 rig 造一本。
 */
export interface MemberMountsLike {
  has(sessionId: string): boolean
  record(sessionId: string, kind: 'captain' | 'worker', disposers: readonly (() => void)[]): void
  unmount(sessionId: string): void
}

/**
 * 把两套工具定义构造出来——插件启动时做一次。
 * 构造会真的走宿主的 defineTool（参数写得不合它的规矩，这里就抛），所以这是我们最容易出错、
 * 也最该在启动时暴露的一步：以前它藏在每位 agent 的出生里，抛了被吞成一行日志，
 * 队长于是拿不到派活的工具，而简报还叫它用。
 */
export function buildMemberToolkits(kernel: Kernel, log: LoggerPort): MemberToolkits {
  const member = memberTools(kernel, log)
  const captain = captainTools(kernel, log)
  assertToolNames('memberTools', member, MEMBER_TOOLS)
  assertToolNames('captainTools', captain, CAPTAIN_TOOLS)
  return { member, captain }
}

/** 两套工具各自该有哪些名字——清单和实际造出来的对不上，就是有人改了工具没改清单（或者反过来）。 */
const assertToolNames = (label: string, built: readonly DshToolDefinition[], expected: readonly string[]): void => {
  const got = built.map((tool) => tool.name)
  if (got.length !== expected.length || got.some((name, index) => name !== expected[index])) {
    throw new Error(`pantheon: ${label} built [${got.join(', ')}] but the mount checklist says [${expected.join(', ')}]`)
  }
}

/** 我们在一位 agent 身上挂过的东西：它的种类（进日志和报错的话）和每一样工具的卸下函数。 */
interface MountedRecord {
  readonly kind: 'captain' | 'worker'
  readonly disposers: readonly (() => void)[]
}

/**
 * 我们在谁的身上挂过东西：会话编号 → 挂了哪些。
 *
 * 为什么要有这本账：工具是经 agent.ctx 挂的，落在 agent 自己的作用域里，归那位 agent 所有——插件卸载时它们不跟着走
 * （宿主的规矩：卸下函数是 register 返回的那一个，得由挂的人自己收）。所以这本账要由插件的寿命来收：
 * 卸载时一位一位卸干净；重载时活着的 agent 身上还留着上一回的工具，补挂之前先卸旧的，不然同一个名字在同一作用域里挂两次，
 * 宿主直接抛，而旧工具连着的是已经关掉的旧内核。
 */
export class MemberMounts {
  private readonly mounted = new Map<string, MountedRecord>()
  private readonly log: LoggerPort

  constructor(log: LoggerPort) {
    this.log = log
  }

  /** 这位 agent 身上有没有我们挂的东西。 */
  has(sessionId: string): boolean {
    return this.mounted.has(sessionId)
  }

  /** 记下这位 agent 身上挂了哪些（挂载成功的才记）。 */
  record(sessionId: string, kind: MountedRecord['kind'], disposers: readonly (() => void)[]): void {
    this.mounted.set(sessionId, { kind, disposers })
  }

  /**
   * 把这位 agent 身上我们挂过的东西卸掉。没挂过就什么都不做。
   * 卸的时候某一样失败了不挡住其余的（每一样都要轮到），但要把话留下——最后一起抛。
   */
  unmount(sessionId: string): void {
    const record = this.mounted.get(sessionId)
    if (record === undefined) return
    this.mounted.delete(sessionId)
    const problems: unknown[] = []
    for (const dispose of record.disposers) {
      try {
        dispose()
      } catch (error) {
        problems.push(error)
      }
    }
    if (problems.length > 0) throw new Error(`pantheon: could not unmount ${problems.length} of ${record.disposers.length} tools from ${sessionId} (${record.kind}): ${problems.map((problem) => String(problem)).join(' | ')}`)
    this.log.info(`pantheon: unmounted ${record.disposers.length} tools from ${sessionId} (${record.kind})`)
  }

  /** 插件卸载：把所有 agent 身上我们挂过的东西全卸掉。一位都不少，每位都轮到；有失败的留在最后一起抛。 */
  disposeAll(): void {
    const problems: unknown[] = []
    for (const sessionId of [...this.mounted.keys()]) {
      try {
        this.unmount(sessionId)
      } catch (error) {
        problems.push(error)
      }
    }
    if (problems.length > 0) throw new Error(`pantheon: could not unmount tools from ${problems.length} agent(s): ${problems.map((problem) => String(problem)).join(' | ')}`)
  }
}

/** 接上来的队员身上「万神殿的本事没挂全」时记下的两句人话（phrases.ts；status 原样报给内核，内核原样画到图上）。 */
export interface ToolsIncomplete {
  readonly message: string
  readonly whatYouCanDo?: string
}

/**
 * 接上来的队员（Bot 本人）身上工具没挂全的账：队员编号 → 那两句。挂不上时 mountMember 往里记，挂上了划掉；
 * agents.ts 的 status 读它、报给内核，图上才画得出“需要你”。
 * 只在内存里、不落盘，和「活没活着」同一类：每次插件启动都给活着的重挂一遍，挂上了就划掉；宿主重启后它自己重算。
 * 技术原因（哪样工具、宿主说了什么）不进这里——那些只进过程记录，图上不放。
 */
export interface MemberToolFailuresLike {
  note(nodeId: string, phrases: ToolsIncomplete): void
  clear(nodeId: string): void
  get(nodeId: string): ToolsIncomplete | undefined
}

export class MemberToolFailures implements MemberToolFailuresLike {
  private readonly failed = new Map<string, ToolsIncomplete>()

  note(nodeId: string, phrases: ToolsIncomplete): void {
    this.failed.set(nodeId, phrases)
  }

  clear(nodeId: string): void {
    this.failed.delete(nodeId)
  }

  get(nodeId: string): ToolsIncomplete | undefined {
    return this.failed.get(nodeId)
  }
}

/** 插件卸载时依次要收的东西。哪一样还没起来（启动失败）就没有哪一样。 */
export interface PantheonUnloadParts {
  ledger?: { disposeAll(): void }
  kernel?: { dispose(): void }
  closeStore?: () => Promise<void>
  log: LoggerPort
}

/**
 * 插件卸载：先卸工具、再关内核、最后关储物柜。这个次序不能换。
 * 工具的卸下函数只是从宿主的登记簿里划掉名字，不碰内核；反过来先关内核，一位 agent 正按着的工具会连到一个正在关的内核上。
 * 卸工具出了错不能挡住后面的：把话留下（日志），内核和储物柜照关——不然一次卸载失败会留下一个关不掉的内核。
 */
export function unloadPantheon(parts: PantheonUnloadParts): void {
  try {
    parts.ledger?.disposeAll()
  } catch (error) {
    parts.log.error(`pantheon: could not unmount tools on unload: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  }
  parts.kernel?.dispose()
  void parts.closeStore?.()
}

/**
 * 一位 agent 出生或冷恢复：认出它是哪位队员，挂上工具。
 * 万神殿自己生出来的队员（档案上没有 botId）挂不上就抛——不悄悄过去。
 * 接上来的队员（带 botId：图纸上的这位就是一位 Bot 本人）挂不上出声但放行（「七位接上图纸」步 2；Hermes 12-04 定）：见下面。
 */
export function mountMember(options: MemberMountOptions, agent: DshAgent): void {
  // 刚出生的会话还没记进档案，先在 pending 里按会话认出它是哪位队员；认出后再问种类。
  const pendingId = options.pending.get(agent.id)
  const node = pendingId === undefined ? options.kernel.nodeOfSession(agent.id) : undefined
  const kind = node?.kind ?? (pendingId === undefined ? undefined : options.kernel.nodeKind(pendingId))
  if (node === undefined && pendingId === undefined) return
  options.pending.delete(agent.id)
  // 万神殿自己生出来的队员：挂不上就往上抛。带着残缺工具活着的队长（简报叫它用 task_assign，它手里没有）比出生失败更坏。
  if (node?.botId === undefined) {
    mountTools(options, agent, kind)
    return
  }
  // 接上来的队员：挂工具这一步出什么都放行。这位 Bot 是用户自己的——抛上去，这位 agent 的出生就失败，
  // 等于万神殿把用户的 Bot 弄醒了又弄哑。出声走两条：真话（哪样工具、宿主说了什么，完整的栈）进过程记录；
  // 图上记成“需要你”、写那两句（MemberToolFailures → agents.ts 的 status → 内核）。它本人照常活着、照常说话。
  // 认人那几步（上面）不在放行之列：那里出的错照旧往上走——那不是“工具没挂上”，是另一回事。
  try {
    mountTools(options, agent, kind)
  } catch (error) {
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
    options.log.error(`pantheon: could not mount tools on attached teammate ${node.nodeId} (bot ${node.botId}) in session ${agent.id} (${kind}); left as it is so the bot stays usable, the blueprint shows it as needing you: ${detail}`)
    options.failures?.note(node.nodeId, kind === 'captain' ? ATTACHED_CAPTAIN_TOOLS_INCOMPLETE : ATTACHED_TOOLS_INCOMPLETE)
    return
  }
  options.failures?.clear(node.nodeId)
}

/**
 * 挂工具这一步本身（认人在 mountMember 里）。出错就抛——半套卸回去、账上不记；抛还是放行，由调用方按这位是哪一类队员定。
 */
function mountTools(options: MemberMountOptions, agent: DshAgent, kind: ReturnType<Kernel['nodeKind']>): void {
  // 同一位身上已经有我们挂过的东西（插件重载时活着的 agent 就是这样）：先卸旧的，再挂新的。
  // 不卸就挂，同一个名字在同一作用域里宿主直接抛；就算不抛，旧工具连着的也是已经关掉的旧内核。
  // 卸旧的失败的，不许带病往下挂——卸不干净说明宿主那边的状态和账对不上，出声比悄悄叠一层好。
  options.mounts?.unmount(agent.id)
  const toolkits = options.toolkits ?? buildMemberToolkits(options.kernel, options.log)
  // 队长 = 队员那套 + 队长那套。队员不挂队长那套——工具看得见就该按得动。
  const wanted = kind === 'captain' ? [...toolkits.member, ...toolkits.captain] : toolkits.member
  const checklist = wanted.map((tool) => tool.name)
  // 这里不再写 ctx.tools?.：宿主没有工具服务（inject 没兑现）就出声，不能悄悄跳过。
  const tools = agent.ctx.tools
  if (tools === undefined) throw new Error(`pantheon: cannot mount tools on ${agent.id} (${kind}): this agent's ctx has no tools service`)
  const disposers: (() => void)[] = []
  try {
    for (const tool of wanted) {
      let dispose: () => void
      try {
        dispose = tools.register(tool)
      } catch (error) {
        // 点名是哪一样：宿主的错话里多半没有我们的工具名，事后查过程记录的人对不上是哪一样没挂上。
        throw new Error(`pantheon: could not register tool "${tool.name}" on ${agent.id} (${kind}): ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      }
      disposers.push(dispose)
    }
    // 挂完按名核对：要挂的每一个都得在“这位 agent 看得见的清单”里。register 回了不算数，看得见才算。
    // 工具是经 agent.ctx.tools 挂的，落在 agent 自己的作用域里；问它看得见什么，就把 agent 自己当 scope 传
    // （不带 scope 读到的是全局那一层，我们的工具不在那儿）。
    const visible = new Set(tools.definitions(agent).map((definition) => definition.name))
    const missing = checklist.filter((name) => !visible.has(name))
    if (missing.length > 0) {
      throw new Error(`pantheon: mounted tools on ${agent.id} (${kind}) but ${missing.length} of ${checklist.length} are not visible there: ${missing.join(', ')}`)
    }
  } catch (error) {
    // 挂到一半失败：把这一轮已经挂上的卸回去，别在它身上留半套工具（下回重挂会撞重名，人也看不出是半套）。
    for (const dispose of disposers) {
      try {
        dispose()
      } catch (cleanupError) {
        options.log.error(`pantheon: could not unmount a half-mounted tool from ${agent.id} (${kind}): ${cleanupError instanceof Error ? (cleanupError.stack ?? cleanupError.message) : String(cleanupError)}`)
      }
    }
    throw error
  }
  options.mounts?.record(agent.id, kind === 'captain' ? 'captain' : 'worker', disposers)
  options.log.info(`pantheon: mounted ${checklist.length} tools on ${agent.id} (${kind})`)
}

/** 插件一装上就登记：以后每位 agent 出生都走 mountMember；系统提示那一节按会话现查。 */
export function installMemberSupport(options: MemberMountOptions): void {
  const { ctx, kernel } = options
  ctx.on('agent/created', (payload: { agent: DshAgent }) => {
    try {
      mountMember(options, payload.agent)
    } catch (error) {
      // 先在我们自己的日志里留下完整的话，再让它抛出去。宿主对 agent/created 的监听是串行等的，
      // 监听一抛，这位 agent 的出生就失败——这是有意的：带着残缺工具活着的队长（简报叫它用
      // task_assign，它手里没有）比出生失败更坏。但失败必须留下能查的话，不能只剩宿主一句“创建失败”。
      // 走到这里的只有万神殿自己生出来的队员：接上来的队员挂不上，mountMember 自己出声、不抛（见那边）。
      options.log.error(`pantheon: could not mount tools on ${payload.agent.id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      throw error
    }
  })
  ctx.effect(() => ctx.systemPrompt!.section({
    name: 'pantheon-member',
    order: 10200,
    interpolate: false,
    text: (context) => {
      const id = context.agent?.id
      if (id === undefined) return ''
      const pending = options.pending.get(id)
      const briefing = kernel.briefing(id)
      if (briefing !== undefined) return briefingText(briefing)
      return pending === undefined ? '' : '你是 Pantheon 图纸上的一位队员，正在出生。等你的第一条任务。'
    },
  }), 'pantheon: member briefing')
}
