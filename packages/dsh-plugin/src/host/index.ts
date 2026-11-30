/**
 * 宿主入口：DSH 加载这个包时，加载的就是这里（经 host.js）。
 * 真正的活都在 pantheon-dsh-adapter 里；这里只把它原样交出去。
 */
export { apply, inject, name } from '../../../dsh-adapter/src/index.ts'
export type { PantheonConfig } from '../../../dsh-adapter/src/index.ts'
