// 把宿主这一半打成 host.js：内核、契约、DSH 适配层全部打进去，只把 @deepseek-ai/* 留在外面
// （它们由宿主自己提供，绝不能重复打包——重复打包会弄坏 Cordis 的单例）。
import { build } from 'esbuild'

await build({
  entryPoints: ['src/host/index.ts'],
  outfile: 'host.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['@deepseek-ai/*'],
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
})
