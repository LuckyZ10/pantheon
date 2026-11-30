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
      name: 'decide_negotiation',
      description: '你是这张图纸的队长，商量满预算升级给你后，用这个工具给出你能决定的交付约定和简短理由。只有取决于用户本人意愿的事才向上报告，请用宿主的 ask_user_question 工具让树根问用户。',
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
  const node = options.pending.get(agent.id) ?? options.kernel.nodeOfSession(agent.id)
  if (node === undefined) return
  options.pending.delete(agent.id)
  try {
    for (const tool of memberTools(options.kernel, options.log)) agent.ctx.tools?.register(tool)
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
