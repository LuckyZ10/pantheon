/**
 * 搬家 / 出生：把一支队伍的档案搬进内核，再在宿主里一位一位生出来（validate-pantheon.md §0.2、ADR-010）。
 *
 *   1. 内核先建图纸、队长、队员、圈、连线的档案（只搬档案，不搬老对话）；
 *   2. 队长先出生（树根），但先不合上；
 *   3. 队员一位一位由队长派出来，每派一位把会话编号记上档案；
 *   4. 全部到齐，队长合上。
 * 重启之后再跑一遍是空操作：档案里已经有会话编号的不再生。
 *
 * 宿主里既没配路线、也没有默认模型时，出生在 agents.spawn 里就被拒（W242 定的）。这里接住它，把原因记在图纸档案上就回：
 * 图纸说“需要你”，底栏写那两句（名牌不写：长句进名牌会被卡片压住，Athena 定稿）。**不能让这一抛往上走**——出生跑在插件的 ready 里，一抛，读写全回
 * “遇到一个问题”，整块插件哑了，用户反而看不到“去配模型”这句。别的错照旧往上抛，插件如实起不来。
 * 每次启动都会再走到这里，所以配好模型、把插件关掉再打开，队伍就活过来，记着的原因在队长合上时清掉。
 */
import { KernelError, refOf, type AgentPort, type LoggerPort, type TeamSpec } from '../../core/src/index.ts'
import type { Kernel } from '../../core/src/index.ts'

export interface BootstrapDeps {
  kernel: Kernel
  agents: AgentPort
  log: LoggerPort
}

export async function bootstrapTeam(deps: BootstrapDeps, spec: TeamSpec): Promise<void> {
  const { kernel, agents, log } = deps
  if (agents.spawn === undefined) throw new KernelError('assembling', '这个宿主现在生不出队员', '稍等')
  await kernel.importTeam(spec)
  const team = kernel.teamOf(spec.id)
  const captain = team?.captain
  if (team === undefined || captain === undefined) throw new KernelError('unknown', '这张图纸还没有队长', '稍等')

  if (captain.sessionId === undefined) {
    let born: { sessionId: string }
    try {
      born = await agents.spawn(refOf(captain), undefined, captain.charter)
    } catch (error) {
      if (!(error instanceof KernelError) || error.code !== 'needs-you') throw error
      // 只接“需要你”：宿主里没建会话，队伍一位都没生。原因记在图纸上，不只在日志里。
      await kernel.noteBirthRefused(spec.id, { message: error.message, ...(error.whatYouCanDo === undefined ? {} : { whatYouCanDo: error.whatYouCanDo }) })
      log.warn(`pantheon: team "${spec.id}" was not born: ${error.message}${error.whatYouCanDo === undefined ? '' : ` · ${error.whatYouCanDo}`}`)
      return
    }
    await kernel.attachSession(captain.id, born.sessionId)
    log.info(`pantheon: captain of "${spec.id}" was born`)
  }
  const live = kernel.teamOf(spec.id)
  const liveCaptain = live?.captain
  if (liveCaptain === undefined) throw new KernelError('unknown', '队长出生后没有留下档案', '稍等')
  for (const member of live?.members ?? []) {
    if (member.sessionId !== undefined) continue
    const born = await agents.spawn(refOf(member), refOf(liveCaptain), member.charter)
    await kernel.attachSession(member.id, born.sessionId)
    log.info(`pantheon: member "${member.name}" of "${spec.id}" was born`)
  }
  await kernel.sealCaptain(spec.id)
  // 部署搬进来的这支队伍就是看管母体定义的万神殿队伍：它的队长是母体队长（§12.4）。
  // 已经指定过就是空操作，后来的队伍不顶替。
  await kernel.designateMotherCaptain(liveCaptain.id)
}
