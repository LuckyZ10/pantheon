/**
 * 对话目标 → 真实队员编号。
 *
 * 一个人可能有几种“入口”（契约 §12.2）：
 *   - 队长：{ kind: 'captain' } 和 { kind: 'node', id: 队长的编号 } 是同一段对话
 *   - 圈主：{ kind: 'domain', id } 指这个圈的圈主；没有圈主时指母体队长（契约 §12.4、内核 resolveTarget），
 *     不是这张图纸的队长——悄悄改派是错误记录，以前这里这么写过
 * 推送规范目标是实际接话人的 { kind: 'node', id }，兼容期也可能来旧的 captain / domain。
 * 界面用当前图纸里的真实编号判断“是不是同一个人”，不把名字当编号、不写死 hermes。
 */
import type { ConversationTarget, SheetView } from 'pantheon-contract'

/** 这个目标在这张图纸里对应哪位队员；认不出返回 null */
export function resolveSpeaker(view: SheetView, t: ConversationTarget): string | null {
  if (t.kind === 'node') return view.nodes.some((n) => n.id === t.id) ? t.id : null
  if (t.kind === 'captain') return captainId(view)
  const d = [...view.own, view.captain, ...view.inherited].find((x) => x.id === t.id)
  if (!d) return null
  if (d.ownerId) return d.ownerId
  // 没有圈主：接话的是母体队长。他多半不在这张图纸上（项目图纸上看不到他的卡），是哪一位
  // 界面今天也拿不到（要等后台给 isMotherTeam 那半）。所以这里不乱指：认不出就是 null，
  // 宁可认不出，也不把本图纸队长的话算到他头上。面板认推送另有一条路：按 conversationId（契约 §12.5）。
  return null
}

export function captainId(view: SheetView): string | null {
  // 队长：kind === 'captain' 的那位；没有就退回队长框的 ownerId
  const byKind = view.nodes.find((n) => n.kind === 'captain')
  if (byKind) return byKind.id
  return view.captain?.ownerId ?? null
}

/** 两个目标在这张图纸里是不是同一个人 */
export function sameSpeaker(view: SheetView, a: ConversationTarget, b: ConversationTarget): boolean {
  const ra = resolveSpeaker(view, a)
  return ra !== null && ra === resolveSpeaker(view, b)
}

/** 显示用的名字：去掉平台内部的 [对话] 标记（契约 §12.1），不露出给用户 */
export function displayText(text: string): string {
  return text.replace(/^\s*\[对话\]\s*/, '')
}
