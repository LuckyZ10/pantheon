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
import { createDshAgents } from './agents.ts'
import type { DshAgentRegistry, DshContext } from './dsh.ts'
import { openPantheonStore } from './storage.ts'
import { installMemberSupport, mountMember } from './tools.ts'
import { bootstrapTeam } from './team.ts'

export const name = 'pantheon'
/** 这些宿主服务不到位，插件不启动（DSH 会等它们）。 */
export const inject = ['connection', 'storageDomain', 'sessions', 'tools', 'systemPrompt']

export interface PantheonConfig {
  /** 一支队伍的档案文件（JSON）。第一次启动时照它建队、出生；之后是空操作。绝对路径，或相对 DSH_HOME。 */
  team?: string
  /** 给这支队生的队员指定 AI 路线（开发和测试用；正式界面由母体的大模型管理圈调）。 */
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
  let closeStore: (() => Promise<void>) | undefined

  const ready: Promise<Kernel> = (async () => {
    const opened = await openPantheonStore(ctx)
    closeStore = () => opened.close()
    const agents = createDshAgents({
      ctx,
      log,
      pending,
      ...(config.modelRoute === undefined ? {} : { agentOptions: config.modelRoute }),
      ...(config.debug === true ? { debug: true } : {}),
      rootOfChild: (child) => {
        const captain = kernel?.teamOf(child.sheetId)?.captain
        return captain === undefined ? undefined : refOf(captain)
      },
    })
    const started = new Kernel({ store: opened.store, agents, log })
    kernel = started
    installMemberSupport({ ctx, kernel: started, log, pending })
    // 插件重载时宿主里可能已经有活着的 agent：出生事件不会再发一遍，这里补挂一次。
    const agentsService = ctx.get('agents') as DshAgentRegistry | undefined
    for (const agent of agentsService?.list() ?? []) mountMember({ ctx, kernel: started, log, pending }, agent)
    await started.start()
    for (const listener of listeners) started.subscribe(listener)
    if (config.team !== undefined) {
      await bootstrapTeam({ kernel: started, agents, log }, readTeamSpec(config.team))
    }
    log.info('pantheon: kernel ready')
    return started
  })()
  ready.catch((error: unknown) => {
    log.error(`pantheon: could not start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  })

  ctx.effect(() => () => {
    kernel?.dispose()
    void closeStore?.()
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
