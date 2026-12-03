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
const PORT = Number(process.env.PORT || 5181)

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
const preview = spawn(process.execPath, [path.join(here, 'preview.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] })
let previewUp = false
// 预览台的话留一份：它退出时说的原因（比如找不到 docs/design/设计语言-样式册.html）要原样带给跑验证的人，不能吞掉
let previewSaid = ''
preview.stdout.on('data', (d) => { const s = String(d); previewSaid += s; if (s.includes('preview:')) previewUp = true })
preview.stderr.on('data', (d) => { previewSaid += String(d) })
/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 50 && !previewUp; i++) await sleep(100)
if (!previewUp) { console.error('预览台没起来' + (previewSaid ? '。预览台说：\n' + previewSaid.trim() : '')); preview.kill(); process.exit(2) }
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
  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${PORT}/?theme=${theme}${down ? `&backend=${down}` : ''}` })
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
    check('左侧栏入口显示“万神殿”', !!nav && await ev(`return document.querySelector('#entries button')?.textContent==='万神殿'`))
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
        check('还在读：总目录没有数字、不说“一切正常”、不画母体和卡片', !/一切正常|共 \d|\d+ 张|件事|继承|位队员/.test(tocH) && await ev(`return !document.querySelector('.pt-toc .pt-mother') && !document.querySelector('.pt-cardrow')`), tocH)
        const stH = await text('.pt-status')
        check('还在读：底栏说“正在读图册…”，不说“一切正常”、没有数字', /正在读图册/.test(stH) && !/一切正常|\d/.test(stH), stH)
        check('还在读：没失败就没有“再试一次”', await ev(`return !document.querySelector('.pt-status-retry')`))
        await shot('43-backend-hang')
        throw new Done()
      }
      check('没读到：总目录说“没读到图册”', await wait(`return /没读到图册/.test(document.querySelector('.pt-toc')?.textContent||'')`, 6000), await text('.pt-toc'))
      const toc = await text('.pt-toc')
      check('没读到：总目录不写“一切正常”、不写“共 0 张”、不写默认圈数', !/一切正常|共 0 张|继承/.test(toc), toc)
      check('没读到：母体那条不画（没有数字可写）', await ev(`return !document.querySelector('.pt-toc .pt-mother')`))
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
    // 演示数据里只有一张图纸、它自己不是母体：母体那条以前是写死画的（“继承 3 个圈”），现在只画后台真给的
    check('先落在总目录：一张图纸卡片（演示数据没有母体，所以不画母体那条）', await wait(`return !document.querySelector('.pt-toc .pt-mother') && document.querySelectorAll('.pt-cardrow').length===1`, 6000), 'rows=' + await ev(`return document.querySelectorAll('.pt-cardrow').length`))
    check('读到了：卡片上的圈数是后台给的（演示图纸继承 3 个圈，是真的）', await ev(`return (document.querySelector('.pt-cardrow')?.textContent||'').includes('继承 3 个圈')`))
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
