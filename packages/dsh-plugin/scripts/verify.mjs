/**
 * 界面壳的自动验证：在真浏览器里把它点一遍。
 *
 * 它做什么：起预览台（scripts/preview.mjs）→ 用无头 Chromium 加载 → 走真实鼠标键盘事件：
 *   总目录 → 翻到图纸 → 看七位神 / 三个继承圈 / 队长的框 / 六根连线 → 点卡片 → 跟它说话 →
 *   写批注（待改 → 在改 → 已改）→ 断开一根线（留缺口、攒活）→ 接回 → 等推送让状态变 →
 *   回总目录 → 扫一遍页面有没有禁用词。
 * 每一步截一张图到 --out，**必须亲眼看**：测试全过不等于做对（浅色深色各看）。
 *
 * 用法：node scripts/verify.mjs [--theme light|dark|both] [--out <目录>] [--keep]
 *   CHROME 环境变量或 --chrome：Chromium / Edge 的可执行文件路径（不给就自己找常见的几处）
 *   --keep：跑完不关预览台（留着人眼看）
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const pkgDir = path.join(here, '..')

// ---------- 参数 ----------
const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const THEMES = flag('--theme') === 'dark' ? ['dark'] : flag('--theme') === 'light' ? ['light'] : ['light', 'dark']
// 截图默认写到系统临时目录，不落在仓库里（要留着看就自己 --out 指一个）
const OUT = path.resolve(flag('--out') || path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'pantheon-verify'))
const KEEP = argv.includes('--keep')
const PORT = Number(process.env.PORT || 5181)

function findChrome() {
  const cands = [
    flag('--chrome'), process.env.CHROME,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright'),
  ].filter(Boolean)
  for (const c of cands.slice(0, 2)) if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c
  // playwright 缓存里的 chromium
  const pw = cands[2]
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
const preview = spawn(process.execPath, [path.join(here, 'preview.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] })
let previewUp = false
preview.stdout.on('data', (d) => { if (String(d).includes('preview:')) previewUp = true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 50 && !previewUp; i++) await sleep(100)
if (!previewUp) { console.error('预览台没起来'); preview.kill(); process.exit(2) }
const stopPreview = () => { if (!KEEP) { try { preview.kill() } catch (_) { /* 已退出 */ } } }

// ---------- 一个主题跑一遍 ----------
async function runTheme(theme) {
  const profile = path.join(OUT, `profile-${theme}-${Date.now()}`)
  const proc = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--window-size=1440,900', '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let wsUrl = ''
  const scan = (d) => { if (!wsUrl) { const s = d.toString(); const i = s.indexOf('ws://'); if (i >= 0) wsUrl = s.slice(i).trim().split(/\s+/)[0] } }
  proc.stderr.on('data', scan); proc.stdout.on('data', scan)
  const results = [], errors = []
  const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info: String(info) }); if (!ok) console.log('FAIL:', name, String(info)) }
  let ws, sid, idc = 0
  const pending = new Map()
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++idc; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })) })
  const ev = async (expr) => {
    const body = /\breturn\b/.test(expr) ? expr : 'return (' + expr + ');'
    const r = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', awaitPromise: true, returnByValue: true }, sid)
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
    return r.result && r.result.value
  }
  const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sid)
  const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y) }
  const type = async (text) => { for (const ch of text) { await send('Input.insertText', { text: ch }, sid); await sleep(15) } }
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }, sid); fs.writeFileSync(path.join(OUT, `${name}-${theme}.png`), Buffer.from(s.data, 'base64')) }
  const center = (sel) => ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
  const wait = async (expr, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { try { if (await ev(expr)) return true } catch (_) { /* 页面还在变 */ } await sleep(100) } return false }

  for (let i = 0; i < 100 && !wsUrl; i++) await sleep(100)
  ws = new WebSocket(wsUrl)
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result) }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 300))
    else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) errors.push('console.error: ' + (m.params.args || []).map((a) => a.value ?? a.description).join(' ').slice(0, 300))
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text.slice(0, 200))
  })
  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${PORT}/?theme=${theme}` })
  sid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
  await send('Runtime.enable', {}, sid); await send('Log.enable', {}, sid); await send('Page.enable', {}, sid)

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
    check('先落在总目录：母体一条 + 一张图纸卡片', await wait(`return !!document.querySelector('.pt-toc .pt-mother') && document.querySelectorAll('.pt-cardrow').length===1`, 6000), 'rows=' + await ev(`return document.querySelectorAll('.pt-cardrow').length`))
    check('卡片上写着“7 位队员”和状态', await ev(`const r=document.querySelector('.pt-cardrow');return r&&r.textContent.includes('7 位队员')`))
    await shot('01-toc')

    // 点图纸卡片 → 翻到图纸
    const row = await center('.pt-cardrow')
    await click(row.x, row.y)
    check('翻到图纸：七位神', await wait(`return document.querySelectorAll('.pt-card').length===7`, 10000), 'cards=' + await ev(`return document.querySelectorAll('.pt-card').length`))
    check('三个继承的圈 + 队长的框', await ev(`return document.querySelectorAll('.pt-zone.inherited').length===3 && document.querySelectorAll('.pt-zone.captain').length===1`), 'zones=' + await ev(`return [...document.querySelectorAll('.pt-zone')].map(z=>z.className).join('|')`))
    check('六根连线', await ev(`return document.querySelectorAll('.pt-edge').length===6`), 'edges=' + await ev(`return document.querySelectorAll('.pt-edge').length`))
    check('底部状态栏说的是这张图纸', await ev(`return document.querySelector('.pt-status')&&/位队员/.test(document.querySelector('.pt-status').textContent)`), await ev(`return document.querySelector('.pt-status')&&document.querySelector('.pt-status').textContent`))
    check('Hermes 是队长的框', await ev(`return document.querySelector('.pt-zone.captain .pt-tag')&&document.querySelector('.pt-zone.captain .pt-tag').textContent.includes('万神殿')`))
    await sleep(600)
    await shot('02-sheet')

    // 点 Daedalus 卡片 → 小工具条 → 跟它说话
    const d = await center('.pt-card[title^="Daedalus"]')
    check('找到 Daedalus 的卡片', !!d)
    await click(d.x, d.y)
    check('卡片上方浮出三个动作', await wait(`return !!document.querySelector('.pt-ctools')`))
    await shot('03-selected')
    const talk = await center('.pt-ctools button')
    await click(talk.x, talk.y)
    check('右边对话面板打开', await wait(`return !!document.querySelector('.pt-panel .pt-ph .nm') && document.querySelector('.pt-panel .pt-ph .nm').textContent==='Daedalus'`))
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
    const submit = await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='贴上去');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    await click(submit.x, submit.y)
    check('批注纸条钉在图上', await wait(`return !!document.querySelector('.pt-note')`, 4000))
    check('状态先是“待改”', (await ev(`return document.querySelector('.pt-note .st')&&document.querySelector('.pt-note .st').textContent`)) === '待改')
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

    // 回总目录
    const toc = await center('.pt-head .pt-tocbtn'); await click(toc.x, toc.y)
    check('回到总目录', await wait(`return !!document.querySelector('.pt-toc') && !document.querySelector('.pt-card')`, 4000))

    // 零术语
    const banned = ['节点', 'agent', '数据流', '报错', 'error', '执行', 'json', '智能体', 'bot', '域', 'api', '接口', 'token', '模型', 'prompt', '调试', '部署']
    const text = (await ev(`return document.body.innerText`)).toLowerCase()
    const hits = banned.filter((w) => text.includes(w))
    check('页面上没有禁用词', hits.length === 0, hits.join(','))
  } catch (e) {
    check('脚本执行', false, e.message || e)
  }
  try { proc.kill() } catch (_) { /* 已退出 */ }
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (_) { /* 被占着就留着 */ }
  await sleep(300)
  const fail = results.filter((r) => !r.ok).length
  const pass = fail === 0 && errors.length === 0
  console.log(`RESULT[${theme}]: ${pass ? 'PASS' : 'FAIL'} · ${results.length - fail}/${results.length} 项通过`)
  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.ok ? '' : '  ← ' + r.info.slice(0, 160)))
  if (errors.length) console.log('页面报错:\n' + errors.join('\n'))
  console.log(`截图在 ${OUT}`)
  return pass
}

let all = true
for (const t of THEMES) all = (await runTheme(t)) && all
stopPreview()
process.exit(all ? 0 : 1)
