/**
 * 总目录：每支队伍一张卡片。点一张 → 翻到那张图纸（场景 j / k）。
 * “耳朵”预览、搜索第二步再做；这里只做“有几张显示几张、能翻、看得出在干什么”。
 *
 * 三种样子，不许混：
 *   还在读      → “正在读图册…”，不写数字
 *   读到了      → “图册里共 N 张图纸”（N 可以是 0，那是后台说的，不是我们猜的）
 *   没读到      → “没读到图册” + 后台让人做的事 + “再试一次”；卡片和数字都不画
 *
 * 卡片从上到下：序号（从 01 起）、缩略示意、队伍名、状态标、一句在干什么、几位队员、上次打开的时间（06 §1）。
 * 序号按后台给的顺序：母体那张排第一、占 01——哪张是母体，等后台给 isMotherTeam，界面不自己认。
 *
 * 一排筛选（06 §1）：全部 / 需要我的 / 正在商量 / 在等锁 / 空闲。
 * “在等锁”先不画：契约里还没有每张图纸在等锁的件数（counts.waitingLock），界面不自己数活；等后台给了再加。
 */
import { useState } from 'react'
import type { SheetSummary } from 'pantheon-contract'
import type { SheetStore } from './store.ts'
import { READ_FAILED, READ_LOADING, RETRY } from './loadError.ts'

type Filter = 'all' | 'mine' | 'talk' | 'idle'

/** 这张图纸此刻没有任何事在走：需要我、正在商量、正在工作都是 0（照抄后台的数） */
const isIdle = (s: SheetSummary) => !s.counts.needsYou && !s.counts.negotiating && !s.counts.working

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'mine', label: '需要我的' },
  { id: 'talk', label: '正在商量' },
  { id: 'idle', label: '空闲' },
]

function matches(s: SheetSummary, f: Filter): boolean {
  if (f === 'mine') return s.counts.needsYou > 0
  if (f === 'talk') return s.counts.negotiating > 0
  if (f === 'idle') return isIdle(s)
  return true
}

export function Toc({ store }: { store: SheetStore }) {
  const [filter, setFilter] = useState<Filter>('all')
  const sheets = store.sheets.filter((s) => !s.isMother)
  const need = sheets.reduce((n, s) => n + s.counts.needsYou, 0)
  const shown = sheets.filter((s) => matches(s, filter))
  if (store.sheetsState === 'failed') {
    return (
      <div className="pt-toc">
        <div className="wrap">
          <h2>总目录</h2>
          <div className="pt-offline" role="alert" data-state="failed">
            <b>{READ_FAILED}</b>
            <span>此刻不知道图册里有什么，所以这里什么都不写。{store.sheetsHint ? `${store.sheetsHint}。` : ''}</span>
            <button type="button" className="pt-btn line" onClick={store.retrySheets}>{RETRY}</button>
          </div>
        </div>
      </div>
    )
  }
  const count = store.sheetsState === 'loading' ? READ_LOADING : `图册里共 ${sheets.length} 张图纸${need ? ` · 有 ${need} 件事需要你` : ''}`
  return (
    <div className="pt-toc" data-state={store.sheetsState}>
      <div className="wrap">
        <h2>总目录</h2>
        <div className="sub">{count}</div>
        {/* 还在读、或一张都没有：不画筛选（没有东西可筛） */}
        {store.sheetsState === 'ready' && sheets.length > 0 && (
          <div className="pt-filters" role="group" aria-label="筛选">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label}{f.id === 'mine' && need ? ` ${sheets.filter((s) => s.counts.needsYou > 0).length} 张` : ''}
              </button>
            ))}
          </div>
        )}
        {shown.map((s) => <Row key={s.id} s={s} index={sheets.indexOf(s)} onOpen={() => store.openSheet(s.id)} />)}
        {store.sheetsState === 'ready' && sheets.length > 0 && shown.length === 0 && (
          <div className="sub">这一档里没有图纸。</div>
        )}
      </div>
    </div>
  )
}

function Row({ s, index, onOpen }: { s: SheetSummary; index: number; onOpen: () => void }) {
  const c = s.counts
  const at = new Date(s.openedAt)
  // 从没打开过（后台没给时间）就不写这一段
  const when = s.openedAt && !Number.isNaN(at.getTime()) ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : ''
  return (
    <button type="button" className="pt-cardrow" onClick={onOpen}>
      <span className="pt-seq" aria-label={`第 ${index + 1} 张`}>{String(index + 1).padStart(2, '0')}</span>
      <div className="pt-thumb" aria-hidden="true">
        {/* 缩略：只画几个方块示意，不是真缩略图（Athena 定案：耳朵预览不给缩略图） */}
        <i style={{ left: 12, top: 12, width: 36, height: 16 }} />
        <i style={{ left: 54, top: 30, width: 36, height: 16 }} />
        <i style={{ left: 76, top: 54, width: 36, height: 16 }} />
        <i style={{ left: 22, top: 50, width: 36, height: 16 }} />
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="nm">{s.name}</div>
        <div className="ds">{s.purpose}</div>
        <div className="ps">
          {s.status === 'assembling' ? <span className="pt-sp-tag busy"><i />正在组队</span>
            : c.needsYou ? <span className="pt-sp-tag need"><i />需要我 {c.needsYou}</span>
            : c.negotiating ? <span className="pt-sp-tag talk"><i />正在商量 {c.negotiating}</span>
            : c.working ? <span className="pt-sp-tag busy"><i />正在工作 {c.working}</span>
            : <span className="pt-sp-tag">一切正常</span>}
          {c.pendingPits > 0 && <span className="pt-sp-tag pit">有新坑 {c.pendingPits}</span>}
          {c.freshLessons > 0 && <span className="pt-sp-tag lesson">新经验 {c.freshLessons}</span>}
        </div>
        <div className="mt">{s.members.length} 位队员{when ? ` · 上次打开 ${when}` : ''}</div>
      </div>
    </button>
  )
}
