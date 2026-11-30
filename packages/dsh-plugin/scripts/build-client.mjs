/**
 * 构建界面包：src/client/index.ts → client.js
 *
 * 产物的外壳是 DeepSeek Harness 认的“惰性工厂”（官方模板 templates/decoration/client.js）：
 *   window.__ModuleLoader__.load({ id: <包名>, factory(require) { ... return { inject, apply } } })
 * React 从宿主的模块表拿（require('react')），所以 react / react-dom 标 external，
 * 绝不私有打一份——两份 React 会让 Hook 失效。React Flow 是非基线依赖，私有打进包
 * （调研 A 第 1 节第 3 行：非基线的第三方库“私有打进自己的包”）。
 *
 * 零额外依赖：只用 esbuild。样式以字符串形式打进包，在 apply 里挂到 ctx.effect。
 */
import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..')
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

/** 宿主模块表基线（调研 A 第 1 节第 3 行）：这些从 require 拿，不打包 */
const EXTERNAL = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis', 'zod']

const result = await build({
  entryPoints: [join(pkgDir, 'src/client/index.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome110'],
  external: EXTERNAL,
  // React Flow 的样式当字符串读进来，和我们的样式一起在 apply 里挂、卸载时摘；
  // 不在模块顶层产生副作用（ui-plugin.md：factory 要无副作用）
  loader: { '.css': 'text' },
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  jsx: 'automatic',   // 和宿主模块表基线一致（含 react/jsx-runtime）；React Flow 自己也是这个运行时
  define: { 'process.env.NODE_ENV': '"production"' },
  write: false,
  logLevel: 'warning',
})

const body = result.outputFiles[0].text
const header = `// Generated from src/client by \`pnpm build\` (scripts/build-client.mjs). Do not edit by hand.\n`
// cjs 产物要用 module/exports，工厂里没有现成的，照 ds-bot 的 client.js 首页那样自己给一份
const wrapped = `${header}window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
const module = { exports: {} }
const exports = module.exports
${body}
    return module.exports;
  },
});
`
mkdirSync(pkgDir, { recursive: true })
writeFileSync(join(pkgDir, 'client.js'), wrapped)
process.stdout.write(`client.js written (${(wrapped.length / 1024).toFixed(1)} KiB)\n`)
