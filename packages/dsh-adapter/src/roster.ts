/**
 * DS Bot 的名单（「七位接上图纸」步 2 · A1；设计 docs/architecture/attach-live-bots.md §5，细则 docs/handoff/w291-conclusion.md §三 A1）。
 *
 * 接上来的队员是 Bot 本人。Bot 的对话会换段（压缩一次换一个会话编号），档案上记的会话编号只是「上次见到它住在哪」；
 * 真相在 DS Bot 那里：这个会话是哪位 Bot 的（sessionBot）、这位 Bot 此刻住在哪（botSession）。
 * DS Bot 通过宿主上的服务 dsBotRoster 给（Fei-Craft/DS-Bot #3028，还没接）。这里立的是**万神殿要的最小形状**，不是 DS Bot 的官方接口：
 * 名字和行为以 B1 核过的为准（0.4.3 里回记录的是 botOf、回会话的是 chatOf，和 #3028 正文对不上），核完只改这一个文件。
 *
 * 两条规矩：
 *   1. 每次用都现取，不在启动时取一次存起来。DS Bot 可能比万神殿晚加载，也可能中途被卸掉——存下来就是按旧状态认人。
 *   2. 不进 inject。写进去，没装 DS Bot 的宿主会一直等，插件永远起不来（和宿主默认模型同一个读法）。
 *
 * 出声：名单在但形状不对、问它时它抛了、它拿 Bot 编号本身冒充当前会话——这三种都在日志里说，但同一种问题连续只说一遍，
 * 好了再说一声。不每次都说：内核每认一次人都要问它，刷屏的日志和没有日志一样没法查。
 */
import type { LoggerPort } from '../../core/src/index.ts'
import type { DshContext } from './dsh.ts'

/** DS Bot 在宿主上登记名单用的服务名（#3028 请它 provide 的名字；万神殿可选读）。 */
export const ROSTER_SERVICE = 'dsBotRoster'

/** 万神殿要名单回答的两个问题。查不到一律回 undefined。 */
export interface DshBotRoster {
  /** 这个会话是哪位 Bot 的。 */
  sessionBot(sessionId: string): string | undefined
  /**
   * 这位 Bot 此刻住在哪个会话。查不到回 undefined——**不能回 Bot 编号本身**：DS Bot 0.4.3 的 chatOf 查不到就这么兜底
   * （store.js:1042），那是这位 Bot 的第一段，往那儿送话不报错、聊天窗里看不到（Theseus 实测；Hermes 定：正式路上查不到就是查不到）。
   */
  botSession(botId: string): string | undefined
}

/** 内核和适配层手里的名单：每次问都现取，问不了、答得不是样子都回 undefined，不出声的地方只有“名单不在”。 */
export interface RosterReader {
  /** 这个会话是哪位 Bot 的。名单不在、问不了、答得不是样子：undefined。 */
  sessionBot(sessionId: string): string | undefined
  /** 这位 Bot 此刻住在哪个会话。同上；答「就住在它自己的编号里」也算查不到。 */
  botSession(botId: string): string | undefined
  /** 名单此刻在不在、是不是万神殿要的形状（给调用方分辨「名单不在」和「名单在、查不到这一位」）。 */
  present(): boolean
}

const isRoster = (value: unknown): value is DshBotRoster =>
  typeof value === 'object' && value !== null
  && typeof (value as Partial<DshBotRoster>).sessionBot === 'function'
  && typeof (value as Partial<DshBotRoster>).botSession === 'function'

/** 一个回答算“有”：是非空字符串。undefined、空串、数字、对象都算没有——不让别的东西混进内核的索引查询里。 */
const answerOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined)

const detail = (error: unknown): string => (error instanceof Error ? (error.stack ?? error.message) : String(error))

export function readRoster(ctx: DshContext, log: LoggerPort): RosterReader {
  /** 每种问题此刻在不在（没记 = 不在）。只在“变了”的那一下说话。 */
  const failing = new Set<'shape' | 'throws' | 'self'>()
  const flag = (kind: 'shape' | 'throws' | 'self', now: boolean, problem: () => string, recovered: string): void => {
    if (now === failing.has(kind)) return
    if (now) {
      failing.add(kind)
      log.warn(problem())
    } else {
      failing.delete(kind)
      log.info(recovered)
    }
  }

  /** 名单此刻的样子——每次都现取，不存。不在就回 undefined（这是常态，不出声）；在但不是万神殿要的形状，出声。 */
  const now = (): DshBotRoster | undefined => {
    let value: unknown
    try {
      value = ctx.get(ROSTER_SERVICE)
    } catch (error) {
      flag('throws', true, () => `pantheon: could not read "${ROSTER_SERVICE}": ${detail(error)}`, `pantheon: "${ROSTER_SERVICE}" can be read again`)
      return undefined
    }
    if (value === undefined) {
      // 名单没了（DS Bot 卸掉了）：之前说过的毛病不用再说“好了”，下回再出现再从头说。
      failing.delete('shape')
      failing.delete('throws')
      failing.delete('self')
      return undefined
    }
    if (!isRoster(value)) {
      flag('shape', true, () => `pantheon: "${ROSTER_SERVICE}" is provided but not in the shape pantheon reads (it needs sessionBot(sessionId) and botSession(botId) as functions); members attached to bots stay unreachable until DS Bot provides them`, `pantheon: "${ROSTER_SERVICE}" is provided in the shape pantheon reads`)
      return undefined
    }
    flag('shape', false, () => '', `pantheon: "${ROSTER_SERVICE}" is provided in the shape pantheon reads`)
    return value
  }

  const ask = (which: 'sessionBot' | 'botSession', id: string): string | undefined => {
    const roster = now()
    if (roster === undefined) return undefined
    let raw: unknown
    try {
      raw = roster[which](id)
    } catch (error) {
      flag('throws', true, () => `pantheon: "${ROSTER_SERVICE}.${which}" threw for ${which === 'sessionBot' ? 'session' : 'bot'} ${id}: ${detail(error)}`, `pantheon: "${ROSTER_SERVICE}" answers again`)
      return undefined
    }
    flag('throws', false, () => '', `pantheon: "${ROSTER_SERVICE}" answers again`)
    const answer = answerOf(raw)
    if (answer === undefined) return undefined
    if (which === 'botSession' && answer === id) {
      // 拿 Bot 编号本身冒充当前会话：分不清是“还在第一段”还是“查不到的兜底”，一律当查不到（Hermes 定）。
      flag('self', true, () => `pantheon: "${ROSTER_SERVICE}.botSession" says bot ${id} lives in a session named like the bot itself (that is how DS Bot 0.4.3's chatOf answers when it cannot tell); treated as not found`, `pantheon: "${ROSTER_SERVICE}.botSession" tells where a bot lives again`)
      return undefined
    }
    flag('self', false, () => '', `pantheon: "${ROSTER_SERVICE}.botSession" tells where a bot lives again`)
    return answer
  }

  return {
    sessionBot: (sessionId) => ask('sessionBot', sessionId),
    botSession: (botId) => ask('botSession', botId),
    present: () => now() !== undefined,
  }
}
