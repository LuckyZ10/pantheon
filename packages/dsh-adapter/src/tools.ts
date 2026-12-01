/**
 * 给每位队员挂上内核给它的几样东西（ADR-008：圈的本事 = 在 agent/created 时给它的 agent.ctx 按成员关系注册）。
 *
 *   - 系统提示里的一节：你是谁、管什么、不管什么、给你的要求、你的连线通到谁；
 *   - 三个工具：交活（hand_over）、接批注（ack_annotation）、改好了（resolve_annotation）。
 *
 * 第一版不收窄队员手里的宿主工具（read/write/bash……）——收窄要一张“逻辑名 → 实际名”的准表，
 * 表不对会让队员出生失败。这是已知缺口，记在 lessons 里。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { KernelError, type Briefing, type LoggerPort } from '../../core/src/index.ts'
import type { Kernel } from '../../core/src/index.ts'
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
        write_scope: {
          type: 'object',
          description: '这件活要占什么。不填就是只写它自己的文件夹、不改图上的东西。',
          properties: {
            facts: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', description: 'edge / node / domain' }, id: { type: 'string' } }, required: ['kind', 'id'] }, description: '图上要改的东西' },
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
      '你是队长，多三样本事：',
      '- 派活用 task_assign：一件活一张任务单，在 write_scope 里说清它要占什么。内核先拿锁、拿齐了才送去；拿不到的会排队，不会悄悄跳过。',
      '- 派活前后用 task_status 看锁和队：谁占着什么、谁在等、排第几。',
      '- 商量满了次数会升级给你：能定的用 decide_negotiation 定下来（会写回连线、可撤销）；只有用户知道的事才用宿主的 ask_user_question 去问，不要替用户拿主意。',
      '- 用户叫停、换人、让活先放着，内核会通知你。别重派同一件活，先 task_status 看一眼。',
      '- 你自己压不住了（回报堆着读不完、活收不回、卡在某处）：用 escalate_load 说清卡在哪，母体队长会拿到你的数字来接手。想先看自己的负荷用 captain_load。别硬撑着不吭声——内核看见的只是数字，卡在哪只有你自己知道。你自己就是母体队长时没有人可报：直接问用户。',
    )
  }
  return lines.filter((line) => line !== '').join('\n')
}

export interface MemberMountOptions {
  ctx: DshContext
  kernel: Kernel
  log: LoggerPort
  /** 还没来得及写进档案的会话（队员刚出生）：先在这里认。 */
  pending: Map<string, string>
}

/** 一位 agent 出生或冷恢复：认出它是哪位队员，挂上工具。 */
export function mountMember(options: MemberMountOptions, agent: DshAgent): void {
  // 刚出生的会话还没记进档案，先在 pending 里按会话认出它是哪位队员；认出后再问种类。
  const pendingId = options.pending.get(agent.id)
  const node = pendingId === undefined ? options.kernel.nodeOfSession(agent.id) : undefined
  const kind = node?.kind ?? (pendingId === undefined ? undefined : options.kernel.nodeKind(pendingId))
  if (node === undefined && pendingId === undefined) return
  options.pending.delete(agent.id)
  try {
    for (const tool of memberTools(options.kernel, options.log)) agent.ctx.tools?.register(tool)
    // 队长多几样：派活、查锁和队、仲裁。队员不挂——工具看得见就该按得动。
    if (kind === 'captain') for (const tool of captainTools(options.kernel, options.log)) agent.ctx.tools?.register(tool)
  } catch (error) {
    // 没挂上工具，这位队员就交不了活：要出声，不能悄悄过去。
    options.log.error(`pantheon: could not mount member tools on ${agent.id}: ${String(error)}`)
  }
}

/** 插件一装上就登记：以后每位 agent 出生都走 mountMember；系统提示那一节按会话现查。 */
export function installMemberSupport(options: MemberMountOptions): void {
  const { ctx, kernel } = options
  ctx.on('agent/created', (payload: { agent: DshAgent }) => { mountMember(options, payload.agent) })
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
