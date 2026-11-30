/**
 * 导出单文件：把预览台（scripts/preview.mjs）最后发给浏览器的那一页，连脚本一起写进一个 HTML 文件。
 *
 * 为什么要有它：地址不是交付物。预览台一停，地址就是“拒绝连接”；用户能打开的只有文件。
 *
 * 它怎么做：自己起一下预览台，把 / 和四个 /vendor/*.js 原样取回来，脚本内联进页面，
 * 写成一个文件。页面骨架、样式、模拟宿主、界面包 client.js 都是预览台发的那份，这里不另抄一份——
 * 预览台改了，导出的跟着变。然后只补这个文件自己要有的四样小东西（都不碰产品代码）：
 *   1. 主题：网址带 ?theme=dark 就是深色；左下角“这份预览”里也能点着切
 *   2. 翻页：双击打开落在图纸页（七位神都在这张）；网址带 #toc 看总目录；左下角也能点着切
 *   3. 说明：左下角写清楚“这是演示、不用联网”
 *   4. 第一页画出来之前不说“加载完成”：无头浏览器一加载完就截图，那一刻拍到的会是空白（见文件尾部的 hold）
 * 翻页和换主题都是“替用户点一下”真按钮，走的是产品的真流程，不是另画一套。
 *
 * 用法：node scripts/export-preview.mjs [--out <文件>] [--stylebook <样式册>] [--rev <提交>]
 *   样式册（宿主主题变量的出处，Athena 的《设计语言-样式册.html》）按
 *   PANTHEON_STYLEBOOK → 本树 docs/design/ → 旁边共用的 team/docs/design/ 找；
 *   预览台拿到的也是这一份，所以导出的颜色和预览台里看到的一样。
 *   给人看的文件默认写到样式册所在的那个 docs/design/ 里。
 *   --rev：界面包 client.js 不取工作区里正在改的那份，取某个提交里的（比如 --rev c210205）。
 *     工作区改到一半的时候导出，导出去的就是改到一半的界面——给人看的东西要从验过的提交出。
 * 自检 + 截图在 scripts/export-shots.mjs。
 */
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { designDir, repoDir, STYLEBOOK_NAME, PREVIEW_NAME } from './design-dir.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..')

// ---------- 参数 ----------
const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }

const STYLEBOOK = flag('--stylebook') || process.env.PANTHEON_STYLEBOOK || join(designDir(), STYLEBOOK_NAME)
const OUT = flag('--out') || join(designDir(), PREVIEW_NAME)
const REV = flag('--rev') || ''

// ---------- 这个文件自己要有的东西 ----------
/** 贴在 <body> 后面第一句：网址说了深色就赶在画第一帧之前换，不闪一下浅色 */
const THEME_INIT = `<script>/* 网址带 ?theme=dark 就直接是深色 */if(/[?&]theme=dark(&|$)/.test(location.search))document.body.setAttribute('data-ds-dark-theme','')</script>`

/** 贴在 </body> 前面：左下角“这份预览” + 翻页。只“替用户点”产品的真按钮，不另画一套界面 */
const BOOTSTRAP = `<script>
(function () {
  // ===== 这个文件自己的东西（不是产品代码）=====
  // 产品的界面包 client.js 在上面，一行没改。翻页、换主题都是“替用户点一下”真按钮，走产品的真流程。
  var DARK = 'data-ds-dark-theme'
  var pending = null      // 正要翻去哪一页；null = 没在翻
  var lastClick = 0
  function pageNow() { return document.querySelector('.pt-card') ? 'sheet' : document.querySelector('.pt-toc') ? 'toc' : null }
  // 没说看哪页 = 图纸页（七位神都在这张）；网址带 #toc 才是总目录
  function pageWant() { return location.hash === '#toc' ? 'toc' : 'sheet' }
  function step() {
    var now = pageNow()
    paint()
    if (pending) {
      if (now === pending) pending = null
      else {
        if (Date.now() - lastClick < 400) return      // 刚点过，等界面跟上来
        var b = document.querySelector(pending === 'sheet' ? '.pt-cardrow' : '.pt-tocbtn')
        if (!b) return                                  // 入口还没画出来，等界面再变一次
        lastClick = Date.now()
        b.click()
        return
      }
    }
    // 要看的那一页画出来了 → 可以告诉外面“加载完成”了（见下面的 hold）
    if (now === 'sheet' || (now === 'toc' && document.querySelector('.pt-cardrow'))) release()
  }
  function go(page) {
    pending = page
    // 网址跟着改：方便把“这一页”的网址发给别人。本地文件不一定让改，不让就算了
    if (location.hash !== '#' + page) { try { location.hash = '#' + page } catch (e) { /* 不让改就算了 */ } }
    step()
  }
  function setDark(on) {
    if (on) document.body.setAttribute(DARK, ''); else document.body.removeAttribute(DARK)
    try {
      var u = new URL(location.href)
      if (on) u.searchParams.set('theme', 'dark'); else u.searchParams.delete('theme')
      history.replaceState(null, '', u)
    } catch (e) { /* 本地文件不一定让改网址，不让就算了 */ }
    paint()
  }

  // —— 左下角“这份预览”：换颜色、翻页、两句话说明 ——
  var css = document.createElement('style')
  css.textContent = '#banner{display:none}' +
    '#pv{margin-top:auto;padding:4px 2px 2px;display:flex;flex-direction:column;gap:6px}' +
    '#pv .row{display:grid;grid-template-columns:34px 1fr;align-items:center;gap:4px}' +
    '#pv .row>span{font-size:12px;color:var(--dsw-alias-label-secondary);padding-left:8px}' +
    '#pv .seg{display:grid;grid-template-columns:1fr 1fr;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-multi-select)}' +
    '#pv .seg button{height:24px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12.5px;cursor:pointer}' +
    '#pv .seg button:hover{color:var(--dsw-alias-label-primary)}' +
    '#pv .seg button.on{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:var(--dsw-shadow-1)}' +
    '#pv .tip{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);padding:0 8px}'
  document.head.appendChild(css)
  document.getElementById('sidebar').insertAdjacentHTML('beforeend',
    '<div id="pv">' +
      '<div class="grp">这份预览</div>' +
      '<div class="row"><span>颜色</span><div class="seg" id="pv-theme"><button type="button" data-v="light">浅色</button><button type="button" data-v="dark">深色</button></div></div>' +
      '<div class="row"><span>页面</span><div class="seg" id="pv-page"><button type="button" data-v="toc">总目录</button><button type="button" data-v="sheet">图纸</button></div></div>' +
      '<div class="tip">双击就能看，不用联网、不用装东西。里面的人和话都是演示用的。</div>' +
      '<div class="tip">点一张卡片能跟它说话，点一根线能先断开。</div>' +
    '</div>')
  // 高亮跟着真实情况走：用户用产品自己的按钮翻页，这里的亮也要跟着动
  function paint() {
    var dark = document.body.hasAttribute(DARK), now = pageNow()
    mark('pv-theme', function (v) { return (v === 'dark') === dark })
    mark('pv-page', function (v) { return v === now })
  }
  function mark(id, on) {
    var bs = document.getElementById(id).querySelectorAll('button')
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', on(bs[i].getAttribute('data-v')))
  }
  function pick(id, act) {
    document.getElementById(id).onclick = function (e) { var b = e.target.closest('button'); if (b) act(b.getAttribute('data-v')) }
  }
  pick('pv-theme', function (v) { setDark(v === 'dark') })
  pick('pv-page', function (v) { go(v) })

  window.addEventListener('hashchange', function () { go(pageWant()) })

  // —— 第一页画出来之前，先不说“加载完成” ——
  // 为什么：无头浏览器一看到“加载完成”就截图，而界面是“加载完成”之后才一页页画出来的，
  // 那一刻拍到的就是一片空白。老办法：开一个看不见的小窗（iframe），它的文档开着不关，
  // 这页的“加载完成”就一直等着它；要看的那一页画出来了再关。最多等 2.5 秒，免得出问题时一直转圈。
  var hold = null
  try {
    var f = document.createElement('iframe')
    f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1
    f.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;border:0;visibility:hidden'
    document.body.appendChild(f)
    var d = f.contentDocument
    d.open(); d.write('<!DOCTYPE html><title></title>')
    hold = { release: function () { if (!hold) return; hold = null; try { d.close() } catch (e) { /* 已经关了 */ } f.remove() } }
    setTimeout(function () { if (hold) hold.release() }, 2500)
  } catch (e) { hold = null }
  function release() { if (hold) hold.release() }

  new MutationObserver(step).observe(document.getElementById('main'), { childList: true, subtree: true })
  go(pageWant())
})();
</script>`

// ---------- 工具 ----------
/** 内联进 <script> 的两道关：遇到 </script 浏览器会当成脚本结束；<!-- 会让解析器换一种读法 */
function inlineSafe(code, what) {
  if (/<!--/.test(code)) throw new Error(what + ' 里有 <!--，直接内联会坏，要先处理')
  return code.replace(/<\/script/gi, '<\\/script')
}
const freePort = () => new Promise((res, rej) => {
  const s = createServer()
  s.on('error', rej)
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function git(...args) { try { return execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8' }).trim() } catch (_) { return '' } }
/** 某个提交里的文件原文（不 trim：文件尾巴的换行也是原文的一部分） */
function gitShow(rev, path) {
  try { return execFileSync('git', ['-C', repoDir, 'show', `${rev}:${path}`], { encoding: 'utf8', maxBuffer: 64 << 20 }) } catch (_) { return '' }
}

/** 预览台发给浏览器的四样：顺序就是页面里 <script> 的顺序 */
const VENDOR = [
  ['/vendor/react.js', 'React'],
  ['/vendor/react-dom.js', 'ReactDOM'],
  ['/vendor/react-jsx-runtime.js', 'jsx-runtime'],
  ['/vendor/client.js', '界面包 client.js'],
]

// ---------- 1. 起预览台，把它发给浏览器的那几样原样取回来 ----------
const port = await freePort()
const preview = spawn(process.execPath, [join(here, 'preview.mjs')], {
  env: { ...process.env, PORT: String(port), PANTHEON_STYLEBOOK: STYLEBOOK }, stdio: ['ignore', 'pipe', 'pipe'],
})
let said = ''
preview.stdout.on('data', (d) => { said += d })
preview.stderr.on('data', (d) => { said += d })
const get = async (path) => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`)
  if (!r.ok) throw new Error(`${path} → HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer()).toString('utf8')
}
let page, code
try {
  let up = false
  for (let i = 0; i < 100 && !up; i++) {
    if (preview.exitCode !== null) throw new Error('预览台没起来：\n' + said)
    try { page = await get('/?theme=light'); up = true } catch (_) { await sleep(100) }
  }
  if (!up) throw new Error('预览台一直没应答：\n' + said)
  // 宿主主题变量是空的 = 预览台没找到样式册。这样的文件导出去是没颜色的，不如不导
  if (!page.includes('--dsw-alias-bg-base:')) throw new Error(`宿主主题变量是空的：预览台没找到样式册 ${STYLEBOOK}\n${said}`)
  code = Object.fromEntries(await Promise.all(VENDOR.map(async ([path]) => [path, await get(path)])))
  // 指定了提交：界面包换成那个提交里的。骨架、样式、React 还是预览台现在发的（它们不随产品代码变）
  if (REV) {
    const pinned = gitShow(REV, 'packages/dsh-plugin/client.js')
    if (!pinned.includes('__ModuleLoader__.load')) throw new Error(`提交 ${REV} 里取不到 packages/dsh-plugin/client.js`)
    code['/vendor/client.js'] = pinned
  }
} finally {
  try { preview.kill() } catch (_) { /* 已经退出 */ }
}

// ---------- 2. 外链脚本换成内联（顺序不变：React → jsx-runtime → 模拟宿主 → client.js）----------
let out = page
for (const [path, what] of VENDOR) {
  const tag = `<script src="${path}"></script>`
  if (!out.includes(tag)) throw new Error(`预览台发来的页面里找不到 ${tag}（preview.mjs 改了？这里要跟着改）`)
  // 用函数做替换：代码里的 $&、$1 不能被当成替换串里的特殊写法
  out = out.replace(tag, () => `<script>\n${inlineSafe(code[path], what)}\n</script>`)
}
if (!out.includes('<body>')) throw new Error('预览台发来的页面里找不到 <body>（preview.mjs 改了？这里要跟着改）')
out = out
  .replace('<body>', () => `<body>\n${THEME_INIT}`)
  .replace(/<title>[^<]*<\/title>/, () => '<title>万神殿 · 图册预览</title>')
  .replace('</body></html>', () => `${BOOTSTRAP}\n</body></html>`)

// ---------- 3. 记一笔这份文件是用什么生成的（写在最前面，给以后翻它的人看） ----------
const CLIENT = 'packages/dsh-plugin/client.js'
const head = git('rev-parse', '--short', 'HEAD')
const dirty = git('status', '--porcelain', '--', CLIENT, 'packages/dsh-plugin/src/client')
// 取自哪个版本：指定了提交就写提交；没指定就是工作区（如实写有没有未提交的改动）
const from = REV ? `取自提交 ${git('rev-parse', '--short', REV) || REV}` : `取自工作区（HEAD ${head || '?'}${dirty ? '，界面包有未提交的改动' : ''}）`
const kib = (s) => `${Math.round(Buffer.byteLength(s, 'utf8') / 1024)} KiB`
const stamp = `<!-- 万神殿 · 图册预览（单文件）：双击就能看，不用联网、不用起任何东西。
     由 packages/dsh-plugin/scripts/export-preview.mjs 生成，别手改。生成于 ${new Date().toLocaleString('zh-CN', { hour12: false })}；
     界面包 ${kib(code['/vendor/client.js'])}，${from}。 -->`
out = out.replace(/^<!DOCTYPE html>/, () => `<!DOCTYPE html>\n${stamp}`)
// 浏览器只看文件开头 1024 字节找 <meta charset>：开头的说明再长也不能把它挤出去，挤出去中文就乱码
if (Buffer.byteLength(out.slice(0, out.indexOf('<meta charset')), 'utf8') >= 1024) throw new Error('开头的说明太长，把 <meta charset> 挤出了前 1024 字节')

// ---------- 4. 写文件 ----------
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, out, 'utf8')
process.stdout.write(
  `${basename(OUT)} 写好了：${OUT}（${kib(out)}）\n` +
  `  界面包 ${kib(code['/vendor/client.js'])}，${from}\n` +
  `  双击就打开，落在图纸页。深色：网址后面加 ?theme=dark；总目录：加 #toc。左下角“这份预览”里也能点着切。\n` +
  `  自检 + 截图：node scripts/export-shots.mjs --out <目录>\n`,
)
