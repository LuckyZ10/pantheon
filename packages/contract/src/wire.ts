/**
 * 通道的约定：地址、参数怎么摆、推送流怎么分帧。宿主和界面共用这一份，
 * 所以两边永远不会对不上（contracts.md 第 5 节）。
 *
 * DSH 的 `/api` 通道只认“精确地址 + GET/HEAD/POST”，查询参数留在地址后面。
 * 所以每一种读各占一个地址；写只有一条 `command`。
 */

import type { ConversationTarget, ReadOp } from './schema.ts'

export const API_PREFIX = '/api/pantheon' as const

// ---------- 接口版本（契约 §12.6） ----------
/** 每个 Pantheon 响应都带这个头，值是接口主版本（现在是 `1`）。 */
export const API_VERSION_HEADER = 'x-pantheon-api-version' as const
/** 新客户端声明自己会的版本；后台不会时回 406，不执行命令。 */
export const API_ACCEPT_HEADER = 'x-pantheon-accept-api-version' as const
/** 406 时后台告诉客户端它会哪些版本（逗号分隔，如 `1`）。 */
export const API_SUPPORTED_HEADER = 'x-pantheon-supported-api-versions' as const

/** 写：一条命令一个地址。请求体是 CommandEnvelope 的 JSON，回应是 CommandReceipt 的 JSON。 */
export const COMMAND_PATH = `${API_PREFIX}/command` as const

/** 推送：一条事件流（text/event-stream）。可用 `sheets=a,b` 只订某几张图纸。 */
export const EVENTS_PATH = `${API_PREFIX}/events` as const

/** 交文件： multipart 表单，字段名 `file`；`sheetId` 放在地址后面。 */
export const UPLOAD_PATH = `${API_PREFIX}/upload` as const

/** 每一种读的地址。 */
export const READ_PATHS: Record<ReadOp, string> = {
  listSheets: `${API_PREFIX}/sheets`,
  getSheet: `${API_PREFIX}/sheet`,
  listDeliveries: `${API_PREFIX}/deliveries`,
  getConversation: `${API_PREFIX}/conversation`,
  getNode: `${API_PREFIX}/node`,
  getNegotiation: `${API_PREFIX}/negotiation`,
  getLog: `${API_PREFIX}/log`,
  getAnnotations: `${API_PREFIX}/annotations`,
  getMother: `${API_PREFIX}/mother`,
  previewDepart: `${API_PREFIX}/depart-preview`,
  previewChange: `${API_PREFIX}/change-preview`,
  getPhraseBook: `${API_PREFIX}/phrase-book`,
  listVersions: `${API_PREFIX}/versions`,
}

/** 一次读的参数。对象和数组用 JSON 写成一个字符串。 */
export type ReadArgs = Record<string, string | number | boolean | undefined | readonly string[] | ConversationTarget>

/** 把参数摆到地址后面。`undefined` 和空串不带。 */
export function encodeArgs(args: ReadArgs): URLSearchParams {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === '') continue
    if (typeof value === 'string') search.set(key, value)
    else if (typeof value === 'number' || typeof value === 'boolean') search.set(key, String(value))
    else search.set(key, JSON.stringify(value))
  }
  return search
}

/** 宿主那边把参数读回来：字符串原样，数字试着还原，别的保持字符串（由调用方自己 JSON.parse）。 */
export function decodeArgs(url: URL): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of url.searchParams.entries()) out[key] = value
  return out
}

// ---------- 推送流的分帧 ----------
/** 第一帧：告诉界面流通了，以及后台现在记到第几条。 */
export const SSE_EVENT_HELLO = 'hello' as const
/** 之后每一帧：一条推送。 */
export const SSE_EVENT_PUSH = 'push' as const

export interface HelloFrame {
  apiVersion: 1
  /** 后台这一次启动以来，最新一条推送的编号。 */
  lastEventId: number
  /** 界面上次记到的编号比后台的还大：后台重新启动过，中间的推送补不回来了。 */
  reset: boolean
}

export interface PushBufferItem {
  id: number
  push: unknown
}

/** 写一帧。 */
export function sseFrame(event: string, data: unknown, id?: number): string {
  const payload = JSON.stringify(data)
  const lines = payload.split('\n').map((line) => `data: ${line}`)
  return `${id !== undefined ? `id: ${id}\n` : ''}event: ${event}\n${lines.join('\n')}\n\n`
}

/** 重连提示（毫秒）。后台每隔几秒会把流换一条新的，界面要很快接回来。 */
export const SSE_RETRY_MS = 250

/**
 * 把一段文字按事件流拆成一帧帧。只在测试和界面那边用；分得清楚 `\n`、`\r\n`，
 * 一帧里可以有好几行 `data:`。返回“还剩着的半截”，等下一段来了再接着分。
 */
export function parseSseChunks(): { feed(text: string): { event?: string; data: string; id?: string; retry?: number }[]; rest(): string } {
  let buffer = ''
  return {
    feed(text: string) {
      buffer += text
      const frames: { event?: string; data: string; id?: string; retry?: number }[] = []
      for (;;) {
        // 帧和帧之间隔一个空行（\n\n、\r\n\r\n 或混着来都算）。
        const match = /\r?\n\r?\n/.exec(buffer)
        if (match === null) break
        const raw = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        const frame: { event?: string; data: string; id?: string; retry?: number } = { data: '' }
        const dataLines: string[] = []
        let hasData = false
        for (const line of raw.split(/\r?\n/)) {
          if (line === '' || line.startsWith(':')) continue
          const colon = line.indexOf(':')
          const field = colon === -1 ? line : line.slice(0, colon)
          let value = colon === -1 ? '' : line.slice(colon + 1)
          if (value.startsWith(' ')) value = value.slice(1)
          if (field === 'event') frame.event = value
          else if (field === 'data') { dataLines.push(value); hasData = true }
          else if (field === 'id') frame.id = value
          else if (field === 'retry') { const n = Number(value); if (Number.isFinite(n)) frame.retry = n }
        }
        if (hasData) { frame.data = dataLines.join('\n'); frames.push(frame) }
      }
      return frames
    },
    rest() {
      return buffer
    },
  }
}
