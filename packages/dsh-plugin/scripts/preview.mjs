/**
 * 在普通浏览器里验证图纸界面。沿用插件入口和构建方式，使用内存后台和模拟宿主。
 *
 * 用法：node scripts/preview.mjs  →  http://127.0.0.1:5178/  （?theme=dark 看深色；
 *      ?backend=reject 后台连不上 / ?backend=503 后台读取报错 / ?backend=hang 后台一直不应答——
 *      这三个用的是正式界面包，不是演示数据）
 * 验证脚本从这里拿 window.__previewClient（界面手里那个后台对象），用来看“界面发出了什么命令”；
 * 只在模拟宿主里挂，正式入口不碰
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { buildClient } from './build-client.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..')
const PORT = Number(process.env.PORT || 5178)

/**
 * 宿主主题变量：从 Athena 的样式册里抽 .h / .h.dark 两块（它照宿主 design-platform.css 摘录）。
 * 样式册是公开的设计文档，就在本仓库 docs/design/ 下（docs/design/README.md 列着，MIT）；也可以用 PANTHEON_STYLEBOOK 指别的。
 * 默认路径按“本文件 → 包 → 仓库根”往上三层算，从哪个检出跑都找同一份。
 * 没有它，“底是白色/深色”“宿主变量挂上了”这些检查必然挂——所以找不到就明说并退出，不静默用空变量往下跑
 * （否则从分支单独检出跑出来的数，和有样式册的机器报的数对不上）。
 */
const STYLEBOOK = process.env.PANTHEON_STYLEBOOK || join(pkgDir, '..', '..', 'docs', 'design', '设计语言-样式册.html')
function hostVars() {
  if (!existsSync(STYLEBOOK)) return { light: '', dark: '', found: false }
  const html = readFileSync(STYLEBOOK, 'utf8')
  const grab = (cls) => {
    const i = html.indexOf(`\n${cls}{`)
    if (i < 0) return ''
    const j = html.indexOf('\n}', i)
    return html.slice(i + cls.length + 2, j)
  }
  return { light: grab('.h'), dark: grab('.h.dark'), found: true }
}
const vars = hostVars()
const clientJs = await buildClient({ preview: true })
// ?backend=reject|503：正式界面包（走真后台的那份）+ 一个读不到东西的后台。看来“第一次没读到图册”时界面说什么。
const realClientJs = await buildClient()
// 正式包跟宿主要 zod（基线依赖，不打进包）；预览台没有，照样现场打一份，只在这个模式下挂。
const zodRuntime = await build({
  entryPoints: [join(pkgDir, 'node_modules', 'zod', 'index.js')],
  bundle: true, format: 'iife', globalName: 'Zod', platform: 'browser', write: false, logLevel: 'silent',
}).then((r) => r.outputFiles[0].text)

/**
 * 把 fetch 换成“读不到后台”：?backend=reject 连都不上（fetch 抛错）；?backend=503 连上了但读取报错。
 * 只拦 /api/pantheon/，其余照常。页面里把 window.__backendUp 设成 true，下一次读取就成功（空图册）——
 * 用来验“再试一次”真的会再读。
 * @param {'reject' | '503'} mode
 */
// ?backend=hang：后台收下了请求但一直不应答。钉住“还在读”的样子——总目录和底栏都不许出现数字。
const downScript = (mode) => `window.__backendUp=false;const down=${mode === 'hang' ? `() => new Promise(()=>{})` : mode === 'reject' ? `() => Promise.reject(new TypeError('Failed to fetch'))` : `() => new Response(JSON.stringify({error:{code:'unavailable',message:'后台没起来',whatYouCanDo:'过一会儿再试'}}),{status:503,headers:{'x-pantheon-api-version':'1','content-type':'application/json'}})`};const up=(u)=>u.includes('/events')?new Response('',{status:200,headers:{'x-pantheon-api-version':'1'}}):new Response(JSON.stringify([]),{status:200,headers:{'x-pantheon-api-version':'1','content-type':'application/json'}});window.fetch=(input,init)=>{const u=String(input instanceof Request?input.url:input);return u.includes('/api/pantheon/')?(window.__backendUp?up(u):down()):realFetch(input,init)};`
const REAL_BACKEND_QUERY = 'backend'

// 宿主模块表里的 react/jsx-runtime：预览台没有 UMD 版，用 esbuild 现场打一份 IIFE 挂到全局（只给预览用）
const jsxRuntime = await build({
  entryPoints: [join(pkgDir, 'node_modules', 'react', 'jsx-runtime.js')],
  bundle: true, format: 'iife', globalName: 'ReactJSX', platform: 'browser', write: false,
  external: ['react'], logLevel: 'silent',
}).then((r) => 'var ReactJSX=(function(){var require=function(id){if(id!=="react")throw new Error(id);return React;};' + r.outputFiles[0].text + ';return ReactJSX;})();')

const HTML = (theme, backend = '') => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>万神殿 · 图纸页预览（${theme}）</title>
<script>var realFetch=window.fetch.bind(window);${backend ? downScript(backend) : ''}</script>
<style>
/* 跟宿主一样，两套变量都设在 body；引用型变量才能用当前主题的值。 */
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
#main{display:flex;min-width:0;min-height:0;background:var(--dsw-alias-bg-base);border-radius:16px 0 0 0;overflow:hidden}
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
<div id="banner"><span>${backend ? (backend === 'hang' ? '正式界面包 · 后台一直不应答（验证用）' : '正式界面包 · 后台没起来（验证用）') : '预览台 · 演示数据'}</span></div>
<script>${backend ? zodRuntime : ''}</script>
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
        if(name==='main'){handlers[opts.key]=handlers[opts.key]||[];handlers[opts.key].push(function(){var props=opts.inject?opts.inject():{};if(props&&props.client)window.__previewClient=props.client;var el=document.createElement('div');el.style.cssText='display:flex;flex:1;min-width:0;min-height:0';ReactDOM.createRoot(el).render(React.createElement(Component,props));return el;});return function(){};}
        if(name==='shell.bottom'){var el=document.createElement('div');el.style.cssText='position:relative';var props=opts.inject?opts.inject():{};if(props&&props.client)window.__previewClient=props.client;ReactDOM.createRoot(el).render(React.createElement(Component,props));document.getElementById('bottom').appendChild(el);return function(){};}
        return function(){};}
    }
  };
  // —— 模拟宿主的模块表：React 18 + jsx-runtime（宿主基线里就有） ——
  var table={'react':React,'react/jsx-runtime':ReactJSX,'react-dom':ReactDOM,'react-dom/client':ReactDOM${backend ? `,'zod':Zod` : ''}};
  window.__ModuleLoader__={load:function(m){
    var exp=m.factory(function(id){if(!table[id])throw new Error('module table has no '+id);return table[id];});
    (exp.inject||[]).forEach(function(k){if(!(k in ctx))throw new Error('inject not ready: '+k)});
    exp.apply(ctx);
  }};
  window.__preview={ctx:ctx};
})();
</script>
<script src="/vendor/${backend ? 'client-real.js' : 'client.js'}"></script>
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
    const q = url.searchParams.get(REAL_BACKEND_QUERY)
    const backend = q === 'reject' || q === '503' || q === 'hang' ? q : ''
    res.writeHead(200, { 'content-type': MIME['.html'] }); res.end(HTML(theme, backend)); return
  }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return }
  let file = null, body = null
  if (url.pathname === '/vendor/client-real.js') {
    res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' })
    res.end(realClientJs)
    return
  }
  if (url.pathname === '/vendor/client.js') {
    res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' })
    res.end(clientJs)
    return
  }
  else if (url.pathname === '/vendor/react.js') file = join(pkgDir, 'node_modules', 'react', 'umd', 'react.production.min.js')
  else if (url.pathname === '/vendor/react-dom.js') file = join(pkgDir, 'node_modules', 'react-dom', 'umd', 'react-dom.production.min.js')
  else if (url.pathname === '/vendor/react-jsx-runtime.js') { body = jsxRuntime; jsxServed = true }
  if (file && !existsSync(file)) { res.writeHead(404); res.end('not found: ' + url.pathname); return }
  if (!file && body == null) { res.writeHead(404); res.end('not found: ' + url.pathname); return }
  res.writeHead(200, { 'content-type': MIME[file ? extname(file) : '.js'] || 'application/octet-stream', 'cache-control': 'no-store' })
  res.end(body ?? readFileSync(file))
})
server.listen(PORT, '127.0.0.1', () => {
  // 先验样式册再说“起来了”：verify.mjs 只认下面那行 preview: 当作就绪信号
  if (!vars.found) { missingStylebook(`没找到样式册：${STYLEBOOK}`); return }
  if (!vars.light || !vars.dark) { missingStylebook(`样式册里没抽到 .h / .h.dark 变量块：${STYLEBOOK}`); return }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('预览台未绑定 TCP 端口')
  process.stdout.write(`preview: http://127.0.0.1:${address.port}/   dark: http://127.0.0.1:${address.port}/?theme=dark\n`)
  process.stdout.write(`(宿主变量：浅色 ${vars.light.split('\n').length} 行，深色 ${vars.dark.split('\n').length} 行)\n`)
})

/** 没有宿主变量就没法验主题：说清原因和办法，再用非零码退出，让跑验证的人当场看见。 */
function missingStylebook(why) {
  process.stdout.write(`\n预览台退出——${why}\n`)
  process.stdout.write('验证要用宿主的浅色/深色变量，它们在本仓库的 docs/design/设计语言-样式册.html 里。\n')
  process.stdout.write('  设 PANTHEON_STYLEBOOK 指向那份文件再跑，例如：\n')
  process.stdout.write('  PANTHEON_STYLEBOOK=/path/to/设计语言-样式册.html node scripts/verify.mjs\n\n')
  server.close()
  process.exit(2)
}
