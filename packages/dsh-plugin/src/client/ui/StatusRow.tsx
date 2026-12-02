/**
 * 底部状态栏：宿主 shell.bottom 槽位，一句话说清全局（契约总则 8）。
 * 那句话是后台给的（SheetView.statusLine），界面只管亮哪种颜色的点。
 *
 * 它和图纸页是两棵 React 树，只能靠 PantheonClient 和那个小桥（flowStore.ts）：
 * 打开了哪张图纸 → 拉一次那句话；之后靠 sheet.status / sheet.changed 推送更新。
 *
 * 没打开图纸时说“图册里共 N 张图纸”——但 N 只有在读到了以后才能说：
 *   还在读 → “正在读图册…”；没读到 → “没读到图册” + 后台让人做的事 + “再试一次”。
 * 以前读取失败被咽掉，这里就一直写“一切正常 · 图册里共 0 张图纸”。
 */
import { useCallback, useEffect, useState } from 'react'
import type { PantheonClient, SheetStatus, SheetSummary } from 'pantheon-contract'
import { getBridgeSheet, onBridgeSheet, onListRetry, retryListEverywhere } from './flowStore.ts'
import { READ_FAILED, READ_LOADING, RETRY, SHEET_READ_FAILED, readFailure } from './loadError.ts'

export type StatusProps = { client: PantheonClient }

export function StatusRow({ client }: StatusProps) {
  const [sheets, setSheets] = useState<SheetSummary[]>([])
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [hint, setHint] = useState('')
  const [listAttempt, setListAttempt] = useState(0)
  const [line, setLine] = useState('')
  const [status, setStatus] = useState<SheetStatus>('idle')

  // 打开了一张图纸：拉它此刻的那句话（推送只给“变了以后”的）
  useEffect(() => {
    let alive = true
    const pull = () => {
      const id = getBridgeSheet()
      if (!id) { setLine(''); return }
      // 没读到也要说：以前这里静默，底栏就退回去说“图册里共 N 张”，像是什么都没发生
      client.getSheet(id).then((v) => { if (alive) { setLine(v.statusLine); setStatus(v.sheet.status) } }, (error: unknown) => {
        if (!alive) return
        setLine(`${SHEET_READ_FAILED}${readFailure(error).youCan ? ` · ${readFailure(error).youCan}` : ''}`)
        setStatus('idle')
      })
    }
    pull()
    return onBridgeSheet(pull)
  }, [client])

  useEffect(() => {
    let alive = true
    setListState('loading')
    setHint('')
    client.listSheets().then((l) => { if (alive) { setSheets(l); setListState('ready') } }, (error: unknown) => {
      if (!alive) return
      setListState('failed')
      setHint(readFailure(error).youCan)
    })
    const off = client.subscribe((p) => {
      if (p.kind === 'sheet.list') { setSheets(p.sheets); setListState('ready'); setHint('') }
      else if (p.kind === 'sheet.status' && p.sheetId === getBridgeSheet()) { setLine(p.statusLine); setStatus(p.status) }
      else if (p.kind === 'sheet.changed' && p.sheetId === getBridgeSheet()) { setLine(p.view.statusLine); setStatus(p.view.sheet.status) }
    })
    // 图纸页点了“再试一次”：这里也重读
    const offRetry = onListRetry(() => setListAttempt((n) => n + 1))
    return () => { alive = false; off(); offRetry() }
  }, [client, listAttempt])

  const retry = useCallback(() => retryListEverywhere(), [])

  const dot = listState === 'failed' ? 'need' : status === 'needs-you' ? 'need' : status === 'negotiating' ? 'talk' : status === 'working' ? 'busy' : status === 'done' ? '' : 'idle'
  const total = sheets.filter((s) => !s.isMother).length
  const need = sheets.reduce((n, s) => n + s.counts.needsYou, 0)
  return (
    <div className="pt-status" data-list={listState}>
      <span className={`dot ${dot}`} />
      {line ? <span>{line}</span>
        : listState === 'failed' ? (
          <>
            <span role="alert">{READ_FAILED}{hint ? ` · ${hint}` : ''}</span>
            <button type="button" className="pt-status-retry" onClick={retry}>{RETRY}</button>
          </>
        )
        : listState === 'loading' ? <span>{READ_LOADING}</span>
        : <span>{need ? `${need} 件事需要你定 · 图册里共 ${total} 张图纸` : `一切正常 · 图册里共 ${total} 张图纸`}</span>}
    </div>
  )
}
