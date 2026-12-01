/**
 * 通道在真 HTTP 上的样子：宿主侧的处理器挂到一条 node:http 上（和 DSH 的 /api 桥同一个接法：
 * 请求整段读进来，回应一块一块写出去），界面侧用真的 PantheonClient 连上去。
 *
 * 这里验的是：命令一去一回、读一去一回、推送流是一块一块到的（不是攒到最后）、
 * 后台换流之后少的推送能补回来且只补一次。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import type { AddressInfo } from 'node:net'
import { createPantheonClient, PantheonClientError } from '../src/client.ts'
import { createPantheonRequestHandler, type PantheonBackend } from '../src/host.ts'
import { CommandEnvelopeSchema, type CommandReceipt, type Push, type SheetSummary } from '../src/schema.ts'

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 一条最小的人话回执。 */
const ok = (changeId: string, note: string): CommandReceipt => ({ ok: true, changeId, note })

function makeBackend(): PantheonBackend & { emit(push: Push): void; commands: unknown[] } {
  const listeners = new Set<(push: Push) => void>()
  return {
    commands: [],
    emit(push) { for (const l of [...listeners]) l(push) },
    async read(op) {
      if (op === 'listSheets') return [{ id: 'pantheon', name: '万神殿', purpose: '造平台、造团队', status: 'idle', statusLabel: '一切正常', counts: { working: 0, negotiating: 0, needsYou: 0, freshLessons: 0, pendingPits: 0 }, members: [], domains: 0, inherited: 3, openedAt: '2026-11-30T00:00:00.000Z', isMother: false, captain: { unreadReports: 0, openDelegations: 0, silenceSeconds: 0, level: 'ok' } }] satisfies SheetSummary[]
      throw new Error(`read ${op} is not part of this test`)
    },
    async command(envelope) {
      this.commands.push(envelope)
      if (envelope.type !== 'sheet.open') return { ok: false, error: { code: 'unknown', message: '这一步还没做好', whatYouCanDo: '过一会儿再试' } }
      return ok(`pantheon:1`, '打开了「万神殿」')
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  }
}

async function startServer(backend: PantheonBackend, rotateMs: number): Promise<{ url: string; close(): void }> {
  const handler = createPantheonRequestHandler(backend, { rotateMs })
  const server = http.createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const headers = Object.fromEntries(Object.entries(req.headers).filter((pair): pair is [string, string] => typeof pair[1] === 'string'))
      // 和 DSH 的桥一样：界面一走，这边手里的请求就作废（挂在回应的 close 上，不挂在请求的 close 上）。
      const abort = new AbortController()
      res.on('close', () => { if (!res.writableEnded) abort.abort() })
      const request = new Request(new URL(req.url ?? '/', 'http://dsh.test'), {
        method: req.method,
        headers,
        signal: abort.signal,
        ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
      })
      const response = await handler(request)
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.flushHeaders()
      if (response.body !== null) for await (const chunk of response.body) res.write(chunk)
      res.end()
    } catch (error) {
      res.writeHead(500); res.end(String(error))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); server.close() } }
}

test('命令的信封：合约的收下，不合约的拦住', () => {
  const good = CommandEnvelopeSchema.safeParse({ commandId: 'c1', sheetId: 'pantheon', type: 'edge.disconnect', payload: { edgeId: 'e1' } })
  assert.equal(good.success, true)
  const bad = CommandEnvelopeSchema.safeParse({ commandId: 'c1', sheetId: 'pantheon', type: 'edge.disconnect', payload: {} })
  assert.equal(bad.success, false)
  const unknown = CommandEnvelopeSchema.safeParse({ commandId: 'c1', sheetId: 'pantheon', type: 'teleport', payload: {} })
  assert.equal(unknown.success, false)
})

test('HTTP：命令一去一回，没做成的带回人话；读也是一去一回', async () => {
  const backend = makeBackend()
  const server = await startServer(backend, 60_000)
  try {
    const client = createPantheonClient({ baseUrl: server.url })
    const receipt = await client.command('pantheon', { type: 'sheet.open', payload: { id: 'pantheon' } })
    assert.deepEqual(receipt, { ok: true, changeId: 'pantheon:1', note: '打开了「万神殿」' })
    assert.equal((backend.commands[0] as { commandId: string }).commandId.length > 0, true)

    const failed = await client.command('pantheon', { type: 'run.start', payload: { id: 'pantheon' } })
    assert.deepEqual(failed, { ok: false, error: { code: 'unknown', message: '这一步还没做好', whatYouCanDo: '过一会儿再试' } })

    const sheets = await client.listSheets()
    assert.equal(sheets[0]?.name, '万神殿')

    // 直接发一条不合约的命令：通道拦住，回人话，不往后台送。
    const raw = await fetch(`${server.url}/api/pantheon/command`, { method: 'POST', body: JSON.stringify({ nope: true }) })
    assert.equal(raw.status, 400)
    const body = (await raw.json()) as { ok: boolean; error: { message: string } }
    assert.equal(body.ok, false)
    assert.equal(body.error.message, '这条命令后台没看懂')
    assert.equal(backend.commands.length, 2)

    // 一个不存在的地址：404，也是人话。
    const missing = await fetch(`${server.url}/api/pantheon/nothing`)
    assert.equal(missing.status, 404)

    // 读一块没做的东西：后台抛了认不得的错 → 500 + 人话，真话不漏到界面上。
    await assert.rejects(client.getLog('pantheon'), (error: unknown) => error instanceof PantheonClientError && error.message === '遇到一个问题，它们正在整理')
  } finally {
    server.close()
  }
})

test('推送流：一块一块到；后台换流之后，少的补回来、只补一次、顺序不变', async () => {
  const backend = makeBackend()
  // 300 毫秒换一条流：测试里不等太久。
  const server = await startServer(backend, 300)
  try {
    const client = createPantheonClient({ baseUrl: server.url, retryMs: 20 })
    const got: Push[] = []
    let firstArrivalMs = -1
    const subscribedAt = Date.now()
    const stop = client.subscribe((push) => {
      if (firstArrivalMs < 0) firstArrivalMs = Date.now() - subscribedAt
      got.push(push)
    })
    backend.emit({ kind: 'sheet.list', sheets: [] })
    // 第一条要在换流之前就到（它是立刻写的，不是等流关了才一起出来）。
    await wait(80)
    assert.equal(got.length, 1)
    assert.ok(firstArrivalMs >= 0 && firstArrivalMs < 80, `first push took ${firstArrivalMs}ms`)

    // 连着发几条，中间跨过两次换流。
    for (let i = 0; i < 12; i++) {
      backend.emit({ kind: 'sheet.status', sheetId: 'pantheon', status: 'working', statusLine: `${i} 位队员正在工作` })
      await wait(90)
    }
    // 等最后一次重连把尾巴补完。
    await wait(500)
    stop()

    const status = got.filter((p) => p.kind === 'sheet.status').map((p) => (p as { statusLine: string }).statusLine)
    assert.equal(status.length, 12, `expected 12 status pushes, got ${status.length}: ${status.join(' | ')}`)
    assert.deepEqual(status, Array.from({ length: 12 }, (_, i) => `${i} 位队员正在工作`))
    assert.equal(got[0]?.kind, 'sheet.list')
    assert.equal(got.some((p) => p.kind === 'error'), false)
  } finally {
    server.close()
  }
})

test('推送流：后台重新启动过、记到的编号对不上，如实告诉界面', async () => {
  const backend = makeBackend()
  const server = await startServer(backend, 60_000)
  try {
    // 冒充一个“上次记到第 500 条”的界面。
    const response = await fetch(`${server.url}/api/pantheon/events`, { headers: { 'last-event-id': '500' } })
    assert.equal(response.status, 200)
    const reader = response.body!.getReader()
    const first = new TextDecoder().decode((await reader.read()).value)
    assert.match(first, /event: hello/)
    assert.match(first, /"reset":true/)
    await reader.cancel()
  } finally {
    server.close()
  }
})

test('版本：响应头、hello 和每条推送都标接口版本；客户端声明的版本后台不会就 406（§12.6）', async () => {
  const backend = makeBackend()
  const server = await startServer(backend, 60_000)
  try {
    // 读、命令、错误的响应都有版本头。
    const read = await fetch(`${server.url}/api/pantheon/sheets`)
    assert.equal(read.headers.get('x-pantheon-api-version'), '1')
    const command = await fetch(`${server.url}/api/pantheon/command`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ commandId: 'c1', sheetId: 'pantheon', type: 'sheet.open', payload: { id: 'pantheon' } }) })
    assert.equal(command.headers.get('x-pantheon-api-version'), '1')
    const bad = await fetch(`${server.url}/api/pantheon/command`, { method: 'POST', body: JSON.stringify({ nope: true }) })
    assert.equal(bad.headers.get('x-pantheon-api-version'), '1')
    // SSE 响应也有；hello 帧和每条 push 帧都带同一个版本。
    const events = await fetch(`${server.url}/api/pantheon/events`)
    assert.equal(events.headers.get('x-pantheon-api-version'), '1')
    const reader = events.body!.getReader()
    backend.emit({ kind: 'sheet.list', sheets: [] })
    let text = ''
    for (const deadline = Date.now() + 2000; !/"kind":"sheet.list"/.test(text);) {
      assert.ok(Date.now() < deadline, `frames did not arrive in time; got: ${text}`)
      const chunk = await reader.read()
      if (chunk.done) break
      text += new TextDecoder().decode(chunk.value)
    }
    assert.match(text, /"apiVersion":1,"lastEventId"/)
    assert.match(text, /"kind":"sheet.list","sheets":\[\],"apiVersion":1/)
    await reader.cancel()

    // 客户端声明了后台不会的版本：406 + 支持的版本清单，命令不往后台送。
    const refused = await fetch(`${server.url}/api/pantheon/command`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pantheon-accept-api-version': '2' }, body: JSON.stringify({ commandId: 'c2', sheetId: 'pantheon', type: 'sheet.open', payload: { id: 'pantheon' } }) })
    assert.equal(refused.status, 406)
    assert.equal(refused.headers.get('x-pantheon-supported-api-versions'), '1')
    const refusal = (await refused.json()) as { error: { message: string } }
    assert.equal(refusal.error.message, '界面的版本和后台对不上')
    assert.equal(backend.commands.length, 1, 'version-refused command never reaches the backend')

    // 声明了后台会的版本：照常；不声明的旧客户端：也照常（至少留一版）。
    const accepted = await fetch(`${server.url}/api/pantheon/sheets`, { headers: { 'x-pantheon-accept-api-version': '1' } })
    assert.equal(accepted.status, 200)
  } finally {
    server.close()
  }
})

test('版本：后台标的版本和客户端对不上，客户端停下来报错，不将错就错（§12.6）', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'x-pantheon-api-version': '2' })
    res.end(JSON.stringify([]))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    const client = createPantheonClient({ baseUrl: `http://127.0.0.1:${port}` })
    await assert.rejects(client.listSheets(), (error: unknown) => error instanceof PantheonClientError && error.message === '界面的版本和后台对不上')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('版本：推送帧自己带的版本对不上，这一帧不进界面，换成一句报错（§12.6）', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-pantheon-api-version': '1' })
    res.write('event: hello\ndata: {"apiVersion":1,"lastEventId":1,"reset":false}\n\n')
    res.write('id: 1\nevent: push\ndata: {"kind":"sheet.list","sheets":[],"apiVersion":2}\n\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    const client = createPantheonClient({ baseUrl: `http://127.0.0.1:${port}`, retryMs: 20 })
    const got: Push[] = []
    const stop = client.subscribe((push) => got.push(push))
    await wait(200)
    stop()
    assert.equal(got.length, 1)
    assert.equal(got[0]?.kind, 'error')
    assert.match((got[0] as { error: { message: string } }).error.message, /版本和后台对不上/)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('推送流：只订某几张图纸时，别张的推送不来；全图的照来', async () => {
  const backend = makeBackend()
  const server = await startServer(backend, 60_000)
  try {
    const response = await fetch(`${server.url}/api/pantheon/events?sheets=ppt`)
    const reader = response.body!.getReader()
    await reader.read() // hello
    backend.emit({ kind: 'sheet.status', sheetId: 'pantheon', status: 'working', statusLine: 'x' })
    backend.emit({ kind: 'sheet.status', sheetId: 'ppt', status: 'idle', statusLine: '一切正常' })
    backend.emit({ kind: 'sheet.list', sheets: [] })
    // 几帧可能被合成一块送到，所以读到两帧都出现为止（最多等 2 秒），不假设“一次读一帧”。
    let text = ''
    for (const deadline = Date.now() + 2000; !(/"sheetId":"ppt"/.test(text) && /"kind":"sheet.list"/.test(text));) {
      assert.ok(Date.now() < deadline, `frames did not arrive in time; got: ${text}`)
      const chunk = await reader.read()
      if (chunk.done) break
      text += new TextDecoder().decode(chunk.value)
    }
    assert.doesNotMatch(text, /"sheetId":"pantheon"/)
    assert.match(text, /"sheetId":"ppt"/)
    assert.match(text, /"kind":"sheet.list"/)
    await reader.cancel()
  } finally {
    server.close()
  }
})
