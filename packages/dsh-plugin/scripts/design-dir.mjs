/**
 * 给人看的文件放哪：Athena 的样式册、导出来的图册预览。
 *
 * 先找本树的 docs/design/；本树还没有样式册、旁边又有共用的 team/docs/design/，就放那边。
 * 导出（export-preview.mjs）和截图自检（export-shots.mjs）要找同一个地方，所以单独放一个文件。
 * 想换地方：PANTHEON_DESIGN_DIR 环境变量。
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const STYLEBOOK_NAME = '设计语言-样式册.html'
export const PREVIEW_NAME = '图册预览.html'

export function designDir() {
  if (process.env.PANTHEON_DESIGN_DIR) return process.env.PANTHEON_DESIGN_DIR
  const inTree = join(repoDir, 'docs', 'design')
  const shared = join(repoDir, '..', 'docs', 'design')
  return existsSync(join(inTree, STYLEBOOK_NAME)) || !existsSync(shared) ? inTree : shared
}
