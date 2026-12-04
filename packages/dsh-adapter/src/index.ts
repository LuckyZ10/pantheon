/**
 * Pantheon 的 DSH 适配层入口：一块宿主插件。DSH 加载组合包后调的就是这个 `apply`。
 *
 * 它只做接线：
 *   1. 打开储物柜里的 pantheon domain，交给内核；
 *   2. 把内核的“队员口子”接到宿主的 agent、会话、子代理上；
 *   3. 每位 agent 出生时挂上内核给它的工具和系统提示；
 *   4. 把 `/api/pantheon/*` 挂到宿主的 API 通道上（网页版和桌面版都走这条）；
 *   5. 配置里写了队伍档案，就搬进来、一位一位生出来。
 * 内核没起来之前，通道照挂，但读写都如实回“遇到一个问题，它们正在整理”。
 */
import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { Kernel, refOf, type LoggerPort, type TeamSpec } from '../../core/src/index.ts'
import type { Push } from '../../contract/src/index.ts'
import type { PantheonBackend } from '../../contract/src/host.ts'
import { createPantheonRoutes } from '../../contract/src/host.ts'
import { createDshAgents, type DshAgents } from './agents.ts'
import type { DshAgentRegistry, DshContext } from './dsh.ts'
import { openPantheonStore } from './storage.ts'
import { readRoster } from './roster.ts'
import { buildMemberToolkits, installMemberSupport, MemberMounts, MemberToolFailures, mountMember, unloadPantheon } from './tools.ts'
import { bootstrapTeam } from './team.ts'

export const name = 'pantheon'
/** 这些宿主服务不到位，插件不启动（DSH 会等它们）。 */
export const inject = ['connection', 'storageDomain', 'sessions', 'tools', 'systemPrompt']

export interface PantheonConfig {
  /** 一支队伍的档案文件（JSON）。第一次启动时照它建队、出生；之后是空操作。绝对路径，或相对 DSH_HOME。 */
  team?: string
  /**
   * 给这支队生的队员指定 AI 路线（开发和测试用；正式界面由母体的大模型管理圈调）。不配就用宿主默认
   * （DeepSeek Harness「设置 → 模型」里选的那个）；两样都没有，队伍出生前就被拒，不在宿主里建会话，图纸上说为什么。
   */
  modelRoute?: { provider: string; model: string }
  /** 把通道里的问题也写进宿主日志（调试用）。 */
  debug?: boolean
}

const parseConfig = (raw: unknown): PantheonConfig => {
  if (raw === null || typeof raw !== 'object') return {}
  const record = raw as Record<string, unknown>
  return {
    ...(typeof record.team === 'string' && record.team !== '' ? { team: record.team } : {}),
    ...(record.debug === true ? { debug: true } : {}),
    ...(record.modelRoute !== null && typeof record.modelRoute === 'object'
      && typeof (record.modelRoute as { provider?: unknown }).provider === 'string'
      && typeof (record.modelRoute as { model?: unknown }).model === 'string'
      ? { modelRoute: { provider: (record.modelRoute as { provider: string }).provider, model: (record.modelRoute as { model: string }).model } }
      : {}),
  }
}

const readTeamSpec = (path: string): TeamSpec => {
  const file = isAbsolute(path) ? path : resolve(process.env.DSH_HOME ?? '.', path)
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<TeamSpec>
  if (parsed === null || typeof parsed !== 'object' || typeof parsed.id !== 'string' || typeof parsed.name !== 'string'
    || parsed.captain === undefined || typeof parsed.captain.name !== 'string' || !Array.isArray(parsed.members)) {
    throw new Error(`team file ${file} is not a team profile (needs id, name, captain{name}, members[])`)
  }
  return {
    id: parsed.id,
    name: parsed.name,
    purpose: parsed.purpose ?? '',
    ...(parsed.order === undefined ? {} : { order: parsed.order }),
    captain: { name: parsed.captain.name, duty: parsed.captain.duty ?? '', charter: parsed.captain.charter ?? '', bounds: parsed.captain.bounds ?? '', ...(parsed.captain.tools === undefined ? {} : { tools: parsed.captain.tools }), ...(parsed.captain.cwd === undefined ? {} : { cwd: parsed.captain.cwd }) },
    members: parsed.members.map((member) => ({ name: String(member.name ?? ''), duty: String(member.duty ?? ''), charter: String(member.charter ?? ''), bounds: String(member.bounds ?? ''), ...(member.tools === undefined ? {} : { tools: member.tools }), ...(member.cwd === undefined ? {} : { cwd: member.cwd }), ...(member.accent === undefined ? {} : { accent: member.accent }) })),
  }
}

export function apply(ctx: DshContext, rawConfig: unknown): void {
  const config = parseConfig(rawConfig)
  const logger = ctx.logger ?? console
  const log: LoggerPort = {
    info: (message) => logger.info(message),
    warn: (message) => logger.warn(message),
    error: (message) => logger.error(message),
  }
  /** 刚保留、还没写进档案的会话编号 → 队员编号。 */
  const pending = new Map<string, string>()
  /** 通道先挂、内核后起：先来订推送的先记着，内核起来再接上。 */
  const listeners = new Set<(push: Push) => void>()
  let kernel: Kernel | undefined
  /** 队员口子。启动时核冷队长那件事要用它，所以提到外面来（和 kernel 一样：ready 链上才造出来）。 */
  let agents: DshAgents | undefined
  /** 我们在哪些 agent 身上挂过工具的账（启动后才有；卸载时照它全卸）。 */
  let ledger: MemberMounts | undefined
  let closeStore: (() => Promise<void>) | undefined
  /** 插件在收了：启动时核冷队长的那件事，别在这时候再去叫醒谁。 */
  let closing = false

  const ready: Promise<Kernel> = (async () => {
    const opened = await openPantheonStore(ctx)
    closeStore = () => opened.close()
    // DS Bot 的名单（哪位 Bot 此刻住在哪个会话）：每次用都现取、不进 inject（没装 DS Bot 的宿主上它就是空的）。
    // 两处用它：适配层送话、读对话之前问「它此刻住在哪」（agents.ts 的 botSession）；内核认人时问「这个会话是哪位 Bot 的」。
    // 名单不在，两条都永远回空，和以前一模一样。
    const roster = readRoster(ctx, log)
    // 出生被搁下的队员（队长是接上来的 Bot、出生那一刻够不着）：适配层照它画“需要你”，bootstrapTeam 往里记。同一个集合。
    const heldBirths = new Set<string>()
    // 接上来的队员身上工具没挂全的账：挂工具的往里记、挂上了划掉（tools.ts），status 读它、报给内核（agents.ts）。同一个，两边共用；只在内存里。
    const toolFailures = new MemberToolFailures()
    const created = createDshAgents({
      ctx,
      log,
      pending,
      heldBirths,
      toolFailures,
      ...(config.modelRoute === undefined ? {} : { agentOptions: config.modelRoute }),
      ...(config.debug === true ? { debug: true } : {}),
      botSession: (botId) => roster.botSession(botId),
      // 适配层查到一位接上来的队员此刻住在哪、档案上还没记会话：让内核记上（它从此算「出生了」，不用重启插件）。
      // 内核这时一定已经造好——status 只在内核起来之后才会被问。记上了、没记上，都写一行：事后查得到它是怎么回来的。
      noteLocated: (nodeId, sessionId) => {
        const noting = kernel?.attachSession(nodeId, sessionId)
        if (noting === undefined) return Promise.reject(new Error('the kernel is not up yet'))
        return noting.then(
          () => { log.info(`pantheon: attached teammate ${nodeId} lives in session ${sessionId} now; recorded on its record`) },
          (error: unknown) => {
            log.warn(`pantheon: could not record where attached teammate ${nodeId} lives now: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
            throw error
          },
        )
      },
      rootOfChild: (child) => {
        const captain = kernel?.teamOf(child.sheetId)?.captain
        return captain === undefined ? undefined : refOf(captain)
      },
    })
    agents = created
    const started = new Kernel({ store: opened.store, agents: created, log, sessionBot: (sessionId) => roster.sessionBot(sessionId) })
    kernel = started
    // 两套工具在这里构造一次。参数写得不合宿主的规矩，这一步就抛——进了下面 ready.catch，
    // 宿主日志里是完整的栈，插件如实起不来；而不是每位 agent 出生时各吞一行日志、队长拿不到派活的工具。
    const toolkits = buildMemberToolkits(started, log)
    // 我们在哪些 agent 身上挂过工具的账。工具经 agent.ctx 挂，归 agent 的作用域所有，插件卸载时宿主不会替我们卸——
    // 所以自己记着，卸载时照账全卸（见下面 'pantheon: lifetime' 那一段）。
    const mounts = new MemberMounts(log)
    ledger = mounts
    const mountOptions = { ctx, kernel: started, log, pending, toolkits, mounts, failures: toolFailures }
    installMemberSupport(mountOptions)
    // 先把存着的东西读明白（游标、母体、索引、没办完的改动），再给活着的 agent 挂工具。
    // 插件重载时宿主里可能已经有活着的 agent：出生事件不会再发一遍，要在这里补挂一次。
    // 认出“这个会话是哪位队员”靠的是索引，索引以前在 start() 里才立——补挂跑在它前面，一位都认不出，
    // 重载之后队长、队员手里都是空的，日志里连一行“挂上了”都没有（PR #30 上 Theseus 的验证审）。
    // 次序于是是：load()（认得人）→ 挂工具 → start()（恢复投递）。不能只把补挂挪到 start() 之后：
    // start() 里有两处会给活着的队员送话——线上攒着的活交过去、没确认送到的任务单重发——话一到队员就动手，
    // 动手要用工具，所以工具不能晚于它。
    await started.load()
    // 它们身上可能还留着上一回挂的工具——mountMember 会先照账卸旧的（账是这一回新造的，所以一般没有；
    // 真正挡住重名的是上一回卸载时卸干净了，见 'pantheon: lifetime'）。
    const agentsService = ctx.get('agents') as DshAgentRegistry | undefined
    if (agentsService === undefined) log.warn('pantheon: this host shows no agent registry; tools will be mounted as agents are created')
    const live = agentsService?.list() ?? []
    for (const agent of live) mountMember(mountOptions, agent)
    // 补挂落空不能不留痕：宿主里有几位活着的、我们给几位挂上了，写一行（万神殿自己生的挂不上，mountMember 会抛，进下面的 ready.catch；
    // 接上来的队员挂不上不抛——出声但放行，图上记成“需要你”，这里如实不算在“挂上了”里）。
    log.info(`pantheon: tools mounted on ${live.filter((agent) => mounts.has(agent.id)).length} of ${live.length} live agent(s)`)
    await started.start()
    for (const listener of listeners) started.subscribe(listener)
    if (config.team !== undefined) {
      await bootstrapTeam({ kernel: started, agents: created, log, heldBirths, botSession: (botId) => roster.botSession(botId) }, readTeamSpec(config.team))
    }
    log.info('pantheon: kernel ready')
    return started
  })()
  ready.catch((error: unknown) => {
    log.error(`pantheon: could not start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  })

  // 冷着的队长还叫不叫得醒，启动时核一遍（W284 的 B）。以前不核：宿主默认被清掉后一重启，图纸写着“一切正常”，
  // 要到用户开口才撞出来，还只撞成一条几秒就没了的提示条。现在内核一起来就核，叫不醒的记在它身上、推给界面。
  // 会话存储可能比插件晚到（宿主里它读不了就恢复不了会话）：不进 inject——没有它插件照样装得上——等它到了再核。
  // 这一步不挡着 ready：内核该起来就起来，核的结果自己推给界面。
  ctx.inject(['sessionPersistence'], function checkColdCaptains() {
    void ready.then(async (started) => {
      // 内核起来了，口子一定在：同一条链上先造的它。
      const port = agents
      if (port === undefined) return
      await port.checkColdCaptains(started.coldCaptains(), () => closing)
    }, () => {}).catch((error: unknown) => {
      log.warn(`pantheon: could not check the cold captains: ${error instanceof Error ? error.message : String(error)}`)
    })
  })

  // 卸载：先卸工具、再关内核、最后关储物柜，次序和理由写在 unloadPantheon 里（tools.ts），那边有测试管着。
  ctx.effect(() => () => {
    closing = true
    unloadPantheon({ ledger, kernel, closeStore, log })
  }, 'pantheon: lifetime')

  const backend: PantheonBackend = {
    async read(op, args) {
      return (await ready).read(op, args)
    },
    async command(envelope) {
      return (await ready).command(envelope)
    },
    subscribe(listener) {
      listeners.add(listener)
      const off = kernel?.subscribe(listener)
      return () => {
        listeners.delete(listener)
        off?.()
      }
    },
  }

  const routes = createPantheonRoutes(backend, {
    onDebug: (message) => (config.debug ? log.warn(message) : undefined),
  })
  for (const route of routes) {
    ctx.effect(() => ctx.connection!.fetch.register(route), `pantheon: ${route.path}`)
  }
}
