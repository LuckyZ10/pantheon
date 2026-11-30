/**
 * 界面包的客户端入口 —— DeepSeek Harness 加载的就是这里（经 client.js）。
 *
 * 这是整个界面里**唯一**碰 DSH 槽位的地方（ADR-011：界面只和 PantheonClient 说话）。
 * 两个规矩：
 *   1. 这里不 import 任何 @deepseek-ai/* 的运行时值，只用 ctx 上宿主给的服务。
 *   2. 真后台到的那天，只换 createClient() 里返回的那个对象，下面一行不改。
 */
// React Flow 自带的样式：esbuild 以 text 读入，和我们的样式一起挂（见 ui/styles.ts）
import flowCss from '@xyflow/react/dist/style.css'
import { createFakePantheonClient } from './pantheon/fake.ts'
import type { PantheonClient } from './pantheon/types.ts'
import { SheetPage } from './ui/SheetPage.tsx'
import { StatusRow } from './ui/StatusRow.tsx'
import { PanelIcon } from './ui/PanelIcon.tsx'
import { mountStyles } from './ui/styles.ts'

type Dispose = () => void
/** 宿主给的画面部件。只列我们用到的字段。 */
type Ctx = {
  slots: {
    /** 第二个参数：普通函数，或 yield 出清理函数的 generator（官方插件管理器的写法） */
    inject: (name: string, setup: () => Dispose | Generator<Dispose, void, unknown>) => unknown
    register: (opts: Record<string, unknown>, component: unknown) => Dispose
  }
  layout: { selectPanel: (id: string) => void }
  locale: { bind: (ns: string) => (key: string) => string }
  effect: (setup: () => Dispose, label: string) => void
}

export const PANEL_ID = 'pantheon-sheet'
/** 这些界面包要先到位，我们才注册槽位 */
export const inject = ['slots', 'layout', 'locale']

export function apply(ctx: Ctx): void {
  // 样式挂在 ctx.effect 上：卸载时一起摘掉（ui-plugin.md：资源放在 apply 里并返回清理函数）
  ctx.effect(() => mountStyles(flowCss), 'pantheon: styles')

  // 真后台到的那天，只换这一行
  const client: PantheonClient = createFakePantheonClient()

  const t = ctx.locale.bind('pantheon')

  // 中间整页：图纸页（带自己的对话面板）。main 是带 key 的槽位，key 用我们自己的 id。
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register(
      { name: 'main', key: PANEL_ID, locale: 'pantheon', inject: () => ({ client }) },
      SheetPage,
    )
  })

  // 左侧栏入口
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 1, label: () => t('panel'), locale: 'pantheon' },
      PanelIcon,
    ),
  )

  // 底部状态栏：一句话说清全局（契约总则 8）。占位者自控高度。
  ctx.slots.inject('shell.bottom', () =>
    ctx.slots.register({ name: 'shell.bottom', id: 'pantheon-status', order: 0, locale: 'pantheon', inject: () => ({ client }) }, StatusRow),
  )
}
