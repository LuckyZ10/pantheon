/**
 * 宿主那一侧的通道：把“读 / 命令 / 推送流”接到 `/api/pantheon/*`（contracts.md 第 5 节）。
 *
 * 这里只有纯逻辑：进来的、出去的都是标准的 Request / Response，不碰 DSH。
 * DSH 适配层只要把 `createPantheonRoutes()` 给出的每一条挂到它自己的路由表上就行。
 *
 * 一条硬规矩：报“成功”之前先确认。命令的回执出门前再校验一遍，校验不过的
 * 宁可回“遇到一个问题”，也不让一句坏话漏到界面上。
 */
import {
  API_VERSION,
  CommandEnvelopeSchema,
  CommandReceiptSchema,
  type CommandEnvelope,
  type CommandReceipt,
  type ErrorCode,
  type Push,
  type ReadOp,
} from './schema.ts'
import {
  API_ACCEPT_HEADER,
  API_SUPPORTED_HEADER,
  API_VERSION_HEADER,
  COMMAND_PATH,
  decodeArgs,
  EVENTS_PATH,
  READ_PATHS,
  SSE_EVENT_HELLO,
  SSE_EVENT_PUSH,
  SSE_RETRY_MS,
  UPLOAD_PATH,
  sseFrame,
  type HelloFrame,
} from './wire.ts'

/** 后台要会做的事。内核自己就实现它（内核 = 真后台）。 */
export interface PantheonBackend {
  /** 一种读。参数都是地址后面的字符串，对象类的参数是 JSON。 */
  read(op: ReadOp, args: Record<string, string>): Promise<unknown>
  /** 一条命令。成了回执 ok，没做成回执里带人话。 */
  command(envelope: CommandEnvelope): Promise<CommandReceipt>
  /** 后台有话要告诉界面。返回取消订阅的函数。 */
  subscribe(listener: (push: Push) => void): () => void
  /** 交文件（可选）。没做就别给，通道会如实回“这一步还没做好”。 */
  uploadFile?(sheetId: string, file: { name: string; mime: string; bytes: Uint8Array }): Promise<unknown>
}

/** 后台没做成一件事时抛它。三样都是给用户看的人话。 */
export class BackendError extends Error {
  readonly code: ErrorCode
  readonly whatYouCanDo?: string
  constructor(code: ErrorCode, message: string, whatYouCanDo?: string) {
    super(message)
    this.name = 'BackendError'
    this.code = code
    this.whatYouCanDo = whatYouCanDo
  }
}

/** 一条精确路由。形状和 DSH 的 ConnectionFetchRoute 一样，适配层原样拿去挂。 */
export interface PantheonRoute {
  readonly path: string
  readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
  readonly requestBody: 'buffered' | 'streaming'
  readonly fetch: (request: Request) => Promise<Response>
}

export interface PantheonHostOptions {
  /** 一条推送流最多活多久（毫秒）。到点后台主动换成新的，界面马上接回来、把少的补上。
   *  桌面版装更新时会给在办的请求留 10 秒，一条永远不断的流会挡住它，所以留出余量。 */
  rotateMs?: number
  /** 补发用的存档最多留多少条推送。 */
  maxBuffered?: number
  /** 一个不读的界面最多攒多少条，超过就断开让它重连。 */
  maxQueued?: number
  /** 想看它在干什么（调试用）。 */
  onDebug?: (message: string) => void
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', [API_VERSION_HEADER]: String(API_VERSION) } as const

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })

/**
 * 版本闸门（契约 §12.6）：客户端声明了会哪个版本，后台不会就回 406，
 * 不执行命令；没声明的旧客户端按 v1 处理（至少保留一个发布版本）。
 */
function versionGate(request: Request): Response | undefined {
  const accept = request.headers.get(API_ACCEPT_HEADER)
  if (accept === null) return undefined
  const wanted = accept.split(',').map((v) => v.trim()).filter((v) => v !== '')
  if (wanted.includes(String(API_VERSION))) return undefined
  return new Response(
    JSON.stringify({ apiVersion: API_VERSION, ok: false, error: { code: 'unknown', message: '界面的版本和后台对不上', whatYouCanDo: '把界面更新到最新版再试' } }),
    { status: 406, headers: { ...JSON_HEADERS, [API_SUPPORTED_HEADER]: String(API_VERSION) } },
  )
}

export const failure = (code: ErrorCode, message: string, whatYouCanDo?: string, status = 400): Response =>
  json({ apiVersion: API_VERSION, ok: false, error: { code, message, ...(whatYouCanDo === undefined ? {} : { whatYouCanDo }) } }, status)

/** 把一个抛出来的东西变成给界面的回话。认得的（BackendError）照它说的；认不得的只说人话，真话留给过程记录。 */
export function errorResponse(error: unknown, onDebug: (message: string) => void): Response {
  if (error instanceof BackendError) return failure(error.code, error.message, error.whatYouCanDo)
  onDebug(`internal error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  return failure('unknown', '遇到一个问题，它们正在整理', '过一会儿再看；还在的话，看看过程记录', 500)
}

type FeedClient = {
  controller: ReadableStreamDefaultController<Uint8Array>
  request: Request
  /** 只订了哪几张图纸；undefined = 全要。 */
  sheets: Set<string> | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  abort: () => void
  closed: boolean
}

/** 推送流：每条推送先记进存档，再发给在线的界面；断线重连的按编号补发。 */
export function createPantheonFeed(backend: PantheonBackend, options: PantheonHostOptions = {}) {
  const rotateMs = options.rotateMs ?? 6000
  const maxBuffered = options.maxBuffered ?? 2000
  const maxQueued = options.maxQueued ?? 512
  const encoder = new TextEncoder()
  const archive: { id: number; push: Push }[] = []
  let seq = 0
  const clients = new Set<FeedClient>()

  const close = (client: FeedClient): void => {
    if (client.closed) return
    client.closed = true
    clients.delete(client)
    clearTimeout(client.timer)
    client.request.signal.removeEventListener('abort', client.abort)
    try { client.controller.close() } catch { /* 已经关了 */ }
  }
  const send = (client: FeedClient, id: number, push: Push): void => {
    if (client.closed) return
    const sheetId = 'sheetId' in push ? push.sheetId : undefined
    if (client.sheets !== undefined && sheetId !== undefined && !client.sheets.has(sheetId)) return
    if ((client.controller.desiredSize ?? 0) < -maxQueued) { close(client); return }
    // 每条推送都带上接口版本（契约 §12.6）：扁平结构不变，只加一个字段。
    try { client.controller.enqueue(encoder.encode(sseFrame(SSE_EVENT_PUSH, { ...push, apiVersion: API_VERSION }, id))) } catch { close(client) }
  }

  const unsubscribe = backend.subscribe((push) => {
    seq += 1
    archive.push({ id: seq, push })
    if (archive.length > maxBuffered) archive.splice(0, archive.length - maxBuffered)
    for (const client of [...clients]) send(client, seq, push)
  })

  const open = (request: Request): Response => {
    const url = new URL(request.url)
    const filter = url.searchParams.get('sheets')
    const sheets = filter === null ? undefined : new Set(filter.split(',').filter((s) => s !== ''))
    const header = request.headers.get('last-event-id')
    const lastEventId = header !== null && /^\d+$/.test(header) ? Number(header) : 0
    // 界面记到的比存档最早的一条还早：中间的已经被挤掉，补不齐了，要告诉它。
    const oldest = archive.length > 0 ? archive[0].id : seq + 1
    const reset = lastEventId > seq || lastEventId < oldest - 1
    let client: FeedClient | undefined
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const own: FeedClient = { controller, request, sheets, timer: undefined, abort: () => close(own), closed: false }
        client = own
        clients.add(own)
        const hello: HelloFrame = { apiVersion: API_VERSION, lastEventId: seq, reset }
        controller.enqueue(encoder.encode(`retry: ${SSE_RETRY_MS}\n${sseFrame(SSE_EVENT_HELLO, hello)}`))
        if (!reset) for (const item of archive) if (item.id > lastEventId) send(own, item.id, item.push)
        own.timer = setTimeout(() => close(own), rotateMs)
        own.timer.unref?.()
        if (request.signal.aborted) close(own)
        else request.signal.addEventListener('abort', own.abort, { once: true })
      },
      cancel() { if (client !== undefined) close(client) },
    })
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        'x-accel-buffering': 'no',
        [API_VERSION_HEADER]: String(API_VERSION),
      },
    })
  }

  return {
    open,
    dispose(): void { unsubscribe(); for (const client of [...clients]) close(client) },
    /** 现在连着几条流（测试用）。 */
    get clientCount(): number { return clients.size },
  }
}

/** 给出全部路由：一条命令、一条推送流、（可选的）交文件、每一种读一条。 */
export function createPantheonRoutes(backend: PantheonBackend, options: PantheonHostOptions = {}): PantheonRoute[] {
  const onDebug = options.onDebug ?? (() => {})
  const feed = createPantheonFeed(backend, options)
  /** 每条路由进门先过版本闸门（契约 §12.6）。 */
  const gated = (fetch: (request: Request) => Promise<Response>): ((request: Request) => Promise<Response>) =>
    async (request) => versionGate(request) ?? fetch(request)

  const command: PantheonRoute = {
    path: COMMAND_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: gated(async (request) => {
      let body: unknown
      try { body = await request.json() } catch { return failure('unknown', '这条命令后台没看懂', '刷新一下再试') }
      const parsed = CommandEnvelopeSchema.safeParse(body)
      if (!parsed.success) {
        onDebug(`command rejected: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
        return failure('unknown', '这条命令后台没看懂', '刷新一下再试')
      }
      try {
        const receipt = await backend.command(parsed.data)
        // 出门前再校验一遍：回执不合约定的，不当成功发出去。
        const checked = CommandReceiptSchema.safeParse(receipt)
        if (!checked.success) {
          onDebug(`command receipt did not match the contract: ${checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
          return failure('unknown', '遇到一个问题，它们正在整理', '过一会儿再看；还在的话，看看过程记录', 500)
        }
        return json(checked.data)
      } catch (error) {
        return errorResponse(error, onDebug)
      }
    }),
  }

  const events: PantheonRoute = { path: EVENTS_PATH, methods: ['GET'], requestBody: 'buffered', fetch: gated(async (request) => feed.open(request)) }

  const upload: PantheonRoute | undefined = backend.uploadFile === undefined ? undefined : {
    path: UPLOAD_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: gated(async (request) => {
      const sheetId = new URL(request.url).searchParams.get('sheetId') ?? ''
      try {
        const form = await request.formData()
        const file = form.get('file')
        if (!(file instanceof Blob)) return failure('unknown', '没有收到文件', '再交一次')
        const bytes = new Uint8Array(await file.arrayBuffer())
        return json(await backend.uploadFile!(sheetId, { name: file.name, mime: file.type, bytes }))
      } catch (error) {
        return errorResponse(error, onDebug)
      }
    }),
  }

  // 交文件没做：也留一条路由，如实回“还没做好”，不让界面吃一个 404。
  const uploadStub: PantheonRoute = {
    path: UPLOAD_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: gated(async () => failure('unknown', '交文件这一步还没做好', '先把文件放进队伍的文件夹，再跟队员说一声', 501)),
  }

  const reads: PantheonRoute[] = (Object.keys(READ_PATHS) as ReadOp[]).map((op) => ({
    path: READ_PATHS[op],
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: gated(async (request) => {
      try {
        return json(await backend.read(op, decodeArgs(new URL(request.url))))
      } catch (error) {
        return errorResponse(error, onDebug)
      }
    }),
  }))

  return [command, events, ...(upload === undefined ? [uploadStub] : [upload]), ...reads]
}

/** 不走 DSH 路由表、直接分发（测试用，或者别的宿主）。 */
export function createPantheonRequestHandler(backend: PantheonBackend, options: PantheonHostOptions = {}): (request: Request) => Promise<Response> {
  const routes = createPantheonRoutes(backend, options)
  return async (request) => {
    const path = new URL(request.url).pathname
    const route = routes.find((r) => r.path === path && r.methods.includes(request.method as 'GET'))
    if (route === undefined) return failure('unknown', '这里没有东西', undefined, 404)
    return route.fetch(request)
  }
}
