/**
 * PantheonClient 的真实现：把 HTTP 和推送流包起来（contracts.md 第 5 节）。
 *
 * 界面只认 `createPantheonClient()` 返回的对象，看不到下面是 HTTP 还是别的。
 * 这里不 import 任何 DSH 的东西，也不碰 DOM——只用 fetch。
 *
 * 为什么推送流用 fetch 自己读、不用浏览器自带的 EventSource：
 *   1. DSH 自己的界面在桌面版里就是走 fetch 的，这是走得通的那条路；
 *   2. 后台每隔几秒会把流换成新的一条（给桌面版的更新让路），要自己管重连、
 *      带着“上次记到第几条”接回来，中间一条不丢。
 */
import type {
  Command,
  CommandEnvelope,
  CommandReceipt,
  Conversation,
  ConversationTarget,
  DeliveryView,
  DepartPreview,
  ErrorCode,
  FileHandle,
  FileRef,
  LogEntry,
  MotherView,
  NegotiationView,
  NodeDetail,
  PantheonClient,
  Push,
  SheetId,
  SheetSummary,
  SheetView,
} from './schema.ts'
import { parseSseChunks, type HelloFrame } from './wire.ts'
import { API_ACCEPT_HEADER, API_VERSION_HEADER, COMMAND_PATH, encodeArgs, EVENTS_PATH, READ_PATHS, SSE_EVENT_HELLO, SSE_EVENT_PUSH, UPLOAD_PATH } from './wire.ts'
import { API_VERSION } from './schema.ts'

/** 后台没做成时抛出来的东西。`message` 和 `whatYouCanDo` 都是后台给的人话，界面照着显示。 */
export class PantheonClientError extends Error {
  readonly code: ErrorCode
  readonly whatYouCanDo?: string
  constructor(code: ErrorCode, message: string, whatYouCanDo?: string) {
    super(message)
    this.name = 'PantheonClientError'
    this.code = code
    this.whatYouCanDo = whatYouCanDo
  }
}

export interface PantheonClientOptions {
  /** 地址的前头。默认空串：和界面同一个来源（桌面版和网页版都是这样）。 */
  baseUrl?: string
  /** 发请求用的函数。默认用全局的 fetch；测试时可以换一个。 */
  fetch?: typeof fetch
  /** 掉线后过多久再试（毫秒）。之后一次比一次长，最长不超过 maxRetryMs。 */
  retryMs?: number
  maxRetryMs?: number
  /** 想看它在干什么（调试用）。 */
  onDebug?: (message: string) => void
}

const UNKNOWN: ErrorCode = 'unknown'
/** 后台主动换了一条新流之后，过多久接回去（毫秒）。中间少的推送它会补。 */
const SSE_RETRY = 100

let commandSeq = 0
const newCommandId = (): string => {
  const c = globalThis.crypto
  if (c !== undefined && typeof c.randomUUID === 'function') return c.randomUUID()
  commandSeq += 1
  return `cmd-${Date.now().toString(36)}-${commandSeq.toString(36)}`
}

type ReadName = keyof typeof READ_PATHS

export function createPantheonClient(options: PantheonClientOptions = {}): PantheonClient {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const retryMs = options.retryMs ?? 250
  const maxRetryMs = options.maxRetryMs ?? 5000
  const debug = options.onDebug ?? (() => {})

  /**
   * 版本对不上时的话（契约 §12.6）：不一致就停下，不将错就错。
   * 过渡期：响应没带版本头（旧后台）先按 v1 放行，不宣称“已验证”；
   * 等旧后台退役，缺失也要拦（契约 §12.6 定案）。
   */
  const versionError = (): PantheonClientError =>
    new PantheonClientError(UNKNOWN, '界面的版本和后台对不上', '把界面更新到最新版再试')
  const checkVersion = (response: Response): void => {
    const version = response.headers.get(API_VERSION_HEADER)
    if (version !== null && version !== String(API_VERSION)) throw versionError()
  }

  /** 一次 HTTP 请求：成了把 JSON 还回去；没成抛 PantheonClientError（人话由后台给）。 */
  async function call<T>(path: string, init: RequestInit, whatYouCanDo: string): Promise<T> {
    let response: Response
    try {
      response = await doFetch(`${base}${path}`, { ...init, headers: { ...init.headers, [API_ACCEPT_HEADER]: String(API_VERSION) } })
    } catch (error) {
      debug(`request failed: ${String(error)}`)
      throw new PantheonClientError(UNKNOWN, '后台没应答', whatYouCanDo)
    }
    checkVersion(response)
    if (!response.ok) {
      let message = '遇到一个问题'
      let youCan: string | undefined
      let code: ErrorCode = UNKNOWN
      try {
        const body = (await response.json()) as { error?: { code?: ErrorCode; message?: string; whatYouCanDo?: string } }
        if (body.error?.message !== undefined) message = body.error.message
        if (body.error?.whatYouCanDo !== undefined) youCan = body.error.whatYouCanDo
        if (body.error?.code !== undefined) code = body.error.code
      } catch {
        // 后台没按约定回话：只记下来，给界面的话不变。
        debug(`unreadable error body (status ${response.status})`)
      }
      throw new PantheonClientError(code, message, youCan ?? whatYouCanDo)
    }
    return (await response.json()) as T
  }

  const read = <T>(op: ReadName, args: Parameters<typeof encodeArgs>[0] = {}): Promise<T> =>
    call<T>(`${READ_PATHS[op]}?${encodeArgs(args).toString()}`, { method: 'GET' }, '过一会儿再看')

  // ---------- 推送流 ----------
  const handlers = new Set<(push: Push) => void>()
  let running = false
  let abort: AbortController | undefined
  /** 上次记到第几条。重连时带上它，后台把中间少的补回来。 */
  let lastEventId = 0
  const deliver = (push: Push): void => {
    for (const handler of [...handlers]) {
      try {
        handler(push)
      } catch (error) {
        debug(`a push handler threw: ${String(error)}`)
      }
    }
  }
  const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
      const onAbort = (): void => { clearTimeout(timer); resolve() }
      if (signal.aborted) { clearTimeout(timer); resolve() } else signal.addEventListener('abort', onAbort, { once: true })
    })

  async function runEvents(): Promise<void> {
    let backoff = retryMs
    while (running) {
      const controller = new AbortController()
      abort = controller
      try {
        const headers: Record<string, string> = { accept: 'text/event-stream', [API_ACCEPT_HEADER]: String(API_VERSION) }
        if (lastEventId > 0) headers['last-event-id'] = String(lastEventId)
        const response = await doFetch(`${base}${EVENTS_PATH}`, { method: 'GET', headers, signal: controller.signal })
        if (!response.ok) throw new Error(`events responded ${response.status}`)
        checkVersion(response)
        if (response.body === null) throw new Error('events response has no body')
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        const parser = parseSseChunks()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          for (const frame of parser.feed(decoder.decode(value, { stream: true }))) {
            if (frame.event === SSE_EVENT_HELLO) {
              const hello = JSON.parse(frame.data) as HelloFrame
              if (hello.reset || hello.lastEventId < lastEventId) {
                // 后台重新启动过，中间的补不回来了：说一声，让界面知道画面可能不是最新的。
                lastEventId = hello.lastEventId
                deliver({ kind: 'error', error: { code: UNKNOWN, message: '后台刚刚重新启动过，画面可能不是最新的', whatYouCanDo: '刷新一下' } })
              }
              backoff = retryMs
              continue
            }
            if (frame.event !== SSE_EVENT_PUSH || frame.id === undefined) continue
            const id = Number(frame.id)
            if (!Number.isSafeInteger(id) || id <= lastEventId) continue
            lastEventId = id
            try {
              const push = JSON.parse(frame.data) as Push & { apiVersion?: number }
              // 每条推送自己带版本（契约 §12.6）：和这条流说好了的对不上，就停下报错，不将错就错。
              if (push.apiVersion !== undefined && push.apiVersion !== API_VERSION) {
                deliver({ kind: 'error', error: { code: UNKNOWN, message: '界面的版本和后台对不上', whatYouCanDo: '把界面更新到最新版再试' } })
                continue
              }
              deliver(push)
            } catch (error) {
              debug(`a push frame was not valid JSON: ${String(error)}`)
            }
          }
        }
        // 后台主动把流换了新的（给桌面版的更新让路）：马上接回去，中间的它会补。
        backoff = retryMs
        await sleep(SSE_RETRY, controller.signal)
      } catch (error) {
        if (!running) return
        debug(`events stream broke: ${String(error)}`)
        await sleep(backoff, controller.signal)
        backoff = Math.min(Math.max(backoff * 2, retryMs), maxRetryMs)
      }
    }
  }

  return {
    async listSheets() { return read<SheetSummary[]>('listSheets') },
    async getSheet(id) { return read<SheetView>('getSheet', { id }) },
    async listDeliveries(sheetId, runId) { return read<DeliveryView[]>('listDeliveries', { sheetId, runId }) },
    async getConversation(sheetId, target: ConversationTarget, beforeMessageId) {
      return read<Conversation>('getConversation', { sheetId, target, beforeMessageId })
    },
    async uploadFile(sheetId, file: FileHandle): Promise<FileRef> {
      const form = new FormData()
      const mime = file.mime ?? 'application/octet-stream'
      form.set('file', new Blob([file.bytes ?? new ArrayBuffer(0)], { type: mime }), file.name)
      return call<FileRef>(`${UPLOAD_PATH}?${encodeArgs({ sheetId }).toString()}`, { method: 'POST', body: form }, '点一下再试')
    },
    async getNode(sheetId, nodeId) { return read<NodeDetail>('getNode', { sheetId, nodeId }) },
    async getNegotiation(id) { return read<NegotiationView>('getNegotiation', { id }) },
    async getLog(sheetId, fromSeq) { return read<LogEntry[]>('getLog', { sheetId, fromSeq }) },
    async getAnnotations(sheetId) { return read('getAnnotations', { sheetId }) },
    async getMother() { return read<MotherView>('getMother') },
    async previewDepart(sheetId, nodeId) { return read<DepartPreview>('previewDepart', { sheetId, nodeId }) },
    async previewChange(sheetId, changeId) { return read('previewChange', { sheetId, changeId }) },
    async getPhraseBook(context) { return read<string[]>('getPhraseBook', { context }) },
    async listVersions(sheetId) { return read('listVersions', { sheetId }) },

    async command(sheetId: SheetId, cmd: Command): Promise<CommandReceipt> {
      const envelope = { commandId: newCommandId(), sheetId, type: cmd.type, payload: cmd.payload } as CommandEnvelope
      const receipt = await call<CommandReceipt>(COMMAND_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(envelope),
      }, '过一会儿再试')
      // 后台没按约定回话：不装成功。
      if (typeof receipt !== 'object' || receipt === null || typeof (receipt as { ok?: unknown }).ok !== 'boolean') {
        throw new PantheonClientError(UNKNOWN, '后台回了一句听不懂的话', '过一会儿再试')
      }
      return receipt
    },

    subscribe(handler) {
      handlers.add(handler)
      if (!running) {
        running = true
        void runEvents().catch((error: unknown) => debug(`events loop ended unexpectedly: ${String(error)}`))
      }
      return () => {
        handlers.delete(handler)
        if (handlers.size === 0) {
          running = false
          abort?.abort()
          abort = undefined
        }
      }
    },
  }
}
