/**
 * 图纸状态：界面唯一的数据来源。
 *
 * 三条规矩（contracts.md 总则 2、3、4）：
 *   - 所有读都是“快照 + 订阅”，没有“拉一下刷新”
 *   - 所有写都是命令；画面收到推送才改，命令的返回只用来报错
 *   - 界面不自己算队伍的状态，谁在干活、要不要你出手，全是后台给的
 *
 * 所以这里只有三样东西：当前的 SheetView、总目录的清单、一条条一次性提示。
 * 真后台到的那天，换的只是传进来的 PantheonClient。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AnnotationView,
  Command,
  CommandReceipt,
  ConversationTarget,
  NodeState,
  PantheonClient,
  Push,
  SheetId,
  SheetSummary,
  SheetView,
} from 'pantheon-contract'
import { commandFailed, readFailure, SHEET_OPEN_FAILED } from './loadError.ts'
import { onListRetry, retryListEverywhere } from './flowStore.ts'

export type Toast = { id: string; text: string; changeId?: string; undoable: boolean; at: number }

export type SheetStore = {
  client: PantheonClient
  /** 总目录 */
  sheets: SheetSummary[]
  /** 总目录读到没有：loading 还在读 / ready 读到了（哪怕是空的）/ failed 没读到。没读到时 sheets 不算数。 */
  sheetsState: 'loading' | 'ready' | 'failed'
  /** 没读到时后台让人做的事；读到了或还在读是空串 */
  sheetsHint: string
  /** 再读一次总目录 */
  retrySheets: () => void
  /** 现在打开的图纸；null = 在总目录 */
  current: SheetView | null
  toasts: Toast[]
  /** 正在跟谁说话；null = 面板关着 */
  talking: ConversationTarget | null
  openToc: () => void
  openSheet: (id: SheetId) => void
  talkTo: (t: ConversationTarget | null) => void
  send: (cmd: Command) => Promise<CommandReceipt>
  undo: (changeId?: string) => Promise<void>
  dismissToast: (id: string) => void
}

export function useSheetStore(client: PantheonClient): SheetStore {
  const [sheets, setSheets] = useState<SheetSummary[]>([])
  const [sheetsState, setSheetsState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [sheetsHint, setSheetsHint] = useState('')
  const [listAttempt, setListAttempt] = useState(0)
  const [current, setCurrent] = useState<SheetView | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [talking, setTalking] = useState<ConversationTarget | null>(null)
  const currentId = useRef<SheetId | null>(null)
  const seq = useRef(0)

  const addToast = useCallback((text: string, changeId?: string, undoable = !!changeId) => {
    const id = `t${seq.current++}`
    setToasts((t) => [...t.slice(-3), { id, text, changeId, undoable, at: Date.now() }])
    // 每条提示自己 4.5 秒后走
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500)
  }, [])

  // 总目录：打开就要。没读到就如实记下，不把空清单当成“图册是空的”。
  useEffect(() => {
    let alive = true
    setSheetsState('loading')
    setSheetsHint('')
    client.listSheets().then((l) => {
      if (!alive) return
      setSheets(l)
      setSheetsState('ready')
    }, (error: unknown) => {
      if (!alive) return
      // 以前这里把失败咽掉，界面就一直停在“一切正常 · 共 0 张”。
      setSheetsState('failed')
      setSheetsHint(readFailure(error).youCan)
    })
    return () => { alive = false }
  }, [client, listAttempt])

  const retrySheets = useCallback(() => retryListEverywhere(), [])

  // 底栏那棵树点了“再试一次”，这里也要重读
  useEffect(() => onListRetry(() => setListAttempt((n) => n + 1)), [])

  // 订阅：整个页面活着就一直订着（总目录页只用到 sheet.list / mother.changed，其余丢弃）
  useEffect(() => {
    return client.subscribe((p: Push) => {
      switch (p.kind) {
        case 'sheet.list':
          // 推送里带着清单，说明后台已经应答了：上一次没读到的事到此为止。
          setSheets(p.sheets)
          setSheetsState('ready')
          setSheetsHint('')
          break
        case 'sheet.changed':
          // 面板关着或看的是别的图纸：这份不是给我的
          if (currentId.current !== p.sheetId) break
          setCurrent(p.view)
          if (p.say) addToast(p.say, undefined, false)
          if (p.lost) addToast(p.lost, undefined, false)
          break
        case 'sheet.status':
          if (currentId.current !== p.sheetId) break
          setCurrent((v) => (v ? { ...v, statusLine: p.statusLine, sheet: { ...v.sheet, status: p.status } } : v))
          break
        case 'toast':
          if (currentId.current !== p.sheetId) break
          addToast(p.text, p.changeId, p.undoable)
          break
        case 'error':
          // 永远先说它们在怎么办，再说要不要你出手；界面上不出现英文和编号
          addToast(`${p.error.message}${p.error.whatYouCanDo ? ` · ${p.error.whatYouCanDo}` : ''}`, undefined, false)
          break
        default:
          // conversation / negotiation.turn / question / log / mother.changed：各自的部件自己订
          break
      }
    })
  }, [client, addToast])

  const openSheet = useCallback((id: SheetId) => {
    currentId.current = id
    setTalking(null)
    client.getSheet(id).then(setCurrent, () => addToast('这张图纸打不开了，回到总目录再点一次', undefined, false))
    // “打开”这个命令失败以前被咽掉：图纸画出来了，后台却不知道有人看着它，也没人说一声。
    // 回执 ok 时不弹（后台会推提示，见 send）；不 ok 或根本没送到才说。
    client.command(id, { type: 'sheet.open', payload: { id } }).then(
      (r) => { if (!r.ok) addToast(commandFailed(SHEET_OPEN_FAILED, r.error.message, r.error.whatYouCanDo ?? ''), undefined, false) },
      (error: unknown) => addToast(commandFailed(SHEET_OPEN_FAILED, readFailure(error).message, readFailure(error).youCan), undefined, false),
    )
  }, [client, addToast])

  const openToc = useCallback(() => {
    currentId.current = null
    setCurrent(null)
    setTalking(null)
  }, [])

  const send = useCallback(async (cmd: Command): Promise<CommandReceipt> => {
    const id = currentId.current
    if (!id) return { ok: false, error: { code: 'unknown', message: '先打开一张图纸', whatYouCanDo: '回到总目录点一张' } }
    const r = await client.command(id, cmd)
    // 契约总则 3：画面和提示都以推送为准，回执只用来报错。
    // 做成功时这里不弹——后台会推 toast；两边都弹就重了
    if (!r.ok) {
      addToast(`${r.error.message}${r.error.whatYouCanDo ? ` · ${r.error.whatYouCanDo}` : ''}`, undefined, false)
    }
    return r
  }, [client, addToast])

  const undo = useCallback(async (changeId?: string) => {
    await send({ type: 'undo', payload: changeId ? { changeId } : {} })
  }, [send])

  const dismissToast = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  return useMemo(
    () => ({ client, sheets, sheetsState, sheetsHint, retrySheets, current, toasts, talking, openToc, openSheet, talkTo: setTalking, send, undo, dismissToast }),
    [client, sheets, sheetsState, sheetsHint, retrySheets, current, toasts, talking, openToc, openSheet, send, undo, dismissToast],
  )
}

/** 状态角标 → 样式名。状态是后台给的，这里只决定长什么样。 */
export const badgeClass = (s: NodeState): string =>
  s === 'working' ? 'working'
  : s === 'negotiating' ? 'negotiating'
  : s === 'needs-you' ? 'needs-you'
  : s === 'fixing' ? 'fixing'
  : s === 'done' ? 'done'
  : s === 'paused' ? 'paused'
  : s === 'queued' ? 'queued'
  : 'idle'

/** 批注状态 → 纸条的样子 */
export const noteClass = (a: AnnotationView): string =>
  a.status === 'fixing' ? 'doing'
  : a.status === 'done' ? 'done'
  : a.status === 'cancelled' ? 'cancel'
  : 'wait'

/** 把日期写成“10:32” */
export const hm = (iso: string): string => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
