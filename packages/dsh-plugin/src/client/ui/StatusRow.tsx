/**
 * 底部状态栏：宿主 shell.bottom 槽位，一句话说清全局（契约总则 8）。
 * 那句话是后台给的（SheetView.statusLine），界面只管亮哪种颜色的点。
 *
 * 它和图纸页是两棵 React 树，只能靠 PantheonClient 和那个小桥（flowStore.ts）：
 * 打开了哪张图纸 → 拉一次那句话；之后靠 sheet.status / sheet.changed 推送更新。
 * 没打开图纸时说“图册里共 N 张图纸”。
 */
import { useEffect, useState } from 'react'
import type { PantheonClient, SheetStatus, SheetSummary } from '../pantheon/types.ts'
import { getBridgeSheet, onBridgeSheet } from './flowStore.ts'

export type StatusProps = { client: PantheonClient }

export function StatusRow({ client }: StatusProps) {
  const [sheets, setSheets] = useState<SheetSummary[]>([])
  const [line, setLine] = useState('')
  const [status, setStatus] = useState<SheetStatus>('idle')

  // 打开了一张图纸：拉它此刻的那句话（推送只给“变了以后”的）
  useEffect(() => {
    let alive = true
    const pull = () => {
      const id = getBridgeSheet()
      if (!id) { setLine(''); return }
      client.getSheet(id).then((v) => { if (alive) { setLine(v.statusLine); setStatus(v.sheet.status) } }, () => {})
    }
    pull()
    return onBridgeSheet(pull)
  }, [client])

  useEffect(() => {
    let alive = true
    client.listSheets().then((l) => { if (alive) setSheets(l) }, () => {})
    const off = client.subscribe((p) => {
      if (p.kind === 'sheet.list') setSheets(p.sheets)
      else if (p.kind === 'sheet.status' && p.sheetId === getBridgeSheet()) { setLine(p.statusLine); setStatus(p.status) }
      else if (p.kind === 'sheet.changed' && p.sheetId === getBridgeSheet()) { setLine(p.view.statusLine); setStatus(p.view.sheet.status) }
    })
    return () => { alive = false; off() }
  }, [client])

  const dot = status === 'needs-you' ? 'need' : status === 'negotiating' ? 'talk' : status === 'working' ? 'busy' : status === 'done' ? '' : 'idle'
  const total = sheets.filter((s) => !s.isMother).length
  const need = sheets.reduce((n, s) => n + s.counts.needsYou, 0)
  return (
    <div className="pt-status">
      <span className={`dot ${dot}`} />
      <span>{line || (need ? `${need} 件事需要你定 · 图册里共 ${total} 张图纸` : `一切正常 · 图册里共 ${total} 张图纸`)}</span>
    </div>
  )
}
