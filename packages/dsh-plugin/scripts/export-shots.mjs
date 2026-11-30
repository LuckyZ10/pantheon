/**
 * 给导出的单文件截图 + 自检：用无头 Chromium 打开那个 HTML 文件，像人一样看一遍、点一遍。
 *
 * 和 scripts/verify.mjs 的分工：那个验预览台（开发时用），这个验“用户拿到手的那个文件”。
 * 它验什么：
 *   浅色 / 深色 × 图纸 / 总目录 四张截图；图纸页有七张卡片、三个继承的圈、队长的框、六根连线；
 *   深色的底真是深色（读真实颜色，不信网址参数）；左下角“这份预览”的两个开关真的管用；
 *   用产品自己的按钮翻页不会被拽回去；页面不报错、没有禁用词。
 * 每张图**必须亲眼看**：检查全过不等于做对。
 *
 * 用法：node scripts/export-shots.mjs [--html <文件>] [--out <目录>] [--chrome <路径>]
 *   不给 --out 就写到系统临时目录的 pantheon-export/ 下
 *   CHROME 环境变量或 --chrome：Chromium / Edge 的可执行文件路径（不给就自己找常见的几处）
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { designDir, PREVIEW_NAME } from './design-dir.mjs'

// ---------- 参数 ----------
const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const HTML = path.resolve(flag('--html') || process.env.PANTHEON_HTML || path.join(designDir(), PREVIEW_NAME))
const OUT = path.resolve(flag('--out') || path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'pantheon-export'))
if (!fs.existsSync(HTML)) { console.error(`找不到文件：${HTML}\n先跑 node scripts/export-preview.mjs`); process.exit(2) }
fs.mkdirSync(OUT, { recursive: true })

function findChrome() {
  const cands = [flag('--chrome'), process.env.CHROME, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright')].filter(Boolean)
  for (const c of cands.slice(0, 2)) if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c
  const pw = cands[2]   // playwright 缓存里的 chromium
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

// ---------- 起一个无头浏览器，走调试口（和 verify.mjs 同一套办法） ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const profile = path.join(OUT, `profile-${Date.now()}`)
const proc = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--window-size=1600,1000', '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
let wsUrl = ''
const scan = (d) => { const s = d.toString(); const i = s.indexOf('ws://'); if (i >= 0 && !wsUrl) wsUrl = s.slice(i).trim().split(/\s+/)[0] }
proc.stderr.on('data', scan); proc.stdout.on('data', scan)
for (let i = 0; i < 100 && !wsUrl; i++) await sleep(100)
if (!wsUrl) { console.error('浏览器没开出调试口'); try { proc.kill() } catch (_) { /* 已退出 */ } process.exit(2) }
const ws = new WebSocket(wsUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })

let idc = 0
const pending = new Map()
const pages = new Map()   // sessionId → 这一页的报错 / 请求 / 加载完成时刻
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return }
  const pg = pages.get(m.sessionId)
  if (!pg) return
  if (m.method === 'Page.loadEventFired') pg.loaded = true
  else if (m.method === 'Network.requestWillBeSent') pg.requests.push(m.params.request.url)
  else if (m.method === 'Runtime.exceptionThrown') pg.errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 300))
  else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) pg.errors.push('console.error: ' + (m.params.args || []).map((a) => a.value ?? a.description).join(' ').slice(0, 300))
  else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') pg.errors.push('log: ' + m.params.entry.text.slice(0, 200))
})
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++idc; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })) })

/** 开一页。先开空白页、挂上监听再导航：加载时的报错和请求才收得到 */
async function open(url) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const state = { errors: [], requests: [], loaded: false }
  pages.set(sessionId, state)
  await send('Runtime.enable', {}, sessionId); await send('Log.enable', {}, sessionId); await send('Page.enable', {}, sessionId); await send('Network.enable', {}, sessionId)
  const ev = async (expr) => {
    const body = /\breturn\b/.test(expr) ? expr : 'return (' + expr + ');'
    const r = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', awaitPromise: true, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
    return r.result && r.result.value
  }
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sessionId)
  const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y) }
  const center = (sel) => ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
  const wait = async (expr, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { try { if (await ev(expr)) return true } catch (_) { /* 页面还在变 */ } await sleep(100) } return false }
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }, sessionId); fs.writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64')) }
  // “加载完成那一刻”：不再等任何东西，和无头浏览器 --screenshot 的拍法一样
  const atLoad = async (ms = 12000) => { for (let i = 0; i < ms / 50 && !state.loaded; i++) await sleep(50); return state.loaded }
  await send('Page.navigate', { url }, sessionId)
  const close = async () => { pages.delete(sessionId); try { await send('Target.closeTarget', { targetId }) } catch (_) { /* 已经关了 */ } return state }
  return { ev, click, center, wait, shot, atLoad, close }
}

// ---------- 自检 ----------
const BASE = pathToFileURL(HTML).href
const results = []
const check = (name, ok, info = '') => { results.push({ name, ok: !!ok }); if (!ok) console.log('FAIL:', name, String(info).slice(0, 200)) }
const info = (msg) => console.log('  · ' + msg)
const isDark = (c) => /^rgb\((\d{1,2}), (\d{1,2}), (\d{1,2})\)$/.test(c)
const url = (theme, page) => BASE + (theme === 'dark' ? '?theme=dark' : '') + (page === 'toc' ? '#toc' : '')
const count = (p, sel) => p.ev(`return document.querySelectorAll(${JSON.stringify(sel)}).length`)
const on = (p, sel) => p.ev(`const b=document.querySelector(${JSON.stringify(sel)});return !!b&&b.classList.contains('on')`)
// 零术语（词表和 verify.mjs 同一份）
const banned = ['节点', 'agent', '数据流', '报错', 'error', '执行', 'json', '智能体', 'bot', '域', 'api', '接口', 'token', '模型', 'prompt', '调试', '部署']
const bannedHits = async (p) => { const text = (await p.ev(`return document.body.innerText`)).toLowerCase(); return banned.filter((w) => text.includes(w)) }
const noErrors = (name, st) => check(`${name}：页面不报错`, st.errors.length === 0, st.errors.join(' | '))
const onlySelf = (name, st) => check(`${name}：只发了 ${st.requests.length} 个请求，就是这个文件自己（不连任何东西）`, st.requests.length === 1 && st.requests[0].split('#')[0].split('?')[0] === BASE, st.requests.join(' , '))

try {
  // —— 四张图：浅 / 深 × 图纸 / 总目录 ——
  for (const theme of ['light', 'dark']) for (const page of ['sheet', 'toc']) {
    const t = `${theme === 'dark' ? '深色' : '浅色'} · ${page === 'toc' ? '总目录' : '图纸'}`
    const p = await open(url(theme, page))
    let st
    try {
      if (page === 'sheet') {
        check(`${t}：七位神的卡片`, await p.wait(`return document.querySelectorAll('.pt-card').length===7`, 12000), 'cards=' + await count(p, '.pt-card'))
        check(`${t}：三个继承的圈 + 队长的框`, (await count(p, '.pt-zone.inherited')) === 3 && (await count(p, '.pt-zone.captain')) === 1, `inherited=${await count(p, '.pt-zone.inherited')} captain=${await count(p, '.pt-zone.captain')}`)
        check(`${t}：六根连线`, (await count(p, '.pt-edge')) === 6, 'edges=' + await count(p, '.pt-edge'))
        check(`${t}：底部状态栏说的是这张图纸`, /位队员/.test(await p.ev(`return document.querySelector('.pt-status')&&document.querySelector('.pt-status').textContent`)))
      } else {
        check(`${t}：母体一条 + 一张图纸卡片`, await p.wait(`return !!document.querySelector('.pt-toc .pt-mother') && document.querySelectorAll('.pt-cardrow').length===1`, 12000), 'rows=' + await count(p, '.pt-cardrow'))
        check(`${t}：总目录上没有队员卡片`, (await count(p, '.pt-card')) === 0)
      }
      // 主题读真实颜色，不信网址参数
      const bg = await p.ev(`return getComputedStyle(document.body).backgroundColor`)
      check(`${t}：${theme === 'dark' ? '底是深色' : '底是白色'}`, theme === 'dark' ? isDark(bg) : bg === 'rgb(255, 255, 255)', bg)
      check(`${t}：左下角两个开关亮在对的位置`, (await on(p, `#pv-theme button[data-v="${theme}"]`)) && (await on(p, `#pv-page button[data-v="${page}"]`)))
      check(`${t}：网址说得对`, (await p.ev(`return location.hash`)) === (page === 'toc' ? '#toc' : '#sheet') && (await p.ev(`return /[?&]theme=dark/.test(location.search)`)) === (theme === 'dark'))
      check(`${t}：页签标题是「万神殿 · 图册预览」`, (await p.ev(`return document.title`)) === '万神殿 · 图册预览', await p.ev(`return document.title`))
      const hits = await bannedHits(p)
      check(`${t}：页面上没有禁用词`, hits.length === 0, '出现：' + hits.join('、'))
      await sleep(600)
      await p.shot(`图册预览-${page === 'toc' ? '总目录-' : ''}${theme === 'dark' ? '深色' : '浅色'}.png`)
    } finally { st = await p.close() }
    noErrors(t, st); onlySelf(t, st)
  }

  // —— 像人一样点一遍：“加载完成”那一刻有没有卡片、两个开关管不管用、产品的按钮会不会被拽回去 ——
  {
    const p = await open(BASE)
    let st
    try {
      check('“加载完成”那一刻：七张卡片已经在了（无头浏览器一加载完就截图也拍得到）', await p.atLoad() && (await count(p, '.pt-card')) === 7, 'cards=' + await count(p, '.pt-card'))
      await p.shot('图册预览-刚加载完.png')
      check('双击打开：直接落在图纸页，七位神在', await p.wait(`return document.querySelectorAll('.pt-card').length===7`, 12000))
      let c = await p.center('#pv-theme button[data-v="dark"]')
      check('左下角有“深色”按钮', !!c)
      await p.click(c.x, c.y)
      check('点“深色”：整页真的变深了', await p.wait(`return document.body.hasAttribute('data-ds-dark-theme')`, 3000) && isDark(await p.ev(`return getComputedStyle(document.body).backgroundColor`)), await p.ev(`return getComputedStyle(document.body).backgroundColor`))
      check('卡片也跟着变深了', isDark(await p.ev(`return getComputedStyle(document.querySelector('.pt-card')).backgroundColor`)), await p.ev(`return getComputedStyle(document.querySelector('.pt-card')).backgroundColor`))
      info('点“深色”后网址的问号部分：' + JSON.stringify(await p.ev(`return location.search`)) + '（本地文件不让改网址就是空的，不影响使用）')
      c = await p.center('#pv-theme button[data-v="light"]'); await p.click(c.x, c.y)
      check('点回“浅色”：底回白', await p.wait(`return !document.body.hasAttribute('data-ds-dark-theme')`, 3000) && (await p.ev(`return getComputedStyle(document.body).backgroundColor`)) === 'rgb(255, 255, 255)')

      c = await p.center('#pv-page button[data-v="toc"]'); await p.click(c.x, c.y)
      check('点“总目录”：翻到总目录', await p.wait(`return !!document.querySelector('.pt-toc') && !document.querySelector('.pt-card')`, 5000))
      check('网址跟着变成 #toc', (await p.ev(`return location.hash`)) === '#toc')
      c = await p.center('.pt-cardrow'); await p.click(c.x, c.y)
      check('点总目录里的图纸卡片：回到图纸', await p.wait(`return document.querySelectorAll('.pt-card').length===7`, 6000))
      check('左下角“图纸”自己亮了（用产品的按钮翻页，开关跟着动）', await p.wait(`return !!document.querySelector('#pv-page button[data-v="sheet"].on')`, 2000))
      c = await p.center('.pt-head .pt-tocbtn'); await p.click(c.x, c.y)
      check('点产品自己的“☰ 总目录”：停在总目录', await p.wait(`return !!document.querySelector('.pt-toc') && !document.querySelector('.pt-card')`, 4000))
      await sleep(1000)
      check('过一秒还停在总目录（没被拽回图纸）', await p.ev(`return !!document.querySelector('.pt-toc') && !document.querySelector('.pt-card')`))
      check('左下角“总目录”自己亮了', await on(p, '#pv-page button[data-v="toc"]'))
      await p.ev(`location.hash='#sheet';return true`)
      check('网址改成 #sheet：翻回图纸', await p.wait(`return document.querySelectorAll('.pt-card').length===7`, 6000))
    } finally { st = await p.close() }
    noErrors('点一遍', st); onlySelf('点一遍', st)
  }
} catch (e) {
  check('脚本执行', false, e.message || e)
}

try { proc.kill() } catch (_) { /* 已退出 */ }
try { fs.rmSync(profile, { recursive: true, force: true }) } catch (_) { /* 被占着就留着 */ }
await sleep(300)
const fail = results.filter((r) => !r.ok).length
console.log(`RESULT: ${fail === 0 ? 'PASS' : 'FAIL'} · ${results.length - fail}/${results.length} 项通过`)
for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name)
console.log(`文件：${HTML}\n截图在 ${OUT}`)
process.exit(fail === 0 ? 0 : 1)
