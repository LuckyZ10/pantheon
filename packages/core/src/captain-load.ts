/**
 * 队长的负荷：三个数 → 一个级别（negotiation-runtime §3.9，W87）。
 *
 * 纯逻辑，不碰储物柜、不碰宿主。判级的规则只有这一处出处，界面和母体队长都从这儿拿结果，不各自再算。
 *
 * 第一周的线：
 *   watch 留意：unreadReports ≥ 3，或 openDelegations ≥ 6
 *   over  过载：unreadReports ≥ 5，或 openDelegations ≥ 10，
 *                或（unreadReports ≥ 1 且 silence ≥ 10 分钟）
 * 过载压过留意：一条满足 over 就不看 watch 了。
 */
import type { CaptainLoad } from '../../contract/src/index.ts'

/** 第一周的线（§3.9）。这是唯一出处：内核判，界面照抄 level、不自己算。跑一周按记录调。 */
export const CAPTAIN_LOAD_THRESHOLDS = {
  watch: { unreadReports: 3, openDelegations: 6 },
  over: { unreadReports: 5, openDelegations: 10, silenceSeconds: 10 * 60 },
} as const

export interface LoadCounts {
  unreadReports: number
  openDelegations: number
  /** 距上次干完一轮多少秒。读不到给 undefined——不算静默，不拿 0 冒充“刚干完”。 */
  silenceSeconds: number | undefined
}

export function judgeCaptainLoad(counts: LoadCounts): CaptainLoad {
  const { unreadReports: u, openDelegations: o, silenceSeconds: s } = counts
  const t = CAPTAIN_LOAD_THRESHOLDS
  // 静默只有在“还有没读的回报”时才算问题：没事可做时的安静不是问题（§3.9 原文）。
  const silentTooLong = u >= 1 && s !== undefined && s >= t.over.silenceSeconds
  const over = u >= t.over.unreadReports || o >= t.over.openDelegations || silentTooLong
  if (over) return { ...counts, silenceSeconds: s ?? 0, level: 'over' }
  const watch = u >= t.watch.unreadReports || o >= t.watch.openDelegations
  return { ...counts, silenceSeconds: s ?? 0, level: watch ? 'watch' : 'ok' }
}

/** 三个数说成半句人话，不带图纸名、不带句号（给母体队长的那句话和图纸状态栏拼用）：“压着 7 条回报没读、8 件活没收回，已静默 12 分钟”。 */
export function describeCounts(load: CaptainLoad): string {
  const minutes = Math.floor(load.silenceSeconds / 60)
  const silent = load.unreadReports >= 1 && minutes >= 1 ? `，已静默 ${minutes} 分钟` : ''
  return `压着 ${load.unreadReports} 条回报没读、${load.openDelegations} 件活没收回${silent}`
}

/** 把级别和三个数说成一句人话，给母体队长看（“「做 PPT」的队长压着 7 条回报没读、8 件活没收回，已静默 12 分钟”）。 */
export function describeCaptainLoad(sheetName: string, load: CaptainLoad): string {
  return `「${sheetName}」的队长${describeCounts(load)}。`
}

/** 两次“过载”报告之间至少隔多久（§3.9：一直过线，每 30 分钟最多再报一次）。 */
export const LOAD_REPORT_INTERVAL_MS = 30 * 60 * 1000

/**
 * 该不该报？规则（§3.9“不刷屏”）：
 *   - 过线报一次；一直过线，每 30 分钟最多再报一次；
 *   - 回到线下报一次“缓解了”；
 *   - 没变化、也没到再报的时候：不报。
 */
export function shouldReport(
  nowLevel: CaptainLoad['level'],
  last: { level: CaptainLoad['level']; at: number } | undefined,
  now: number,
): 'report' | 'eased' | 'quiet' {
  if (nowLevel === 'over') {
    if (last === undefined || last.level !== 'over') return 'report'
    return now - last.at >= LOAD_REPORT_INTERVAL_MS ? 'report' : 'quiet'
  }
  // 现在不过载：上一次是过载，就报一次“缓解了”；否则不响。
  return last?.level === 'over' ? 'eased' : 'quiet'
}
