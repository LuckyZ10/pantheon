/**
 * 一次读取没成时，界面上该说的那句话。
 *
 * 为什么要有它：契约里“没读到”和“读到了、是空的”是两回事，界面以前把两者都画成
 * “一切正常 · 共 0 张”，还在母体一条上写死“继承 3 个圈”——没读到就报正常、编数字，
 * 是这个界面最不该犯的错。所以失败时只说两件事：没读到，和后台让人做什么。
 * 后台给了人话就照抄（PantheonClientError 的 message / whatYouCanDo），没给就说自己的兜底。
 */
export const READ_FAILED = '没读到图册'
export const READ_LOADING = '正在读图册…'
/** 打开了一张图纸，但它的那句话没读到（和“图册没读到”是两回事：这里知道有哪些图纸，只是这张此刻的话拿不到） */
export const SHEET_READ_FAILED = '这张图纸的状态暂时读不出来'
/** 打开图纸这个动作后台没接住；图纸画得出来，但后台不知道有人正看着它 */
export const SHEET_OPEN_FAILED = '没能告诉后台你打开了这张图纸'
/** 写批注小窗里常用的话没读到；不影响自己写 */
export const PHRASES_FAILED = '常用的话暂时读不出来，可以直接写'
export const RETRY = '再试一次'

/** 后台给的人话（有就带上“你能做什么”），没有就返回空串。 */
export const readFailure = (error: unknown): { message: string; youCan: string } => {
  if (typeof error === 'object' && error !== null) {
    const e = error as { message?: unknown; whatYouCanDo?: unknown }
    const message = typeof e.message === 'string' ? e.message.trim() : ''
    const youCan = typeof e.whatYouCanDo === 'string' ? e.whatYouCanDo.trim() : ''
    if (message) return { message, youCan }
  }
  return { message: READ_FAILED, youCan: '过一会儿再试' }
}

/** 一条命令没成时提示条上的那句话：先说哪件事没成，再带上后台给的人话。后台的话和我们的兜底撞词时只留一句。 */
export const commandFailed = (what: string, message: string, youCan: string): string => {
  const detail = [message, youCan].filter((s) => s && s !== what && !what.includes(s)).join(' · ')
  return detail ? `${what} · ${detail}` : what
}
