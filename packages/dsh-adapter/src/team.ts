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
 *
 * 接上来的队员（档案上带 botId：图纸上的这位就是一位 Bot 本人，「七位接上图纸」步 2 · A3）不出生：问名单它此刻住在哪，
 * 查到就把当前这段记上档案；查不到就不记会话，也**不退回档案上的旧编号、不退回 Bot 编号本身**（Hermes 定）。
 * 查不到的那一位不挡别人：队伍照样合上，够得着的照常说话；图上把它画成“需要你”（A2 的画法），
 * 名单后来对上了它自己恢复（agents.ts 的 status 查到就记上），不用重启插件。
 *
 * 队长是接上来的 Bot、又查不到，队里还有要队长派出来的队员：没人派它出来。这时不硬生——这一抛往上走就是整块插件起不来；
 * 也不当成“出生被拒”——那会让整张图卡住，够得着的队员也聊不了。它的出生记在适配层手里（heldBirths），队伍照样合上，
 * 图上写“还没出生：队长找不到，没人派它出来”；每次启动都会再试一遍，队长找得到了、把插件关掉再打开，它就出生。
 */
import { KernelError, refOf, type AgentPort, type LoggerPort, type TeamSpec } from '../../core/src/index.ts'
import type { Kernel } from '../../core/src/index.ts'
import { isUnreachableCode } from './agents.ts'

export interface BootstrapDeps {
  kernel: Kernel
  agents: AgentPort
  log: LoggerPort
  /**
   * 这位 Bot 此刻住在哪个会话（适配层问 DS Bot 的名单；没有回 undefined）。不给 ＝ 一律查不到。
   * 只有档案上带 botId 的队员用得上。
   */
  botSession?: (botId: string) => string | undefined
  /**
   * 出生被搁下的队员记在这儿（A3）：要队长派出来，队长却是接上来的 Bot、这一刻够不着。和适配层的 status 共用同一个集合
   * （createDshAgents 的 heldBirths）——那边照它把这位画成“需要你”。不给 ＝ 照旧往上抛。
   */
  heldBirths?: Set<string>
}

export async function bootstrapTeam(deps: BootstrapDeps, spec: TeamSpec): Promise<void> {
  const { kernel, agents, log } = deps
  if (agents.spawn === undefined) throw new KernelError('assembling', '这个宿主现在没法让队员上岗', '稍等')
  await kernel.importTeam(spec)
  const team = kernel.teamOf(spec.id)
  const captain = team?.captain
  if (team === undefined || captain === undefined) throw new KernelError('unknown', '这张图纸还没有队长', '稍等')

  /**
   * 接上来的队员：问名单它此刻住在哪。查到就把当前这段记上档案（给内核「出生了没有」的旧判断用；它不是真相——
   * 送话前适配层每次都现问），回 true；查不到回 false：不出生、不记会话，日志写真话。
   */
  const attachBot = async (nodeId: string, name: string, botId: string): Promise<boolean> => {
    const now = deps.botSession?.(botId)
    if (now === undefined) {
      log.warn(`pantheon: could not tell where attached bot ${botId} (${name} on ${spec.id}) lives now; it is not on the team until the roster knows`)
      return false
    }
    await kernel.attachSession(nodeId, now)
    log.info(`pantheon: attached bot ${name} of "${spec.id}" to the session it lives in now`)
    return true
  }

  if (captain.sessionId === undefined && captain.botId !== undefined) {
    await attachBot(captain.id, captain.name, captain.botId)
  } else if (captain.sessionId === undefined) {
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
  if (liveCaptain === undefined) throw new KernelError('unknown', '队长上岗后没有留下档案', '稍等')
  for (const member of live?.members ?? []) {
    if (member.sessionId !== undefined) continue
    // 接上来的队员不生。
    if (member.botId !== undefined) {
      await attachBot(member.id, member.name, member.botId)
      continue
    }
    let born: { sessionId: string }
    try {
      born = await agents.spawn(refOf(member), refOf(liveCaptain), member.charter)
    } catch (error) {
      // 队长是接上来的 Bot、这一刻够不着：它派不出人（适配层 agents.ts 的 ensureRootLive，错上带 code）。
      // 不硬生——这一抛往上走就是整块插件起不来，一位队长的问题变成所有图纸的问题；也不走下面“出生被拒”那条——
      // 那会让整张图卡住，够得着的队员也聊不了。出生记下来（图上画成“需要你”），队伍照样合上。
      // 每次启动都会再走到这里：队长找得到了，把插件关掉再打开，它就出生。
      if (isUnreachableCode((error as { code?: unknown } | null)?.code) && deps.heldBirths !== undefined) {
        deps.heldBirths.add(member.id)
        log.warn(`pantheon: member "${member.name}" of "${spec.id}" was not born: its captain is an attached bot that cannot be reached now; pantheon will try again next time it starts`)
        continue
      }
      if (!(error instanceof KernelError) || error.code !== 'needs-you') throw error
      // 队员出生被拒（宿主没有模型）和队长被拒同一个规矩：记在图纸上就回，不让这一抛往上走。
      // 队长是接上来的 Bot 时走得到这里——它不出生，也就没在第一步替队伍挡下“没配模型”。
      await kernel.noteBirthRefused(spec.id, { message: error.message, ...(error.whatYouCanDo === undefined ? {} : { whatYouCanDo: error.whatYouCanDo }) })
      log.warn(`pantheon: team "${spec.id}" was not born: member "${member.name}" was refused: ${error.message}${error.whatYouCanDo === undefined ? '' : ` · ${error.whatYouCanDo}`}`)
      return
    }
    await kernel.attachSession(member.id, born.sessionId)
    log.info(`pantheon: member "${member.name}" of "${spec.id}" was born`)
  }
  await kernel.sealCaptain(spec.id)
  // 部署搬进来的这支队伍就是看管母体定义的万神殿队伍：它的队长是母体队长（§12.4）。
  // 已经指定过就是空操作，后来的队伍不顶替。
  await kernel.designateMotherCaptain(liveCaptain.id)
}
