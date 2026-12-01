/**
 * 人话：所有给用户看的字都从这里出。
 *
 * 两条底线（contracts.md 总则 4、用词表）：
 *   1. 整句由内核写，不让模型写——模型的话可能带术语；
 *   2. 写好的整句出门前按用词表过一遍：禁用词能换的就换，换不掉的退回零件（谁、做了什么、
 *      动了什么），让界面兜底组句。英文、编号、错误码一个都不许漏到界面上。
 */
import type { Parts } from '../../contract/src/index.ts'

/** 一句人话 + 它的零件。 */
export interface Said {
  text: string
  parts: Parts
}

/** 禁用词 → 换成什么（用词表第八节里，单换一个词不会把句子弄坏的那些）。 */
const SWAPS: [RegExp, string][] = [
  [/节点|智能体/g, '队员'],
  [/数据流|超边|超图/g, '连线'],
  [/数据/g, '东西'],
  [/报错|异常/g, '遇到一个问题'],
  [/失败/g, '没做成'],
  [/超时/g, '等太久了'],
  [/日志/g, '过程记录'],
  [/磨合|协商/g, '商量'],
  [/大模型/g, 'AI'],
  [/预算/g, '次数上限'],
]

/** 换不掉、也不该出现的：英文缩写、错误码、程序里的词。「」里的是名字，不算。 */
const JARGON = /[A-Za-z_]{3,}|undefined|null|NaN|\[object|Error|\d{4,}/
const stripNames = (text: string): string => text.replaceAll(/「[^」]*」/g, '')

/**
 * 把一句写好的话过一遍用词表。整句能信就带回整句；信不过只带回零件和一句由零件拼的话。
 */
export function say(who: string, did: string, what: string, text: string): Said {
  let cleaned = text
  for (const [pattern, replacement] of SWAPS) cleaned = cleaned.replace(pattern, replacement)
  if (JARGON.test(stripNames(cleaned))) {
    // 整句里有换不掉的术语：不让它出门，用零件拼一句最朴素的。
    const fallback = `${who}${did}：${what}`
    return { text: JARGON.test(stripNames(fallback)) ? `${who}${did}` : fallback, parts: { who, did, what } }
  }
  return { text: cleaned, parts: { who, did, what } }
}

/** 名字放进书名号里，界面上到处是这个样子：「出图的」。 */
export const named = (name: string): string => `「${name}」`

/** 一句话里放一段用户或队员的原话：只留开头一小截，长的加省略号。 */
export const excerpt = (text: string, max = 18): string => (text.length > max ? `${text.slice(0, max)}…` : text)

/** 用了多久，说成人话：“40 秒”“1 分 20 秒”。 */
export function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} 分 ${seconds % 60} 秒`
}

// ---------- 状态怎么说 ----------
export const NODE_STATE_LABEL: Record<string, string> = {
  idle: '空闲',
  working: '正在工作',
  negotiating: '正在商量',
  'needs-you': '需要你',
  fixing: '正在改',
  done: '做好了',
  paused: '先停着',
  queued: '排队中',
  // 在等锁（W87）：永远不能画成“空闲”。
  'waiting-lock': '在等锁',
}

/** 在等的是哪一种锁，接在占着的人后面：「在等「会调研」改完那根线」。 */
export const LEASE_KIND_LABEL: Record<string, string> = {
  teammate: '手上的活',
  fact: '改完那样东西',
  workspace: '写完共用的那棵树',
  capacity: '空出席位',
}

export const SHEET_STATUS_LABEL: Record<string, string> = {
  idle: '一切正常',
  working: '正在工作',
  negotiating: '正在商量',
  'needs-you': '需要你',
  paused: '先停着',
  done: '做好了',
  assembling: '正在组队',
}

/** 批注的状态怎么说（hypergraph-model §2.5）。 */
export const ANNOTATION_STATUS_LABEL: Record<string, string> = {
  pending: '待看',
  fixing: '在改',
  done: '改好了',
  cancelled: '算了',
  open: '踩了',
  filled: '填好了',
  returned: '已交回母体',
}

/** 本事的名字，人话（hypergraph-model §2.8 工具箱第一版的清单）。 */
export const TOOL_LABEL: Record<string, string> = {
  'fs.read': '读文件',
  'fs.write': '写文件',
  'web.search': '上网查',
  'web.fetch': '读网页',
  'skill.use': '用工作台自带的技能',
  'file.deliver': '交出一份文件',
}

/** 认得的逻辑名给人话；认不得的只说“一项本事”，不把逻辑名漏到界面上。 */
export const toolLabel = (logical: string): string => TOOL_LABEL[logical] ?? '一项本事'
