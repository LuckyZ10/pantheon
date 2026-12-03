// @ts-check
/**
 * 界面壳的自动验证：在真浏览器里把它点一遍。
 *
 * 它做什么：起预览台（scripts/preview.mjs）→ 用无头 Chromium 加载 → 走真实鼠标键盘事件：
 *   总目录 → 翻到图纸 → 看七位神 / 三个继承圈 / 队长的框 / 六根连线 → 点卡片 → 跟它说话 →
 *   写批注（检查提交按钮对比度、待改 → 在改 → 已改）→ 断开一根线（留缺口、攒活）→ 接回 → 等推送让状态变 →
 *   回总目录 → 扫一遍页面有没有禁用词。
 * 最后几遍是“正式界面包 + 读不到后台”：没读到就说没读到，不报正常、不编数字，再试一次能恢复；
 * 还有一遍后台一直不应答：还在读就只说“正在读”，同样不出现数字。
 * 每一步截一张图到 --out，**必须亲眼看**：测试全过不等于做对（浅色深色各看）。
 *
 * 用法：node scripts/verify.mjs [--theme light|dark|both] [--out <目录>] [--keep]
 *   --theme 只管演示数据那两遍；读不到后台那几遍总会跑。
 *   验主题要样式册 docs/design/设计语言-样式册.html（在本仓库里）；别处就用 PANTHEON_STYLEBOOK=<路径> 指过去；
 *   找不到预览台会说清楚并退出。
 *   CHROME 环境变量或 --chrome：Chromium / Edge 的可执行文件路径（不给就自己找常见的几处）
 *   --keep：跑完不关预览台（留着人眼看）
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** @typedef {'light' | 'dark'} Theme */
/** @typedef {{ name: string, ok: boolean, info: string }} CheckResult */
/** @typedef {{ res: (value: any) => void, rej: (error: Error) => void }} PendingRequest */

// ---------- 参数 ----------
const argv = process.argv.slice(2)
/** @param {string} name */
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
/** @type {Theme[]} */
const THEMES = flag('--theme') === 'dark' ? ['dark'] : flag('--theme') === 'light' ? ['light'] : ['light', 'dark']
// 截图默认写到系统临时目录，不落在仓库里（要留着看就自己 --out 指一个）
const OUT = path.resolve(flag('--out') || path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'pantheon-verify'))
const KEEP = argv.includes('--keep')
let port = 0

function findChrome() {
  for (const c of [flag('--chrome'), process.env.CHROME]) {
    if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  // Playwright 缓存里的 Chromium。
  const pw = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright')
  if (pw && fs.existsSync(pw)) {
    const dirs = fs.readdirSync(pw).filter((d) => d.startsWith('chromium-')).sort()
    for (const d of dirs.reverse()) {
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
        const p = path.join(pw, d, rel)
        if (fs.existsSync(p)) return p
      }
    }
  }
  for (const p of [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]) if (fs.existsSync(p)) return p
  return null
}
const CHROME = findChrome()
if (!CHROME) { console.error('找不到 Chromium / Edge。用 --chrome <路径> 或 CHROME 环境变量给一个。'); process.exit(2) }
fs.mkdirSync(OUT, { recursive: true })

// ---------- 起预览台 ----------
const preview = spawn(process.execPath, [path.join(here, 'preview.mjs')], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
// 预览台的话留一份：它退出时说的原因（比如找不到 docs/design/设计语言-样式册.html）要原样带给跑验证的人，不能吞掉
let previewSaid = ''
preview.stdout.on('data', (d) => {
  previewSaid += String(d)
  const ready = /preview: http:\/\/127\.0\.0\.1:(\d+)\//.exec(previewSaid)
  if (ready) port = Number(ready[1])
})
preview.stderr.on('data', (d) => { previewSaid += String(d) })
/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 50 && !port; i++) await sleep(100)
if (!port) { console.error('预览台没起来' + (previewSaid ? '。预览台说：\n' + previewSaid.trim() : '')); preview.kill(); process.exit(2) }
const stopPreview = () => { if (!KEEP) { try { preview.kill() } catch (_) { /* 已退出 */ } } }

// ---------- 一个主题跑一遍 ----------
/**
 * @param {Theme} theme
 * @param {string} chrome
 * @param {'' | 'reject' | '503' | 'hang'} down 正式界面包 + 读不到后台：只跑“没读到 / 还在读”那一段
 */
async function runTheme(theme, chrome, down = '') {
  const tag = down ? `${theme}-${down}` : theme
  const profile = path.join(OUT, `profile-${theme}-${Date.now()}`)
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--window-size=1440,900', '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let wsUrl = ''
  /** @param {Buffer} d */
  const scan = (d) => { if (!wsUrl) { const s = d.toString(); const i = s.indexOf('ws://'); if (i >= 0) wsUrl = s.slice(i).trim().split(/\s+/)[0] } }
  proc.stderr.on('data', scan); proc.stdout.on('data', scan)
  /** @type {CheckResult[]} */
  const results = []
  /** @type {string[]} */
  const errors = []
  /**
   * @param {string} name
   * @param {unknown} ok
   * @param {unknown} [info]
   */
  const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info: String(info) }); if (!ok) console.log('FAIL:', name, String(info)) }
  /** @type {string | undefined} */
  let sid
  let idc = 0
  /** @type {Map<number, PendingRequest>} */
  const pending = new Map()
  // DevTools replies have different shapes for each method. Keep that unchecked boundary here.
  /**
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @param {string} [sessionId]
   * @returns {Promise<any>}
   */
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++idc; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })) })
  /** @param {string} expr */
  const ev = async (expr) => {
    const body = /\breturn\b/.test(expr) ? expr : 'return (' + expr + ');'
    const r = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', awaitPromise: true, returnByValue: true }, sid)
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
    return r.result && r.result.value
  }
  /**
   * @param {'mousePressed' | 'mouseReleased'} type
   * @param {number} x
   * @param {number} y
   */
  const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sid)
  /**
   * @param {number} x
   * @param {number} y
   */
  const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y) }
  /** @param {string} text */
  const type = async (text) => { for (const ch of text) { await send('Input.insertText', { text: ch }, sid); await sleep(15) } }
  /** @param {string} name */
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }, sid); fs.writeFileSync(path.join(OUT, `${name}-${tag}.png`), Buffer.from(s.data, 'base64')) }
  /** @param {string} sel */
  const center = (sel) => ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
  /** @param {string} expr */
  const wait = async (expr, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { try { if (await ev(expr)) return true } catch (_) { /* 页面还在变 */ } await sleep(100) } return false }

  for (let i = 0; i < 100 && !wsUrl; i++) await sleep(100)
  const ws = new WebSocket(wsUrl)
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id)
      if (!p) return
      pending.delete(m.id)
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result)
    }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 300))
    else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
      /** @type {{ value?: unknown, description?: string }[]} */
      const args = m.params.args ?? []
      errors.push('console.error: ' + args.map((arg) => arg.value ?? arg.description).join(' ').slice(0, 300))
    }
    // down 模式里网络报错是故意的，不算页面报错；脚本异常照记
    else if (!down && m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text.slice(0, 200))
  })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  sid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
  await send('Runtime.enable', {}, sid); await send('Log.enable', {}, sid); await send('Page.enable', {}, sid)
  if (!down) {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      // 把合成图纸交给模拟后台原有的订阅者，验证和正常刷新同一条路径。
      const listeners = new Set()
      let client, holding = false
      Object.defineProperty(window, '__previewClient', {
        get: () => client,
        set(value) {
          if (client === value) return
          client = value
          const subscribe = client.subscribe.bind(client)
          client.subscribe = (handler) => {
            listeners.add(handler)
            const off = subscribe((event) => { if (!holding) handler(event) })
            return () => { listeners.delete(handler); off() }
          }
        },
      })
      window.setPreviewSheet = (view) => {
        holding = view.standingNotice !== undefined
        for (const handler of listeners) handler({ kind: 'sheet.changed', sheetId: view.sheet.id, view, changes: [] })
      }
    ` }, sid)
  }
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?theme=${theme}${down ? `&backend=${down}` : ''}` }, sid)

  try {
    check('预览页起来', await wait(`return !!document.querySelector('#entries button')`, 10000))
    check('宿主变量挂上了', await ev(`return getComputedStyle(document.body).getPropertyValue('--dsw-alias-label-primary').trim().length>0`))
    // 主题验证读 computed 颜色，不信类名
    const bg = await ev(`return getComputedStyle(document.body).backgroundColor`)
    check(theme === 'dark' ? '深色：底是深色' : '浅色：底是白色', theme === 'dark' ? /^rgb\((\d{1,2}), (\d{1,2}), (\d{1,2})\)$/.test(bg) : bg === 'rgb(255, 255, 255)', bg)

    // 左侧入口 → 总目录（契约：打开先落在总目录）
    const nav = await center('#entries button')
    check('左侧栏有入口', !!nav)
    await click(nav.x, nav.y)

    if (down) {
      // 正式界面包 + 后台读不到。钉住：没读到就说没读到，不报正常、不编数字（W147 指出的疑点）。
      /** @param {string} sel */
      const text = async (sel) => ev(`return (document.querySelector(${JSON.stringify(sel)})||{}).textContent||''`)
      if (down === 'hang') {
        // 后台一直不应答：总目录和底栏都只说“正在读”，一个数字都不许有（Theseus 复验：拿掉 loading 态这条必须挂）
        await sleep(1500) // 给它足够的时间“露出”错误的样子；一直挂着才是对的
        const tocH = await text('.pt-toc')
        check('还在读：总目录说“正在读图册…”', /正在读图册/.test(tocH), tocH)
        check('还在读：总目录没有数字、不说“一切正常”、不画卡片', !/一切正常|共 \d|\d+ 张|件事|继承|位队员/.test(tocH) && await ev(`return !document.querySelector('.pt-cardrow')`), tocH)
        const stH = await text('.pt-status')
        check('还在读：底栏说“正在读图册…”，不说“一切正常”、没有数字', /正在读图册/.test(stH) && !/一切正常|\d/.test(stH), stH)
        check('还在读：没失败就没有“再试一次”', await ev(`return !document.querySelector('.pt-status-retry')`))
        await shot('43-backend-hang')
        throw new Done()
      }
      check('没读到：总目录说“没读到图册”', await wait(`return /没读到图册/.test(document.querySelector('.pt-toc')?.textContent||'')`, 6000), await text('.pt-toc'))
      const toc = await text('.pt-toc')
      check('没读到：总目录不写“一切正常”、不写“共 0 张”、不写默认圈数', !/一切正常|共 0 张|继承/.test(toc), toc)
      check('没读到：一张卡片也不画（没有数可写）', await ev(`return !document.querySelector('.pt-cardrow')`))
      const status = await text('.pt-status')
      check('没读到：底栏说“没读到图册”，不说“一切正常 · 共 0 张”', /没读到图册/.test(status) && !/一切正常|0 张/.test(status), status)
      check('没读到：总目录和底栏各有一个“再试一次”', await ev(`return !!document.querySelector('.pt-offline .pt-btn') && !!document.querySelector('.pt-status-retry')`))
      await shot(down === 'reject' ? '40-backend-down' : '41-backend-503')
      // 后台回来了，点“再试一次”（真鼠标）：要真的再读，并回到正常样子
      await ev(`window.__backendUp=true`)
      const retry = await center('.pt-offline .pt-btn')
      check('找到“再试一次”', !!retry)
      if (retry) {
        await click(retry.x, retry.y)
        check('再试一次后读到了：提示走开，底栏说的是后台给的数', await wait(`return !document.querySelector('.pt-offline') && !/没读到|正在读/.test(document.querySelector('.pt-status')?.textContent||'')`, 6000), await text('.pt-toc') + ' | ' + await text('.pt-status'))
        check('后台说图册是空的：这才写“共 0 张”（数是后台给的，不是猜的）', /共 0 张/.test(await text('.pt-toc')), await text('.pt-toc'))
        await shot('42-backend-back')
      }
      throw new Done()
    }
    // 演示数据里只有一张图纸。总目录顶上那条“母体 · 继承 3 个圈”的横条已经不要了（ADR-017 ③）：每支队伍一行，就这一行
    check('先落在总目录：一张图纸卡片，顶上没有横条', await wait(`return document.querySelectorAll('.pt-cardrow').length===1 && document.querySelector('.pt-toc .wrap').children.length===4`, 6000), 'rows=' + await ev(`return document.querySelectorAll('.pt-cardrow').length`) + ' children=' + await ev(`return document.querySelector('.pt-toc .wrap').children.length`))
    check('卡片上不再写“继承 N 个圈”（全删，ADR-017 ③）', await ev(`return !(document.querySelector('.pt-cardrow')?.textContent||'').includes('继承')`), await ev(`return document.querySelector('.pt-cardrow')?.textContent`))
    check('卡片上写着“7 位队员”和状态', await ev(`const r=document.querySelector('.pt-cardrow');return r&&r.textContent.includes('7 位队员')`))
    // —— 总目录的样子（06 §1、§15 第 10 条）：标题、筛选、序号、上次打开 ——
    check('标题写“总目录”，不写“图纸”', await ev(`return document.querySelector('.pt-toc h2')?.textContent==='总目录'`), await ev(`return document.querySelector('.pt-toc h2')?.textContent`))
    check('标题下面一排筛选：全部 / 需要我的 / 正在商量 / 空闲（“在等锁”等后台给件数）', await ev(`const b=[...document.querySelectorAll('.pt-filters button')];return b.length===4 && b.map(x=>x.textContent).join('|')==='全部|需要我的|正在商量|空闲'`), await ev(`return [...document.querySelectorAll('.pt-filters button')].map(x=>x.textContent).join('|')`))
    check('卡片有序号，从 01 起', await ev(`return document.querySelector('.pt-cardrow .pt-seq')?.textContent==='01'`), await ev(`return document.querySelector('.pt-cardrow .pt-seq')?.textContent`))
    check('卡片写“上次打开 HH:MM”，不写“HH:MM 打开”', await ev(`const t=document.querySelector('.pt-cardrow .mt')?.textContent||'';return /上次打开 \\d{2}:\\d{2}/.test(t) && !/\\d{2}:\\d{2} 打开/.test(t)`), await ev(`return document.querySelector('.pt-cardrow .mt')?.textContent`))
    // 筛选要真的筛：这张图纸是忙的，点“空闲”该一张不剩；点“全部”回来
    /** @param {string} label */
    const chip = async (label) => ev(`const b=[...document.querySelectorAll('.pt-filters button')].find(x=>x.textContent===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    const idleChip = await chip('空闲')
    if (idleChip) {
      await click(idleChip.x, idleChip.y)
      check('点“空闲”：这一档里一张没有，如实说；这片筛选亮着', await wait(`return document.querySelectorAll('.pt-cardrow').length===0 && /这一档里没有图纸/.test(document.querySelector('.pt-toc')?.textContent||'')`, 3000) && await ev(`return document.querySelector('.pt-filters button[aria-pressed="true"]')?.textContent==='空闲'`), await ev(`return (document.querySelector('.pt-toc')?.textContent||'').slice(0,80)`))
      await shot('01b-toc-filter-idle')
      const allChip = await chip('全部')
      if (allChip) await click(allChip.x, allChip.y)
      check('点“全部”：卡片回来', await wait(`return document.querySelectorAll('.pt-cardrow').length===1`, 3000))
    } else check('找到“空闲”这片筛选', false)
    await shot('01-toc')

    // 点图纸卡片 → 翻到图纸
    const row = await center('.pt-cardrow')
    await click(row.x, row.y)
    check('翻到图纸：七位神', await wait(`return document.querySelectorAll('.pt-card').length===7`, 10000), 'cards=' + await ev(`return document.querySelectorAll('.pt-card').length`))
    check('三个继承的圈 + 队长的框', await ev(`return document.querySelectorAll('.pt-zone.inherited').length===3 && document.querySelectorAll('.pt-zone.captain').length===1`), 'zones=' + await ev(`return [...document.querySelectorAll('.pt-zone')].map(z=>z.className).join('|')`))
    check('六根连线', await ev(`return document.querySelectorAll('.pt-edge').length===6`), 'edges=' + await ev(`return document.querySelectorAll('.pt-edge').length`))
    check('底部状态栏说的是这张图纸', await ev(`return document.querySelector('.pt-status')&&/位队员/.test(document.querySelector('.pt-status').textContent)`), await ev(`return document.querySelector('.pt-status')&&document.querySelector('.pt-status').textContent`))
    check('队长的名牌写姓名和人数', await ev(`const t=document.querySelector('.pt-zone-tags.captain .pt-tag');return t?.querySelector('.pt-tag-name')?.textContent==='队长 · Hermes' && t?.querySelector('.pt-zc')?.textContent==='6 位队员' && !t.querySelector('small')`))
    check('只有一张图纸：页头不写“第 1 张 · 共 1 张”（06 §1.1）', await ev(`return !document.querySelector('.pt-cnt') && !/共 1 张/.test(document.querySelector('.pt-head')?.textContent||'')`), await ev(`return document.querySelector('.pt-head')?.textContent`))
    check('队长的名牌鼠标是箭头，不做能点的样子（06 §6）', await ev(`return getComputedStyle(document.querySelector('.pt-zone-tags.captain .pt-tag')).cursor==='default'`), await ev(`return getComputedStyle(document.querySelector('.pt-zone-tags.captain .pt-tag')).cursor`))
    await sleep(600)
    check('三个圈的小签在最外圈同一排，和队长名牌分开', await ev(`
      const row = document.querySelector('.pt-tag-row')
      if (!row) return false
      const outer = row.parentElement.previousElementSibling.getBoundingClientRect()
      const tags = [...row.querySelectorAll('button')].map((tag) => tag.getBoundingClientRect())
      const captain = document.querySelector('.pt-zone.captain').getBoundingClientRect()
      const plaque = document.querySelector('.pt-zone-tags.captain .pt-tag').getBoundingClientRect()
      return tags.length === 3 && tags.every((r, i) => r.top < outer.top && r.bottom > outer.top &&
        r.bottom < plaque.top && r.right < outer.right && (i === 0 || tags[i-1].right < r.left)) &&
        plaque.top < captain.top && plaque.bottom > captain.top && plaque.left - captain.left < 24
    `))
    await shot('02-sheet')

    // 真鼠标分别点每个签，确认共用外框时没有串到外圈的本事。
    for (const [id, title] of [['pantheon-canvas', '画布'], ['pantheon-llm', '大模型管理'], ['pantheon-toolbox', '工具箱']]) {
      const pt = await center(`.pt-tag[data-domain-id="${id}"]`)
      if (pt) await click(pt.x, pt.y)
      const open = `return document.querySelector('.pt-domain-pop h4')?.textContent===${JSON.stringify(title)} && document.querySelector('.pt-tag[aria-expanded="true"]')?.dataset.domainId===${JSON.stringify(id)}`
      check(`点开「${title}」落在对应的圈`, !!pt && await wait(open, 2000))
    }

    // —— 点开一个圈（ADR-017 ②）：名牌能点，浮层里有本事和能调的几项 ——
    // 演示数据里只有“大模型管理”有能调的两项（契约今天给的字段）；openNote / adjustableNote / talkLabel 等后台那半
    const llmTag = await ev(`const b=[...document.querySelectorAll('.pt-zone-tags .pt-tag.inherited')].find(b=>b.textContent.includes('大模型管理'));if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,tag:b.tagName}`)
    check('圈的名牌是能点的按钮（继承圈以前定成不可点）', !!llmTag && llmTag.tag === 'BUTTON', llmTag ? 'tag=' + llmTag.tag : '没找到大模型管理的名牌')
    const captainTag = await ev(`const b=document.querySelector('.pt-zone-tags.captain .pt-tag');return b&&b.tagName`)
    check('队长的框不是圈，名牌不开（不是按钮）', captainTag === 'SPAN', 'tag=' + captainTag)
    if (llmTag) {
      await click(llmTag.x, llmTag.y)
      check('点开圈：浮层出来，是对话框', await wait(`return !!document.querySelector('.pt-domain-pop[role="dialog"]')`, 3000))
      check('浮层写着本事（后台给的 gives，照抄）', await ev(`return (document.querySelector('.pt-domain-pop>p')?.textContent||'').includes('用哪档 AI、最多商量几轮')`), await ev(`return document.querySelector('.pt-domain-pop>p')?.textContent`))
      check('浮层里有能调的两项：一个数字、一个选择', await ev(`const s=document.querySelector('.pt-domain-pop');return s&&s.querySelectorAll('input[type=number]').length===1 && s.querySelectorAll('select').length===1`), await ev(`const s=document.querySelector('.pt-domain-pop');return s?s.querySelectorAll('.pt-domain-setting').length+' 项':'无'`))
      check('数字那项带着单位“轮”，范围 1–10，现值 5', await ev(`const i=document.querySelector('.pt-domain-pop input[type=number]');return i&&i.value==='5'&&i.min==='1'&&i.max==='10'&&document.getElementById(i.getAttribute('aria-describedby'))?.textContent==='轮'`))
      check('两项各有一个“应用”，没改的时候都灰着（06 §5.5、Athena W244）', await ev(`const b=[...document.querySelectorAll('.pt-domain-pop button')].filter(b=>b.textContent==='应用');return b.length===2 && b.every(x=>x.disabled)`), await ev(`return [...document.querySelectorAll('.pt-domain-pop button')].map(b=>b.textContent+(b.disabled?'(灰)':'')).join('|')`))
      check('选择那项有后台给的两个选项', await ev(`const s=document.querySelector('.pt-domain-pop select');return s&&s.options.length===2&&s.options[0].textContent==='聪明款'&&s.options[1].textContent==='更聪明的'`), await ev(`const s=document.querySelector('.pt-domain-pop select');return s?[...s.options].map(o=>o.textContent).join('|'):'无'`))
      check('点开的名牌带着“已展开”', await ev(`return document.querySelector('.pt-zone-tags .pt-tag.inherited[aria-expanded="true"]')?.textContent.includes('大模型管理')`))
      // 拖动和缩放后分别量浮层。每项验完都回到原处，让后面的卡片检查沿用同一视口。
      /**
       * 在图纸上找一块空白，按住拖 (dx, dy)
       * @param {number} dx
       * @param {number} dy
       */
      const dragPane = async (dx, dy) => {
        const from = await ev(`const c=document.querySelector('.pt-canvas').getBoundingClientRect();for(let y=c.top+16;y<c.bottom;y+=24)for(let x=c.left+16;x<c.right;x+=24){const e=document.elementFromPoint(x,y);if(e&&e.classList.contains('react-flow__pane'))return {x,y}}return null`)
        if (!from) return false
        await mouse('mousePressed', from.x, from.y)
        for (let i = 1; i <= 8; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(from.x + dx * i / 8), y: Math.round(from.y + dy * i / 8), button: 'left', buttons: 1 }, sid)
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(from.x + dx), y: Math.round(from.y + dy), button: 'left', buttons: 0, clickCount: 1 }, sid)
        await sleep(400)
        return true
      }
      const where = () => ev(`const t=document.querySelector('.pt-tag[aria-expanded="true"]');const p=document.querySelector('.pt-domain-pop');if(!t||!p)return null;const a=t.getBoundingClientRect(),b=p.getBoundingClientRect();return {open:true,gap:Math.round(b.top-a.bottom),left:Math.round(b.left-a.left),id:t.dataset.domainId,x:Math.round(a.left)}`)
      const before = await where()
      check('拖画布前先量一次：浮层开着、在名牌下面', !!before && before.gap >= 4 && before.gap <= 9, before ? JSON.stringify(before) : '浮层没了')
      const dragged = await dragPane(120, 60)
      const after = await where()
      check('拖画布后浮层还开着', !!after && after.open, after ? '' : '浮层没了')
      check('浮层跟着对应的小签移动，间距没变', dragged && !!before && !!after && after.x !== before.x && after.id === before.id &&
        after.gap === before.gap && after.left === before.left, `${JSON.stringify(before)} → ${JSON.stringify(after)}`)
      await shot('02a-domain-pop-after-pan')
      if (dragged) await dragPane(-120, -60)
      const back = await where()
      check('拖回原处：浮层还在名牌下面', !!back && back.gap >= 4 && back.gap <= 9, back ? JSON.stringify(back) : '浮层没了')
      if (!back) await click(llmTag.x, llmTag.y)

      const wheelPoint = await ev(`const r=document.querySelector('.pt-canvas').getBoundingClientRect();return {x:r.left+24,y:r.top+24}`)
      const scale = () => ev(`new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a`)
      const zoomBefore = await scale()
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...wheelPoint, deltaX: 0, deltaY: 160 }, sid)
      await sleep(250)
      const zoomed = await where()
      check('滚轮缩小，浮层仍钉在对应的小签上', await scale() < zoomBefore && zoomed?.id === 'pantheon-llm' &&
        zoomed.left === 0 && zoomed.gap === 6 && zoomed.x !== back?.x, JSON.stringify(zoomed))
      await shot('02b-domain-pop-after-zoom')
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...wheelPoint, deltaX: 0, deltaY: -160 }, sid)
      await sleep(250)
      // 改数字 → 应用：界面要发 domain.setSetting。从页面里看“发出了什么”：包住假后台的 command，记下每条命令
      const hooked = await ev(`
        const c = window.__previewClient
        if (!c || typeof c.command !== 'function') return false
        window.__sent = []
        const orig = c.command.bind(c)
        c.command = (sheetId, cmd) => { window.__sent.push(cmd); return orig(sheetId, cmd) }
        return true
      `)
      check('能从页面看到界面发出的命令（预览台的模拟宿主把界面手里的后台挂在 window.__previewClient）', hooked)
      const num = await center('.pt-domain-pop input[type=number]')
      await click(num.x, num.y)
      await ev(`const i=document.querySelector('.pt-domain-pop input[type=number]');i.focus();i.select();return true`)
      await type('7')
      const apply = await ev(`const b=[...document.querySelectorAll('.pt-domain-pop button')].find(b=>b.textContent==='应用');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,disabled:b.disabled}`)
      check('改了数，“应用”能点', !!apply && !apply.disabled)
      if (apply) {
        await click(apply.x, apply.y)
        check('应用：发的是 domain.setSetting，图纸、圈、键、值都对', await wait(`return (window.__sent||[]).length===1 && window.__sent[0].type==='domain.setSetting' && JSON.stringify(window.__sent[0].payload)===JSON.stringify({domainId:'pantheon-llm',key:'maxRounds',value:7})`, 3000), await ev(`return JSON.stringify(window.__sent||[])`))
        // 假后台今天不认这条命令（回“这一步还没做好”）→ 没办成的样子（06 §5.5、Athena W244）
        check('没办成：框里的数回到后台认的 5，不像改成了', await wait(`const i=document.querySelector('.pt-domain-pop input[type=number]');return i&&i.value==='5'`, 3000), await ev(`return document.querySelector('.pt-domain-pop input[type=number]')?.value`))
        // 这段表达式写不进模板串（正则里的反斜杠），单独量
        const failedLook = await ev(`const b=[...document.querySelectorAll('.pt-domain-pop button')].find(b=>b.textContent==='再试一次');if(!b)return null;const form=b.closest('form');const a=[...form.querySelectorAll('button')].find(x=>x.textContent==='应用');const rb=b.getBoundingClientRect(),ra=a.getBoundingClientRect();const cs=getComputedStyle(b.querySelector('i'));return {beside:rb.left>=ra.right-1&&rb.left-ra.right<40&&Math.abs(rb.top-ra.top)<4,dot:cs.backgroundColor,dotPainted:cs.backgroundColor!=='rgba(0, 0, 0, 0)'&&cs.backgroundColor!=='transparent',text:b.textContent}`)
        check('没办成：“再试一次”在“应用”旁边，前面一个琥珀色的点', !!failedLook && failedLook.beside && failedLook.dotPainted
 && failedLook.text === '再试一次', failedLook ? JSON.stringify(failedLook) : '没有“再试一次”')
        check('没办成：浮层里不出现英文、编号', await ev(`const t=document.querySelector('.pt-domain-pop')?.textContent||'';return !/[A-Za-z]{4,}|unknown|error|code/.test(t)`), await ev(`return document.querySelector('.pt-domain-pop')?.textContent`))
        check('后台没收下：如实说了一句，没装成功', await wait(`return [...document.querySelectorAll('.pt-toast')].some(t=>t.textContent.includes('这一步还没做好'))`, 3000), await ev(`return [...document.querySelectorAll('.pt-toast')].map(t=>t.textContent).join('|')`))
        check('浮层还开着，没把人赶走', await ev(`return !!document.querySelector('.pt-domain-pop[role="dialog"]')`))
        // “再试一次”：再送一遍那个数（人不用重打）；还是没收下，就还是回到 5
        await ev(`window.__sent.length=0;return true`)
        const retry = await ev(`const b=[...document.querySelectorAll('.pt-domain-pop button')].find(b=>b.textContent==='再试一次');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
        check('找到“再试一次”', !!retry)
        if (retry) {
          await click(retry.x, retry.y)
          check('再试一次：又发了一遍 domain.setSetting，还是那个数 7', await wait(`return (window.__sent||[]).length===1 && window.__sent[0].type==='domain.setSetting' && window.__sent[0].payload.value===7`, 3000), await ev(`return JSON.stringify(window.__sent||[])`))
          check('再试也没成：数还是回到 5，还能再点', await wait(`const i=document.querySelector('.pt-domain-pop input[type=number]');const b=[...document.querySelectorAll('.pt-domain-pop button')].find(b=>b.textContent==='再试一次');return i&&i.value==='5'&&!!b`, 3000))
        }
        // “应用”能再点：重打一个数，它亮起来
        await click(num.x, num.y)
        await ev(`const i=document.querySelector('.pt-domain-pop input[type=number]');i.focus();i.select();return true`)
        await type('6')
        check('重打一个数，“应用”又能点了', await ev(`const s=document.querySelector('.pt-domain-pop input[type=number]').closest('form');const b=[...s.querySelectorAll('button')].find(b=>b.textContent==='应用');return !!b&&!b.disabled`))
        await ev(`window.__sent.length=0;return true`)
      }
      await shot('02c-domain-pop-applied')
      // 选择项也是“草稿 + 应用”：选了不等于送了，要点“应用”才发
      await ev(`const s=document.querySelector('.pt-domain-pop select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'smarter');s.dispatchEvent(new Event('change',{bubbles:true}));return true`)
      check('选择项换了一项：还没发，等“应用”', await ev(`return (window.__sent||[]).length===0`) && await ev(`const s=document.querySelector('.pt-domain-pop select').closest('form');const b=[...s.querySelectorAll('button')].find(b=>b.textContent==='应用');return !!b&&!b.disabled`), await ev(`return JSON.stringify(window.__sent||[])`))
      const applySel = await ev(`const s=document.querySelector('.pt-domain-pop select').closest('form');const b=[...s.querySelectorAll('button')].find(b=>b.textContent==='应用');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
      if (applySel) {
        await click(applySel.x, applySel.y)
        check('选择项点“应用”：发的也是 domain.setSetting，值是选的那项', await wait(`return (window.__sent||[]).length===1 && JSON.stringify(window.__sent[0].payload)===JSON.stringify({domainId:'pantheon-llm',key:'aiTier',value:'smarter'})`, 3000), await ev(`return JSON.stringify(window.__sent||[])`))
        check('选择项没办成：退回后台认的“聪明款”，旁边也有“再试一次”', await wait(`const s=document.querySelector('.pt-domain-pop select');return s.value==='smart' && [...s.closest('form').querySelectorAll('button')].some(b=>b.textContent==='再试一次')`, 3000), await ev(`return document.querySelector('.pt-domain-pop select')?.value`))
      }
      await shot('02d-domain-pop-failed')

      // 请求中断时没有回执，数字项也要恢复成可以重试的状态。
      await ev(`
        const client = window.__previewClient
        const command = client.command.bind(client)
        window.__sent.length = 0
        client.command = (sheetId, cmd) => {
          client.command = command
          if (cmd.type === 'domain.setSetting') return Promise.reject(new Error('preview transport interrupted'))
          return command(sheetId, cmd)
        }
        return true
      `)
      const numericForm = '.pt-domain-setting form:has(input[type="number"])'
      const applyAfterReject = await center(`${numericForm} button[type="submit"]`)
      if (applyAfterReject) await click(applyAfterReject.x, applyAfterReject.y)
      const recovered = `return document.querySelector('${numericForm} input')?.value==='5' && !!document.querySelector('${numericForm} .pt-retry')`
      check('请求中断：数字恢复为 5，仍能重试', !!applyAfterReject && await wait(recovered, 3000))
      const retryAfterReject = await center(`${numericForm} .pt-retry`)
      if (retryAfterReject) await click(retryAfterReject.x, retryAfterReject.y)
      check('请求中断后重试：重送刚才输入的 6', !!retryAfterReject && await wait(`return window.__sent.length===1 && window.__sent[0].payload.value===6`, 3000))

      // 关：按 Esc
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, sid)
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, sid)
      check('按 Esc 浮层关了', await wait(`return !document.querySelector('.pt-domain-pop')`, 2000))
    }

    // 点 Daedalus 卡片 → 小工具条 → 跟它说话
    const d = await center('.pt-card[title^="Daedalus"]')
    check('找到 Daedalus 的卡片', !!d)
    await click(d.x, d.y)
    check('卡片上方浮出三个动作', await wait(`return !!document.querySelector('.pt-ctools')`))
    await shot('03-selected')
    const talk = await center('.pt-ctools button')
    await click(talk.x, talk.y)
    check('右边对话面板打开', await wait(`return !!document.querySelector('.pt-panel .pt-ph .nm') && document.querySelector('.pt-panel .pt-ph .nm').textContent==='Daedalus'`))

    // —— 契约 §12.2：历史分页 ——
    check('第一页最多 50 条，且有“看更早的话”', await wait(`return document.querySelectorAll('.pt-pbody .pt-msg').length===50 && !!document.querySelector('.pt-older')`, 4000), 'msgs=' + await ev(`return document.querySelectorAll('.pt-pbody .pt-msg').length`))
    // 面板一打开停在最新那句，“看更早的话”在列表最顶上、不在眼前——真人也得先往上翻才点得到。先滚到它再点
    await ev(`document.querySelector('.pt-older').scrollIntoView({block:'start'});return true`)
    await sleep(150)
    const older = await center('.pt-older')
    await click(older.x, older.y)
    check('往前翻一页：更早的合并进来，不重复', await wait(`const ids=[...document.querySelectorAll('.pt-pbody .pt-msg')].map(m=>m.textContent);return ids.length>=60 && new Set(ids).size===ids.length && !document.querySelector('.pt-older')`, 4000), 'msgs=' + await ev(`return document.querySelectorAll('.pt-pbody .pt-msg').length`))
    check('顺序从旧到新', await ev(`const t=[...document.querySelectorAll('.pt-pbody .pt-msg')].map(m=>m.textContent);return t[0].includes('第 1 句')&&t[t.length-1].includes('第 60 句')`))
    check('点完停在最早那句上，没有被拽回最底下', await ev(`const b=document.querySelector('.pt-pbody');const f=document.querySelector('.pt-pbody .pt-msg');const r=f.getBoundingClientRect();return b.scrollTop<=1 && f.textContent.includes('第 1 句') && r.top>=b.getBoundingClientRect().top-1 && r.top<b.getBoundingClientRect().bottom && b.scrollHeight-b.scrollTop-b.clientHeight>300`), await ev(`const b=document.querySelector('.pt-pbody');const f=document.querySelector('.pt-pbody .pt-msg');return 'scrollTop='+b.scrollTop+' 离底='+(b.scrollHeight-b.scrollTop-b.clientHeight)+' 第一句top='+Math.round(f.getBoundingClientRect().top)+' 列表top='+Math.round(b.getBoundingClientRect().top)`))
    await shot('04a-history')

    // —— 契约 §12.2：队长的两种入口是同一个人 ——
    let xx = await center('.pt-ph .x'); await click(xx.x, xx.y)
    const h = await center('.pt-card[title^="Hermes"]')
    await click(h.x, h.y)
    const talkH = await center('.pt-ctools button')
    await click(talkH.x, talkH.y)
    check('从队长卡片打开：面板是 Hermes', await wait(`return document.querySelector('.pt-panel .pt-ph .nm')&&document.querySelector('.pt-panel .pt-ph .nm').textContent==='Hermes'`, 4000))
    const taH = await center('.pt-pin textarea'); await click(taH.x, taH.y)
    await type('帮我看看队伍现在怎么样。')
    const sendH = await center('.pt-pin .pt-btn'); await click(sendH.x, sendH.y)
    check('队长回话只出现一次（captain 和 node 两种推送按编号去重）', await wait(`return document.querySelectorAll('.pt-pbody .pt-msg.a').length===1`, 6000), 'a=' + await ev(`return document.querySelectorAll('.pt-pbody .pt-msg.a').length`))
    xx = await center('.pt-ph .x'); await click(xx.x, xx.y)
    // 回到 Daedalus 继续原来的流程
    await click(d.x, d.y)
    const talk2 = await center('.pt-ctools button')
    await click(talk2.x, talk2.y)
    check('重新打开 Daedalus：历史还在、不多不少', await wait(`return document.querySelectorAll('.pt-pbody .pt-msg').length>=50`, 4000))
    const ta = await center('.pt-pin textarea')
    await click(ta.x, ta.y)
    await type('契约里商量怎么取话那段，再想清楚一点。')
    const sendBtn = await center('.pt-pin .pt-btn')
    await click(sendBtn.x, sendBtn.y)
    check('我说的那句跟手出现', await wait(`return [...document.querySelectorAll('.pt-msg.u')].some(m=>m.textContent.includes('取话'))`, 3000))
    check('它回了一句', await wait(`return document.querySelectorAll('.pt-msg.a').length>0`, 6000))
    check('回话下面有“已改 · 撤销”', await wait(`return !!document.querySelector('.pt-rec')`, 4000))
    await shot('04-talk')

    // 关面板，写批注
    const x = await center('.pt-ph .x'); await click(x.x, x.y)
    const i = await center('.pt-card[title^="Iris"]')
    await click(i.x, i.y)
    const ann = await ev(`const b=[...document.querySelectorAll('.pt-ctools button')].find(b=>b.textContent==='写批注');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    check('有“写批注”', !!ann)
    await click(ann.x, ann.y)
    check('写批注的小窗出来', await wait(`return !!document.querySelector('.pt-pop textarea')`))
    const popTa = await center('.pt-pop textarea')
    await click(popTa.x, popTa.y)
    await type('对话面板的气泡照宿主右侧栏做，深色也要对。')
    await shot('05-annotate-pop')
    const submit = await ev(`
      const button = [...document.querySelectorAll('.pt-pop button')].find(b => b.textContent === '贴上去')
      const { color, backgroundColor } = getComputedStyle(button)
      const r = button.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, color, backgroundColor, enabled: !button.disabled }
    `)
    // 主按钮用宿主的不透明 sRGB 色；13px 字的 WCAG AA 对比度下限是 4.5:1。
    /** @param {string} color */
    const luminance = (color) => {
      const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
      if (!rgb) return NaN
      const [r, g, b] = rgb.slice(1).map(value => {
        const channel = Number(value) / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const fg = luminance(submit.color)
    const fill = luminance(submit.backgroundColor)
    const contrast = (Math.max(fg, fill) + 0.05) / (Math.min(fg, fill) + 0.05)
    check('“贴上去”可用，文字与底色的对比度至少 4.5:1', submit.enabled && contrast >= 4.5,
      `${contrast.toFixed(2)}:1 · ${submit.color} / ${submit.backgroundColor}${submit.enabled ? '' : ' · 按钮不可用'}`)
    await click(submit.x, submit.y)
    check('批注纸条钉在图上', await wait(`return !!document.querySelector('.pt-note')`, 4000))
    check('状态先是“待改”', (await ev(`return document.querySelector('.pt-note .st')&&document.querySelector('.pt-note .st').textContent`)) === '待改')
    check('toast“已贴上批注”只一条', await ev(`return [...document.querySelectorAll('.pt-toast')].filter(t=>t.textContent.includes(\x27已贴上批注\x27)).length===1`))
    // —— 契约/对账单 §3：批注的 toast 撤销要真撤掉批注（之前指向一笔空改动）——
    // 先记下它，流程最后单独验（这里马上撤会把后面的“在改→已改”断掉）
    await sleep(1400)
    check('一会儿变“在改”，卡片边框发亮', await ev(`return document.querySelector('.pt-note .st').textContent==='在改' && !!document.querySelector('.pt-card.fixing')`), await ev(`return document.querySelector('.pt-note .st').textContent`))
    await shot('06-annot-fixing')
    check('最后变“已改”', await wait(`return document.querySelector('.pt-note .st')&&document.querySelector('.pt-note .st').textContent==='已改'`, 8000), await ev(`return document.querySelector('.pt-note .st')&&document.querySelector('.pt-note .st').textContent`))
    await shot('07-annot-done')

    // 断开一根线 → 接回
    await click(600, 600)
    await sleep(200)
    const edgePt = await ev(`const g=[...document.querySelectorAll('.pt-edge')].find(g=>g.closest('[data-id="edge-hermes-prometheus"]'));if(!g)return null;
      const p=g.querySelector('.react-flow__edge-path')||g.querySelector('path');const len=p.getTotalLength();
      for(const f of [0.15,0.25,0.1,0.35]){const pt=p.getPointAtLength(len*f);const s=p.getScreenCTM();const x=pt.x*s.a+pt.y*s.c+s.e,y=pt.x*s.b+pt.y*s.d+s.f;
        const hit=document.elementFromPoint(x,y);if(hit&&hit.closest('.pt-edge'))return {x,y}}
      return null`)
    check('找到一根能点的线', !!edgePt)
    if (edgePt) {
      await click(edgePt.x, edgePt.y)
      const cutBtn = await wait(`const b=[...document.querySelectorAll('.pt-menu button')].find(b=>b.textContent.startsWith('先断开'));if(!b)return false;window.__cut=b;return true`, 3000)
      check('点线出菜单“先断开”', cutBtn)
      if (cutBtn) {
        const cb = await ev(`const r=window.__cut.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
        await click(cb.x, cb.y)
        check('线留缺口 + “先断开了 · 点这里接回”', await wait(`return !!document.querySelector('.pt-cutchip') && document.querySelector('.pt-cutchip').textContent.includes('先断开了')`, 4000), await ev(`return document.querySelector('.pt-cutchip')&&document.querySelector('.pt-cutchip').textContent`))
        check('一会儿上游“攒着 2 件活”', await wait(`return document.querySelector('.pt-cutchip')&&document.querySelector('.pt-cutchip').textContent.includes('攒着 2 件')`, 5000), await ev(`return document.querySelector('.pt-cutchip')&&document.querySelector('.pt-cutchip').textContent`))
        await shot('08-cut')
        const chip = await center('.pt-cutchip')
        await click(chip.x, chip.y)
        check('接回来了', await wait(`return !document.querySelector('.pt-cutchip')`, 4000))
        check('提示“攒着的 2 件活交过去了”（只一条，不重复）', await wait(`return [...document.querySelectorAll('.pt-toast')].filter(t=>t.textContent.includes('接回')).length===1`, 3000), await ev(`return [...document.querySelectorAll('.pt-toast')].map(t=>t.textContent).join('|')`))
      }
    }

    // 推送驱动状态变
    const before = await ev(`return [...document.querySelectorAll('.pt-card')].filter(c=>c.querySelector('.pt-pill.working')).length`)
    await sleep(4500)
    const after = await ev(`return [...document.querySelectorAll('.pt-card')].filter(c=>c.querySelector('.pt-pill.working')).length`)
    check('定时推送让“正在工作”的数量变了', before !== after, `before=${before} after=${after}`)
    check('状态栏跟着变', await ev(`return /正在工作|等着接活|一切正常/.test(document.querySelector('.pt-status').textContent)`), await ev(`return document.querySelector('.pt-status').textContent`))
    await shot('09-live')

    // —— 对账单 §3：批注的撤销指向真实那一笔 ——
    await click(600, 600); await sleep(200)
    const a2 = await center('.pt-card[title^="Athena"]'); await click(a2.x, a2.y)
    const ann2 = await ev(`const b=[...document.querySelectorAll('.pt-ctools button')].find(b=>b.textContent==='写批注');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    await click(ann2.x, ann2.y)
    const p2 = await center('.pt-pop textarea'); await click(p2.x, p2.y); await type('这条马上撤掉。')
    const sub2 = await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='贴上去');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    await click(sub2.x, sub2.y)
    check('第二条批注钉上', await wait(`return document.querySelectorAll('.pt-note').length===2`, 4000))
    const undoBtn = await ev(`const t=[...document.querySelectorAll('.pt-toast')].find(t=>t.textContent.includes(\x27已贴上批注\x27));if(!t)return null;const b=t.querySelector(\x27b\x27);const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    check('toast 上有“撤销”', !!undoBtn)
    if (undoBtn) { await click(undoBtn.x, undoBtn.y); check('点 toast 的撤销：这条批注真的没了', await wait(`return document.querySelectorAll('.pt-note').length===1`, 4000), 'notes=' + await ev(`return document.querySelectorAll('.pt-note').length`)) }

    // （假后台的重做是否真重做，由假后台自己的单元测试验；界面第一版没有“恢复”按钮：
    //   契约 SheetView.undo 只给 available/label，没说能不能重做——要问 Daedalus）

    // 回总目录
    const toc = await center('.pt-head .pt-tocbtn'); await click(toc.x, toc.y)
    check('回到总目录', await wait(`return !!document.querySelector('.pt-toc') && !document.querySelector('.pt-card')`, 4000))

    // 零术语
    const banned = ['节点', 'agent', '数据流', '报错', 'error', '执行', 'json', '智能体', 'bot', '域', 'api', '接口', 'token', '模型', 'prompt', '调试', '部署']
    const text = (await ev(`return document.body.innerText`)).toLowerCase()
    const hits = banned.filter((w) => text.includes(w))
    check('页面上没有禁用词', hits.length === 0, hits.join(','))

    // 团队失去说话能力时，已打开的面板也要给底栏留位；纸条则保留原来的内容。
    const refusedLine = '这支队伍还没配 AI，现在干不了活'
    const refusedHint = '去「设置 → 模型」里配好 AI；再点左边一栏的「插件」，把万神殿关掉，再打开'
    const bottomVisible = `const line = document.querySelector('.pt-status span:nth-child(2)');
      if (!line || line.textContent !== ${JSON.stringify(refusedLine)}) return false;
      const r = line.getBoundingClientRect();
      const page = document.querySelector('.pt-page').getBoundingClientRect();
      return r.y >= page.bottom && r.right <= innerWidth && r.bottom <= innerHeight &&
        [.05, .5, .95].every(f => line.contains(document.elementFromPoint(r.x + r.width * f, r.y + r.height / 2)));`
    const sheetRow = await center('.pt-cardrow')
    await click(sheetRow.x, sheetRow.y)
    const daedalusCard = '.pt-card[title^="Daedalus"]'
    const cardInView = await wait(`const card = document.querySelector('${daedalusCard}');
      if (!card) return false;
      const r = card.getBoundingClientRect();
      return r.width > 10 && card.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));`)
    if (!cardInView) throw new Error('未配 AI 对照：没找到能点的 Daedalus 卡')
    const teammate = await center(daedalusCard)
    await click(teammate.x, teammate.y)
    if (!await wait(`return !!document.querySelector('.pt-ctools button')`)) throw new Error('未配 AI 对照：打开图纸后选卡没有工具条')
    const talkAction = await center('.pt-ctools button')
    await click(talkAction.x, talkAction.y)
    check('未配 AI 对照：推送前面板可写，纸条可打开对话', await wait(`return !!document.querySelector('.pt-pin textarea') && [...document.querySelectorAll('.pt-note button')].some(b=>b.textContent==='跟它说话')`))
    await ev(`
      const client = window.__previewClient;
      const id = (await client.listSheets())[0].id;
      const view = await client.getSheet(id);
      const line = ${JSON.stringify(refusedLine)};
      window.originalPreviewSheet = view;
      window.setPreviewSheet({ ...view, sheet: { ...view.sheet, status: 'needs-you', assembling: true },
        statusLine: line, standingNotice: { reason: 'birth-refused', message: line, whatYouCanDo: ${JSON.stringify(refusedHint)} }, canRun: false,
        nodes: view.nodes.map(n => ({ ...n, can: { ...n.can, talk: false }, badge: n.kind === 'captain'
          ? { state: 'needs-you', label: '需要你', note: line }
          : { state: 'idle', label: '空闲', note: '等队伍用上 AI，它再接活' } })) });
      return true;
    `)
    check('未配 AI：面板打开时底栏整句露出', await wait(bottomVisible))
    check('未配 AI：已打开的面板隐藏输入和开场提示，已有纸条保留且不提供说话', await ev(`
      return !!document.querySelector('.pt-panel') && !document.querySelector('.pt-pin textarea, .pt-panel .pt-empty') &&
        !!document.querySelector('.pt-note') && ![...document.querySelectorAll('.pt-note button')].some(b=>b.textContent==='跟它说话');
    `))
    await shot('10b-no-ai-status-with-panel')
    const closePanel = await center('.pt-ph .x')
    await click(closePanel.x, closePanel.y)
    check('未配 AI：页头下有两句整话，无关闭按钮，画布和底栏各占一行', await wait(`
      const n = document.querySelector('.pt-notice');
      if (!n) return false;
      const rect = n.getBoundingClientRect();
      const head = document.querySelector('.pt-head').getBoundingClientRect();
      const canvas = document.querySelector('.pt-canvas').getBoundingClientRect();
      return rect.top === head.bottom && rect.bottom === canvas.top && n.querySelector('p')?.textContent === ${JSON.stringify(refusedLine)} &&
        n.querySelector('p+p')?.textContent === ${JSON.stringify(refusedHint)} && !n.querySelector('button');
    `) && await ev(bottomVisible))
    const blank = await ev(`const r = document.querySelector('.pt-canvas').getBoundingClientRect(); return { x: r.left + 12, y: r.bottom - 12 };`)
    await click(blank.x, blank.y)
    await shot('10a-no-ai-notice')
    const unavailable = await center('.pt-card[title^="Prometheus"]')
    await click(unavailable.x, unavailable.y)
    check('未配 AI：真鼠标选中队员，有蓝边与外圈，没有工具条、更多、批注框或对话面板', await wait(`
      const card = document.querySelector('.pt-card.sel[title^="Prometheus"]');
      return card && getComputedStyle(card).boxShadow !== 'none' &&
        !document.querySelector('.pt-ctools, .pt-menu, .pt-pop, .pt-panel');
    `))
    await shot('10c-no-ai-selected')
    const problem = '「Prometheus」遇到一个问题：连不上 AI'
    await ev(`
      const view = window.originalPreviewSheet;
      const message = ${JSON.stringify(problem)};
      window.setPreviewSheet({ ...view, sheet: { ...view.sheet, status: 'needs-you' },
        statusLine: message, standingNotice: { reason: 'node-problem', message } });
      return true;
    `)
    check('常驻说明只有正文时只画一行', await wait(`
      const lines = document.querySelectorAll('.pt-notice p');
      return lines.length === 1 && lines[0].textContent === ${JSON.stringify(problem)};
    `))
    await ev(`window.setPreviewSheet({ ...window.originalPreviewSheet, sheet: { ...window.originalPreviewSheet.sheet, status: 'needs-you' } }); return true;`)
    check('旧投影无说明字段：说明收起、不留空行，普通「需要你」可照常写批注', await wait(`
      const head = document.querySelector('.pt-head')?.getBoundingClientRect();
      const canvas = document.querySelector('.pt-canvas')?.getBoundingClientRect();
      return head && canvas && head.bottom === canvas.top && !document.querySelector('.pt-notice') &&
        [...document.querySelectorAll('.pt-ctools button')].some(b => b.textContent === '写批注');
    `))
  } catch (e) {
    if (!(e instanceof Done)) check('脚本执行', false, e instanceof Error ? e.message : String(e))
  }
  ws.close()
  try { proc.kill() } catch (_) { /* 已退出 */ }
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (_) { /* 被占着就留着 */ }
  await sleep(300)
  const fail = results.filter((r) => !r.ok).length
  const pass = fail === 0 && errors.length === 0
  console.log(`RESULT[${tag}]: ${pass ? 'PASS' : 'FAIL'} · ${results.length - fail}/${results.length} 项通过`)
  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.ok ? '' : '  ← ' + r.info.slice(0, 160)))
  if (errors.length) console.log('页面报错:\n' + errors.join('\n'))
  console.log(`截图在 ${OUT}`)
  return pass
}

/** “这一段测完了”的信号：down 模式只跑前半段，用它跳过后半段，不算失败。 */
class Done extends Error {}

let all = true
for (const t of THEMES) all = (await runTheme(t, CHROME)) && all
// 正式界面包读不到后台：连不上、读取报错各一遍，深色也看一遍；再加一遍后台一直不应答
for (const [t, d] of /** @type {[Theme, 'reject' | '503' | 'hang'][]} */ ([['light', 'reject'], ['light', '503'], ['dark', 'reject'], ['light', 'hang']])) all = (await runTheme(t, CHROME, d)) && all
stopPreview()
process.exit(all ? 0 : 1)
