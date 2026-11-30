/**
 * 两个槽位之间传话的地方。
 *
 * 图纸页（main 槽位）和底部状态栏（shell.bottom 槽位）是宿主分别渲染的两棵 React 树，
 * 传不了 props。页面打开一张图纸时把 id 记在这里；状态栏看到 id 变了就去拉那张图纸。
 * 连线（自定义 edge）也从这里拿 store 来发命令。
 */
import type { SheetStore } from './store.ts'

let store: SheetStore | null = null
let sheetId: string | null = null
const listeners = new Set<() => void>()

export function setFlowStore(s: SheetStore | null): void { store = s }

export function getFlowStore(): SheetStore | null { return store }

export function setBridgeSheet(id: string | null): void {
  if (sheetId === id) return
  sheetId = id
  listeners.forEach((l) => l())
}

export function getBridgeSheet(): string | null { return sheetId }

/** 订阅“打开了哪张图纸”；返回退订函数 */
export function onBridgeSheet(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
