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
// 端口让系统挑（PORT=0），从它报的地址里读：写死端口的话，上一轮跑完留下的连接会让这一轮绑不上
const preview = spawn(process.execPath, [path.join(here, 'preview.mjs')], { env: { ...process.env, PORT: process.env.PORT || '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
let PORT = 0
let previewUp = false
preview.stdout.on('data', (d) => { const m = String(d).match(/preview: http:\/\/127\.0\.0\.1:(\d+)\//); if (m) { PORT = Number(m[1]); previewUp = true } })
// 预览台的报错要透出来：它的错误输出接了管子却没人读的话，起不来时只会看到“没起来”，看不到为什么
preview.stderr.on('data', (d) => process.stderr.write('[预览台] ' + d))
preview.on('exit', (code) => { if (!previewUp) process.stderr.write(`[预览台] 没起来就退出了（code=${code}）\n`) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// 预览台启动时要现场打一份 jsx-runtime，冷启动偶尔超过 5 秒；给足 15 秒，别把“慢”误判成“没起来”
for (let i = 0; i < 150 && !previewUp; i++) await sleep(100)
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
  const capture = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }, sid); fs.writeFileSync(path.join(OUT, `${name}-${theme}.png`), Buffer.from(s.data, 'base64')) }
  // 用词表第八节的禁用词：每拍一张图，就把图纸和面板扫一遍（Athena 走查 W54：原来只在总目录扫，图纸和面板是漏网处）。
  // “大模型管理”“画布”“工具箱”是用户在 A10 亲自定的圈名，不替换——扫之前先摘出去。
  // 短的英文词按整词比，免得“daedalus”这种名字里碰巧带两个字母就算撞上
  const BANNED = ['节点', 'agent', '智能体', 'bot', '数据流', '数据', '参数', 'payload', '输入', '输出', '域', '赋能', '超图', '超边', '能力叠加', '配置', 'system prompt', '提示词', 'prompt', '模型', 'llm', '档位', 'token', '上下文', '工具', '插件', 'api', '接口', 'mcp', '集成', '运行', '执行', '磨合', '协商', 'negotiate', '预算', 'budget', '报错', '异常', '错误', 'error', '失败', '超时', '日志', 'log', 'trace', '堆栈', '调试', 'debug', '部署', '发布', 'deploy', 'release', '回滚', '快照', '版本号', '触发器', '分支', '循环', '路由', '拓扑', 'dag', '依赖', '工作流', 'workflow', '编排', 'pipeline', '租户', '工作区', '运行时', 'runtime', 'schema', 'json', '变量', '函数', '确认', '提交', '确定']
  const wordScan = async (where) => {
    const text = (await ev(`const m=document.getElementById('main'),b=document.getElementById('bottom');return ((m&&m.innerText)||'')+'\\n'+((b&&b.innerText)||'')`)).toLowerCase().replace(/大模型管理|工具箱|画布/g, '')
    const hits = BANNED.filter((w) => (/^[a-z ]+$/.test(w) ? new RegExp(`(^|[^a-z])${w}($|[^a-z])`).test(text) : text.includes(w)))
    check('没有禁用词 · ' + where, hits.length === 0, hits.join(','))
  }
  const shot = async (name) => { await capture(name); await wordScan(name) }
  const center = (sel) => ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
  // 点一块空白（取消选中）：点画布最左边往里 12 像素。图纸四周留着空，这个位置永远是空的；写死屏幕坐标会点到卡片
  const clickBlank = async () => { const p = await ev(`const c=document.querySelector('.pt-canvas').getBoundingClientRect();return {x:c.left+12,y:c.top+c.height/2}`); await click(p.x, p.y) }
  // 关对话面板，并等视野停稳：面板一关画布变宽，图纸会动画着挪回去（220 毫秒），这时候量坐标会量到半路上的
  const closePanel = async () => { const x = await center('.pt-ph .x'); if (x) await click(x.x, x.y); await sleep(400) }
  // 一类东西压住了哪些卡片、名牌（Athena 走查 W54：“批注挡人”“断线标签挡卡片”）。空串 = 谁都没压
  const covers = (sel) => ev(`const hit=(a,b)=>a.left<b.right-1.5&&a.right>b.left+1.5&&a.top<b.bottom-1.5&&a.bottom>b.top+1.5;return [...document.querySelectorAll(${JSON.stringify(sel)})].flatMap(e=>{const r=e.getBoundingClientRect();return [...document.querySelectorAll('.pt-card, .pt-tag')].filter(o=>hit(r,o.getBoundingClientRect())).map(o=>(o.classList.contains('pt-card')?'卡片 ':'名牌 ')+(o.querySelector('.nm')?o.querySelector('.nm').textContent:o.textContent))}).join(',')`)
  // 哪些元素露在画布外（“打开面板后图纸右侧被截”——Athena 走查 W54）。空串 = 都在画布里
  const outsideCanvas = (sel) => ev(`const c=document.querySelector('.pt-canvas').getBoundingClientRect();return [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.left<c.left-1||r.right>c.right+1||r.top<c.top-1||r.bottom>c.bottom+1)}).map(e=>e.className.split(' ')[1]||e.className).join(',')`)
  // 圈的嵌套对不对：里层整块在外层里面；空串 = 都对
  const nesting = () => ev(`const z=[...document.querySelectorAll('.pt-zone')];const by=(c)=>z.filter(e=>e.classList.contains(c));const ih=[...document.querySelectorAll('.pt-zone.inherited')];const cap=document.querySelector('.pt-zone.captain');const inside=(a,b)=>{const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return x.left>=y.left-1&&x.right<=y.right+1&&x.top>=y.top-1&&x.bottom<=y.bottom+1};const bad=[];if(!inside(cap,ih[2]))bad.push('队长的框没套在最里层的继承圈里');if(!inside(ih[2],ih[1])||!inside(ih[1],ih[0]))bad.push('三个继承圈没有一层套一层');for(const c of document.querySelectorAll('.pt-card')){if(!inside(c,ih[0]))bad.push(c.querySelector('.nm').textContent+' 在继承圈外')}return bad.join(',')`)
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
    // —— Athena 走查 W54：圈和它说的话要一致、图纸不能被截 ——
    await sleep(400)
    let bad = await nesting()
    check('三个继承圈把七位队员都包住，各层框线一层套一层', bad === '', bad)
    bad = await outsideCanvas('.pt-card, .pt-zone, .pt-ztag .pt-tag')
    check('整张图纸（卡片、圈、名牌）都在画布里', bad === '', bad)
    check('队长的框认得出是谁的：名牌写“队长 · Hermes”', await ev(`const t=document.querySelector('.pt-ztag.captain .pt-tag');return !!t&&t.textContent.includes('队长')&&t.textContent.includes('Hermes')&&t.textContent.includes('6 位队员')`), await ev(`return document.querySelector('.pt-ztag.captain .pt-tag')&&document.querySelector('.pt-ztag.captain .pt-tag').textContent`))
    check('继承圈的名牌人数跟着名牌的字色走（不是深底深灰字）', await ev(`const z=document.querySelector('.pt-ztag.inherited .pt-zc'),t=document.querySelector('.pt-ztag.inherited .pt-tag');return !!z&&getComputedStyle(z).color===getComputedStyle(t).color`))
    // 量实际尺寸，不信肉眼：名字没被省略、职责没被截掉（Athena 走查 W54：“让队员名、状态和一句职责都能读懂”）
    check('七位队员的名字和职责都没被截断', await ev(`return [...document.querySelectorAll('.pt-card')].every(c=>{const n=c.querySelector('.nm'),j=c.querySelector('.jb');return n.scrollWidth<=n.clientWidth+1&&j.scrollHeight<=j.clientHeight+1})`), await ev(`return [...document.querySelectorAll('.pt-card')].filter(c=>{const n=c.querySelector('.nm'),j=c.querySelector('.jb');return n.scrollWidth>n.clientWidth+1||j.scrollHeight>j.clientHeight+1}).map(c=>c.querySelector('.nm').textContent).join(',')`))
    await sleep(600)
    await shot('02-sheet')
    // 圈的名牌是入口：点队长框的名牌 → 和队长说话（原型 c5；Athena 走查 W54：原来点了没动作）
    check('继承圈的名牌不是按钮（没有圈主，不做成能点的样子）', await ev(`return [...document.querySelectorAll('.pt-ztag.inherited .pt-tag')].every(t=>t.tagName==='DIV')`))
    const tagH = await center('.pt-ztag.captain .pt-tag')
    check('名牌最中间那一眼就是名牌自己（没被连线、卡片盖住）', await ev(`const e=document.querySelector('.pt-ztag.captain .pt-tag');const r=e.getBoundingClientRect();const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!h&&h.closest('.pt-tag')===e`), await ev(`const e=document.querySelector('.pt-ztag.captain .pt-tag');const r=e.getBoundingClientRect();const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return h&&(h.tagName+'.'+h.className)`))
    await click(tagH.x, tagH.y)
    check('点队长框的名牌：打开和 Hermes 的对话', await wait(`return !!document.querySelector('.pt-panel .pt-ph .nm') && document.querySelector('.pt-panel .pt-ph .nm').textContent==='Hermes'`, 4000))
    await closePanel()
    bad = await outsideCanvas('.pt-card, .pt-zone, .pt-ztag .pt-tag')
    check('面板关掉后，图纸整个回到眼前', bad === '', bad)

    // 点 Daedalus 卡片 → 小工具条 → 跟它说话
    const d = await center('.pt-card[title^="Daedalus"]')
    check('找到 Daedalus 的卡片', !!d)
    await click(d.x, d.y)
    check('卡片上方浮出三个动作', await wait(`return !!document.querySelector('.pt-ctools')`))
    await shot('03-selected')
    const talk = await center('.pt-ctools button')
    await click(talk.x, talk.y)
    check('右边对话面板打开', await wait(`return !!document.querySelector('.pt-panel .pt-ph .nm') && document.querySelector('.pt-panel .pt-ph .nm').textContent==='Daedalus'`))
    // 打开面板后画布变窄了：视野要跟着调，整张图纸还在眼前（Athena 走查 W54：“右侧被截掉一大半”）
    await sleep(450)
    bad = await outsideCanvas('.pt-card, .pt-zone, .pt-ztag .pt-tag')
    check('面板打开后，整张图纸仍在眼前（没有被截）', bad === '', bad)
    check('面板开着时正说着话的那位也在眼前', await ev(`const c=document.querySelector('.pt-canvas').getBoundingClientRect();const r=document.querySelector('.pt-card.sel').getBoundingClientRect();return r.left>=c.left-1&&r.right<=c.right+1`))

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
    await closePanel()
    const h = await center('.pt-card[title^="Hermes"]')
    await click(h.x, h.y)
    const talkH = await center('.pt-ctools button')
    await click(talkH.x, talkH.y)
    check('从队长卡片打开：面板是 Hermes', await wait(`return document.querySelector('.pt-panel .pt-ph .nm')&&document.querySelector('.pt-panel .pt-ph .nm').textContent==='Hermes'`, 4000))
    const taH = await center('.pt-pin textarea'); await click(taH.x, taH.y)
    await type('帮我看看队伍现在怎么样。')
    const sendH = await center('.pt-pin .pt-btn'); await click(sendH.x, sendH.y)
    check('队长回话只出现一次（captain 和 node 两种推送按编号去重）', await wait(`return document.querySelectorAll('.pt-pbody .pt-msg.a').length===1`, 6000), 'a=' + await ev(`return document.querySelectorAll('.pt-pbody .pt-msg.a').length`))
    await closePanel()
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
    // ⋯ 里只有工具条上没有的两样；“给它的要求”直接开到那一页（Athena 走查 W54）
    const more = await ev(`const b=[...document.querySelectorAll('.pt-ctools button')].find(b=>b.getAttribute('aria-label')==='更多');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    check('工具条上有 ⋯', !!more)
    if (more) {
      await click(more.x, more.y)
      check('⋯ 里是“给它的要求 / 请它离开”，不重复工具条上的', await wait(`return [...document.querySelectorAll('.pt-menu button')].map(b=>b.textContent).join('|')==='给它的要求|请它离开'`, 3000), await ev(`return [...document.querySelectorAll('.pt-menu button')].map(b=>b.textContent).join('|')`))
      const req = await ev(`const b=[...document.querySelectorAll('.pt-menu button')].find(b=>b.textContent==='给它的要求');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
      if (req) await click(req.x, req.y)
      check('点“给它的要求”：面板换到那一页', await wait(`const t=document.querySelector('.pt-ptab.on');return !!t&&t.textContent.startsWith('给它的要求')`, 3000))
      await shot('04b-requirements')
      const back = await ev(`const b=[...document.querySelectorAll('.pt-ptab')].find(b=>b.textContent==='说话');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
      await click(back.x, back.y)
      check('点“说话”回到对话', await wait(`const t=document.querySelector('.pt-ptab.on');return !!t&&t.textContent==='说话'`, 3000))
    }

    // 关面板，写批注
    await closePanel()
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
    // —— Athena 走查 W54“必须改”：批注要待在主人旁，不能压住别的队员和圈的名牌 ——
    // 纸条多高要画出来才知道，量到之后会重摆一次，稍等再量
    await sleep(400)
    bad = await covers('.pt-note, .pt-notechip')
    check('批注纸条没压住任何队员和圈的名牌', bad === '', bad)
    check('原来被盖住的 Hestia 现在点得到', await ev(`const c=document.querySelector('.pt-card[title^="Hestia"]');const r=c.getBoundingClientRect();const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!h&&h.closest('.pt-card')===c`))
    bad = await outsideCanvas('.pt-note, .pt-notechip')
    check('批注纸条整张在眼前（没伸出画布）', bad === '', bad)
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
    await clickBlank()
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
        // 标签变长了（多了“攒着 2 件”）要重新找位置：还是不许压卡片、压名牌
        bad = await covers('.pt-cutchip')
        check('断线标签没压住任何队员和圈的名牌', bad === '', bad)
        check('断线标签在眼前', (await outsideCanvas('.pt-cutchip')) === '', await outsideCanvas('.pt-cutchip'))
        await shot('08-cut')
        const chip = await center('.pt-cutchip')
        await click(chip.x, chip.y)
        check('接回来了', await wait(`return !document.querySelector('.pt-cutchip')`, 4000))
        check('提示“攒着的 2 件活交过去了”（只一条，不重复）', await wait(`return [...document.querySelectorAll('.pt-toast')].filter(t=>t.textContent.includes('接回')).length===1`, 3000), await ev(`return [...document.querySelectorAll('.pt-toast')].map(t=>t.textContent).join('|')`))
      }
    }

    // 连线上也能贴批注（原型 f5）：两头的人都看得到。线接回来了，先在它上面贴一张
    if (edgePt) {
      const notes0 = await ev(`return document.querySelectorAll('.pt-note, .pt-notechip').length`)
      await clickBlank(); await sleep(200)
      await click(edgePt.x, edgePt.y)
      // 等菜单画出来再读（点完立刻读，读到的是上一帧）
      const hasAnnE = await wait(`return [...document.querySelectorAll('.pt-menu button')].some(b=>b.textContent==='写批注')`, 3000)
      const annE = hasAnnE ? await ev(`const b=[...document.querySelectorAll('.pt-menu button')].find(b=>b.textContent==='写批注');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`) : null
      check('点线的菜单里有“写批注”', hasAnnE)
      if (annE) {
        await click(annE.x, annE.y)
        check('小窗说的是贴在这根线上', await wait(`const s=document.querySelector('.pt-pop .sub');return !!s&&s.textContent.includes('这根线')`, 3000))
        const taE = await center('.pt-pop textarea'); await click(taE.x, taE.y)
        await type('这根线上交的东西写清楚一点。')
        const subE = await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='贴上去');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
        await click(subE.x, subE.y)
        check('连线上的批注钉在图上了', await wait(`return document.querySelectorAll('.pt-note, .pt-notechip').length===${notes0 + 1}`, 4000), 'notes=' + await ev(`return document.querySelectorAll('.pt-note, .pt-notechip').length`))
        await sleep(400)
        bad = await covers('.pt-note, .pt-notechip')
        check('每张批注都没压住队员和圈的名牌', bad === '', bad)
        bad = await outsideCanvas('.pt-note, .pt-notechip')
        check('每张批注都整张在眼前', bad === '', bad)
        check('收东西的那位（Prometheus）一会儿开始改', await wait(`return document.querySelector('.pt-card[title^="Prometheus"]').classList.contains('fixing')`, 3000))
        await shot('08b-edge-note')
      }
    }

    // 推送驱动状态变。盯着看“正在工作”的人数：一变就算（假后台每 4 秒动一次，一次 +1 或 −1）。
    // 不赌固定时长：4.5 秒的窗口里有时会落进两次跳动，一加一减看着像没变（Athena 走查 W54 提醒过这条是随机断言）
    const workingNow = `[...document.querySelectorAll('.pt-card')].filter(c=>c.querySelector('.pt-pill.working')).length`
    const before = await ev(`return ${workingNow}`)
    check('定时推送让“正在工作”的数量变了', await wait(`return ${workingNow}!==${before}`, 6000), `before=${before} after=` + await ev(`return ${workingNow}`))
    check('状态栏跟着变', await ev(`return /正在工作|等着接活|一切正常/.test(document.querySelector('.pt-status').textContent)`), await ev(`return document.querySelector('.pt-status').textContent`))
    await shot('09-live')

    // —— 对账单 §3：批注的撤销指向真实那一笔 ——
    await clickBlank(); await sleep(200)
    const a2 = await center('.pt-card[title^="Athena"]'); await click(a2.x, a2.y)
    const ann2 = await ev(`const b=[...document.querySelectorAll('.pt-ctools button')].find(b=>b.textContent==='写批注');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    await click(ann2.x, ann2.y)
    const p2 = await center('.pt-pop textarea'); await click(p2.x, p2.y); await type('这条马上撤掉。')
    const sub2 = await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='贴上去');const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    // 数批注要连“收成小入口的”一起数（纸条放不下时会变成 .pt-notechip，还是同一条批注）
    const notesNow = `document.querySelectorAll('.pt-note, .pt-notechip').length`
    const n0 = await ev(`return ${notesNow}`)
    await click(sub2.x, sub2.y)
    check('又一张批注钉上', await wait(`return ${notesNow}===${n0 + 1}`, 4000))
    // 点提示条上的“撤销”。提示条 4.5 秒自己走、整排会上移：量完坐标到点下去的间隙里可能挪了位。
    // 点不到就重量再点，最多三次
    let undone = false
    for (let k = 0; k < 3 && !undone; k++) {
      const b = await ev(`const t=[...document.querySelectorAll('.pt-toast')].find(t=>t.textContent.includes(\x27已贴上批注\x27));if(!t)return null;const b=t.querySelector(\x27b\x27);if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
      if (k === 0) check('toast 上有“撤销”', !!b)
      if (!b) break
      await click(b.x, b.y)
      undone = await wait(`return ${notesNow}<=${n0}`, 1200)
    }
    check('点 toast 的撤销：这条批注真的没了', undone, 'notes=' + await ev(`return ${notesNow}`))

    // （假后台的重做是否真重做，由假后台自己的单元测试验；界面第一版没有“恢复”按钮：
    //   契约 SheetView.undo 只给 available/label，没说能不能重做——要问 Daedalus）

    // 请走一位：先说后果，再动手；撤销能让人和线一起回来（原型 g）。
    // 请的是 Prometheus。（曾经请 Hestia：那时 Iris 的批注纸条钉在她下方、正盖着 Hestia，点 Hestia 点成了 Atlas——
    // Athena 走查 W54 的“批注挡人”，现在纸条会自己找空位，上面有专门的检查）
    await clickBlank(); await sleep(200)
    const hh = await center('.pt-card[title^="Prometheus"]'); await click(hh.x, hh.y)
    const more2 = await ev(`const b=[...document.querySelectorAll('.pt-ctools button')].find(b=>b.getAttribute('aria-label')==='更多');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    if (more2) await click(more2.x, more2.y)
    const dep = await ev(`const b=[...document.querySelectorAll('.pt-menu button')].find(b=>b.textContent==='请它离开');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    check('⋯ 里有“请它离开”', !!dep)
    if (dep) await click(dep.x, dep.y)
    check('先弹出后果：手里几件活、几根线会断、留多久', await wait(`const p=document.querySelector('.pt-pop');const t=p&&p.textContent;return !!t&&t.includes('1 根线会一起断开')&&t.includes('天内都能找回来')&&(t.includes('它手里还有')||t.includes('没有做到一半的活'))`, 4000), await ev(`return document.querySelector('.pt-pop')&&document.querySelector('.pt-pop').textContent`))
    const pick = await ev(`const c=document.querySelector('.pt-pop .pt-chip');if(!c)return null;const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    if (pick) {
      check('有活没做完：没选谁接之前，“请它离开”按不了', await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='请它离开');return !!b&&b.disabled`))
      await click(pick.x, pick.y)
      check('选了谁接，“请它离开”才能按', await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='请它离开');return !!b&&!b.disabled`))
    }
    await shot('10-depart-preview')
    const go = await ev(`const b=[...document.querySelectorAll('.pt-pop .pt-btn')].find(b=>b.textContent==='请它离开');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    if (go) await click(go.x, go.y)
    check('请走后：卡片没了', await wait(`return !document.querySelector('.pt-card[title^="Prometheus"]') && document.querySelectorAll('.pt-card').length===6`, 4000), 'cards=' + await ev(`return document.querySelectorAll('.pt-card').length`))
    check('连着它的线断在原地，标着“Prometheus 不在了 · 换个人接”', await wait(`return [...document.querySelectorAll('.pt-cutchip')].some(c=>c.textContent.includes('Prometheus 不在了'))`, 4000), await ev(`return [...document.querySelectorAll('.pt-cutchip')].map(c=>c.textContent).join('|')`))
    check('这个标签只是说明，不是能点的样子（换个人接还没接通）', await ev(`const c=[...document.querySelectorAll('.pt-cutchip')].find(c=>c.textContent.includes('Prometheus 不在了'));return !!c&&c.tagName==='SPAN'`))
    check('走了的人不出工具条（不然悬在原地挡住断线）', await ev(`return !document.querySelector('.pt-ctools')`))
    check('同时来的几条提示竖着排，不叠在一起', await ev(`const rs=[...document.querySelectorAll('.pt-toast')].map(t=>t.getBoundingClientRect()).sort((a,b)=>a.top-b.top);return rs.length<2||rs.every((r,i)=>!i||r.top>=rs[i-1].bottom-1)`), await ev(`return [...document.querySelectorAll('.pt-toast')].map(t=>Math.round(t.getBoundingClientRect().top)+'-'+Math.round(t.getBoundingClientRect().bottom)).join('|')`))
    await shot('10-departed')
    const undoD = await ev(`const t=[...document.querySelectorAll('.pt-toast')].find(t=>t.textContent.includes('请走了'));if(!t)return null;const b=t.querySelector('b');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`)
    check('提示条上有“撤销”', !!undoD)
    if (undoD) { await click(undoD.x, undoD.y); check('撤销：人和线一起回来', await wait(`return document.querySelectorAll('.pt-card').length===7 && ![...document.querySelectorAll('.pt-cutchip')].some(c=>c.textContent.includes('Prometheus'))`, 4000), 'cards=' + await ev(`return document.querySelectorAll('.pt-card').length`)) }
    await shot('10-depart-undone')

    // 回总目录
    const toc = await center('.pt-head .pt-tocbtn'); await click(toc.x, toc.y)
    check('回到总目录', await wait(`return !!document.querySelector('.pt-toc') && !document.querySelector('.pt-card')`, 4000))
    // 禁用词每一张图都扫过了（见 shot）；总目录这一页再扫一次
    await wordScan('总目录')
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
