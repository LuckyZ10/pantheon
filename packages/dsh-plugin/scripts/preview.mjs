/**
 * 预览台：在普通浏览器里加载真实的 client.js，模拟宿主给的几样东西：
 *   window.__ModuleLoader__.load / ctx.slots.inject + register / ctx.effect / ctx.layout / ctx.locale
 * 和宿主主题变量（照 Athena 的样式册抄 --dsw-* 浅深两套）。
 *
 * 为什么要有它：DSH 的界面包只能在宿主里加载，而开发中不能动用户装好的插件。
 * 这个台子让“壳”在真浏览器里跑起来，能截图、能点、能验证；用的就是构建出来的那份 client.js，
 * 不是另一份代码。宿主真正加载时走的也是同一个 factory。
 *
 * 用法：node scripts/preview.mjs  →  http://127.0.0.1:5178/  （?theme=dark 看深色）
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { designDir, STYLEBOOK_NAME } from './design-dir.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..')
// 端口：默认 5178（人开着看的时候地址稳定）。PORT=0 让系统挑一个空的——自动验证用这个：
// Windows 上一次跑完留下的连接会让同一个端口几分钟内绑不上（EADDRINUSE），换端口就不受影响
const PORT = Number(process.env.PORT ?? 5178)

// 宿主主题变量：从 Athena 的样式册里抽 .h / .h.dark 两块（它照宿主 design-platform.css 摘录）。
// 样式册在哪：环境变量 → 本树 docs/design/ → 旁边共用的 team/docs/design/（和导出脚本找同一个地方，见 design-dir.mjs）
const STYLEBOOK = process.env.PANTHEON_STYLEBOOK || join(designDir(), STYLEBOOK_NAME)
/**
 * 为什么两块都挂在 body 上、深色块还要补齐（Athena 走查 W54：“贴上去”在深色下黑底黑字）：
 *   变量里“引用另一个变量”的写法（--a: var(--b)）只在声明它的那个元素上算一次，再往下继承的是算好的值。
 *   之前浅色挂在 :root、深色挂在 body：深色块里没重写的引用不会重新算，沿用浅色——按钮底色近黑、字也近黑。
 *   真宿主（design-platform.css）是 body{浅色} + body[data-ds-dark-theme]{深色}，两块在同一元素上，
 *   且深色块是完整的重定义。这里照它：两块都挂 body；样式册深色块没写的，按浅色原文带进深色块重写一遍。
 */
const DECL = /(--[\w-]+)\s*:\s*([^;]+);/g
function hostVars() {
  if (!existsSync(STYLEBOOK)) return { light: '', dark: '', found: false }
  const html = readFileSync(STYLEBOOK, 'utf8')
  const grab = (cls) => {
    const i = html.indexOf(`\n${cls}{`)
    if (i < 0) return ''
    const j = html.indexOf('\n}', i)
    return html.slice(i + cls.length + 2, j)
  }
  const light = grab('.h')
  const dark = grab('.h.dark')
  const darkNames = new Set([...dark.matchAll(DECL)].map((m) => m[1]))
  const carried = [...light.matchAll(DECL)].filter((m) => !darkNames.has(m[1])).map((m) => `${m[1]}:${m[2]};`)
  return { light, dark: dark + carried.join(''), carried: carried.length, found: true }
}
const vars = hostVars()

// 宿主模块表里的 react/jsx-runtime：预览台没有 UMD 版，用 esbuild 现场打一份 IIFE 挂到全局（只给预览用）
const jsxRuntime = await build({
  entryPoints: [join(pkgDir, 'node_modules', 'react', 'jsx-runtime.js')],
  bundle: true, format: 'iife', globalName: 'ReactJSX', platform: 'browser', write: false,
  external: ['react'], logLevel: 'silent',
}).then((r) => 'var ReactJSX=(function(){var require=function(id){if(id!=="react")throw new Error(id);return React;};' + r.outputFiles[0].text + ';return ReactJSX;})();')

const HTML = (theme) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>万神殿 · 图纸页预览（${theme}）</title>
<style>
/* 宿主的外壳变量：照真宿主，浅色和深色都挂在 body 上（见 hostVars 的说明） */
body{${vars.light}}
body[data-ds-dark-theme]{${vars.dark}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
body{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
/* 模拟宿主的三栏外壳：左导航 280 / 中间 / 底部一行 */
#host{position:fixed;inset:0;display:grid;grid-template-columns:280px 1fr;grid-template-rows:1fr auto;background:var(--dsw-specific-sidebar-fill)}
#sidebar{grid-row:1/3;background:var(--dsw-specific-sidebar-fill);border-right:.5px solid var(--dsw-alias-border-l3);padding:10px;display:flex;flex-direction:column;gap:2px}
#sidebar .it{height:32px;border-radius:8px;display:flex;align-items:center;gap:8px;padding:0 10px;font-size:13px;color:var(--dsw-alias-label-secondary);border:0;background:transparent;cursor:pointer;font-family:inherit;text-align:left}
#sidebar .it.on{background:var(--dsw-specific-sidebar-nav-item-active);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:inset 2px 0 0 var(--dsw-specific-sidebar-nav-item-active-accent)}
#sidebar .grp{font-size:11.5px;color:var(--dsw-alias-label-caption);padding:10px 8px 4px;font-weight:600}
#main{position:relative;min-width:0;min-height:0;background:var(--dsw-alias-bg-base);border-radius:16px 0 0 0;overflow:hidden}
#bottom{grid-column:1/3;min-height:0}
#banner{position:absolute;left:0;right:0;top:0;height:0;overflow:visible;z-index:99;pointer-events:none}
#banner span{position:absolute;right:10px;top:6px;font-size:11px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:6px;padding:2px 6px}
</style></head>
<body${theme === 'dark' ? ' data-ds-dark-theme' : ''}>
<div id="host">
  <aside id="sidebar"><button class="it" id="nav">＋ 新对话</button><div class="grp">插件</div><div id="entries"></div></aside>
  <main id="main"></main>
  <footer id="bottom"></footer>
</div>
<div id="banner"><span>预览台 · 加载的是构建出来的 client.js</span></div>
<script src="/vendor/react.js"></script>
<script src="/vendor/react-dom.js"></script>
<script src="/vendor/react-jsx-runtime.js"></script>
<script>
(function(){
  // —— 模拟宿主 ——
  var handlers={};
  var ctx={
    effect:function(setup,label){var d=setup();(window.__previewDisposers=window.__previewDisposers||[]).push({d:d,label:label});},
    layout:{selectPanel:function(id){
      Object.keys(handlers).forEach(function(k){var m=document.querySelector('[data-panel="'+k+'"]');if(m)m.classList.toggle('on',k===id)});
      var main=document.getElementById('main');main.innerHTML='';var list=handlers[id]||[];list.forEach(function(h){main.appendChild(h())});}},
    locale:{bind:function(ns){return function(k){return ({'panel':'万神殿'})[k]||k;}}},
    slots:{
      inject:function(name,setup){
        var r=setup();var d=(r&&typeof r.next==='function')?(r.next().value||function(){}):(r||function(){});
        if(d)(window.__previewDisposers=window.__previewDisposers||[]).push({d:d,label:name});},
      register:function(opts,Component){var name=opts.name;
        if(name==='sidebar.panellist'){var b=document.createElement('button');b.className='it';b.setAttribute('data-panel',opts.id);b.onclick=function(){ctx.layout.selectPanel(opts.id)};var ic=document.createElement('span');ic.style.cssText='display:inline-flex;width:16px;height:16px';b.appendChild(ic);ReactDOM.createRoot(ic).render(React.createElement(Component));b.appendChild(document.createTextNode(opts.label()));document.getElementById('entries').appendChild(b);handlers[opts.id]=handlers[opts.id]||[];return function(){};}
        if(name==='main'){handlers[opts.key]=handlers[opts.key]||[];handlers[opts.key].push(function(){var props=opts.inject?opts.inject():{};var el=document.createElement('div');el.style.cssText='position:absolute;inset:0';ReactDOM.createRoot(el).render(React.createElement(Component,props));return el;});return function(){};}
        if(name==='shell.bottom'){var el=document.createElement('div');el.style.cssText='position:relative';var props=opts.inject?opts.inject():{};ReactDOM.createRoot(el).render(React.createElement(Component,props));document.getElementById('bottom').appendChild(el);return function(){};}
        return function(){};}
    }
  };
  // —— 模拟宿主的模块表：React 18 + jsx-runtime（宿主基线里就有） ——
  var table={'react':React,'react/jsx-runtime':ReactJSX,'react-dom':ReactDOM,'react-dom/client':ReactDOM};
  window.__ModuleLoader__={load:function(m){
    var exp=m.factory(function(id){if(!table[id])throw new Error('module table has no '+id);return table[id];});
    (exp.inject||[]).forEach(function(k){if(!(k in ctx))throw new Error('inject not ready: '+k)});
    exp.apply(ctx);
  }};
  window.__preview={ctx:ctx};
})();
</script>
<script src="/vendor/client.js"></script>
<script>
  // 默认打开图纸页（宿主里是用户点左侧入口）
  setTimeout(function(){var b=document.querySelector('[data-panel]');if(b)b.click();},50);
</script>
</body></html>`

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json' }
let jsxServed = false
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/') {
    const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'
    res.writeHead(200, { 'content-type': MIME['.html'] }); res.end(HTML(theme)); return
  }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return }
  let file = null, body = null
  if (url.pathname === '/vendor/client.js') file = join(pkgDir, 'client.js')
  else if (url.pathname === '/vendor/react.js') file = join(pkgDir, 'node_modules', 'react', 'umd', 'react.production.min.js')
  else if (url.pathname === '/vendor/react-dom.js') file = join(pkgDir, 'node_modules', 'react-dom', 'umd', 'react-dom.production.min.js')
  else if (url.pathname === '/vendor/react-jsx-runtime.js') { body = jsxRuntime; jsxServed = true }
  if (file && !existsSync(file)) { res.writeHead(404); res.end('not found: ' + url.pathname); return }
  if (!file && body == null) { res.writeHead(404); res.end('not found: ' + url.pathname); return }
  res.writeHead(200, { 'content-type': MIME[file ? extname(file) : '.js'] || 'application/octet-stream', 'cache-control': 'no-store' })
  res.end(body ?? readFileSync(file))
})
server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port
  process.stdout.write(`preview: http://127.0.0.1:${port}/   dark: http://127.0.0.1:${port}/?theme=dark\n`)
  if (!vars.found) process.stdout.write(`(没找到样式册 ${STYLEBOOK}，宿主变量是空的)\n`)
  else if (!vars.light) process.stdout.write(`(样式册里没抽到 .h 变量块，宿主变量是空的)\n`)
  else process.stdout.write(`(宿主变量：浅色 ${vars.light.split('\n').length} 行，深色 ${vars.dark.split('\n').length} 行，其中 ${vars.carried} 个是样式册深色块没写、按浅色原文补进的)\n`)
})
