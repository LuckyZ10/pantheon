/**
 * 总目录：每支队伍一张卡片。点一张 → 翻到那张图纸（场景 j / k，第一版简做）。
 * “耳朵”预览、搜索、筛选第二步再做；这里只做“有几张显示几张、能翻、看得出在干什么”。
 */
import type { SheetSummary } from '../pantheon/types.ts'
import type { SheetStore } from './store.ts'

export function Toc({ store }: { store: SheetStore }) {
  const mother = store.sheets.find((s) => s.isMother)
  const sheets = store.sheets.filter((s) => !s.isMother)
  const need = sheets.reduce((n, s) => n + s.counts.needsYou, 0)
  return (
    <div className="pt-toc">
      <div className="wrap">
        <h2>图纸</h2>
        <div className="sub">图册里共 {sheets.length} 张图纸{need ? ` · 有 ${need} 件事需要你` : ''}</div>
        <div className="pt-mother">
          <b>母体 · 万神殿</b>
          <span style={{ color: 'var(--dsw-alias-label-secondary)' }}>所有图纸都继承它的圈和经验</span>
          <span className="pt-sp-tag">继承 {mother?.inherited ?? 3} 个圈</span>
          <span className="sp" />
        </div>
        {sheets.map((s) => <Row key={s.id} s={s} onOpen={() => store.openSheet(s.id)} />)}
      </div>
    </div>
  )
}

function Row({ s, onOpen }: { s: SheetSummary; onOpen: () => void }) {
  const c = s.counts
  const at = new Date(s.openedAt)
  const when = Number.isNaN(at.getTime()) ? '' : `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  return (
    <button type="button" className="pt-cardrow" onClick={onOpen}>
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
          <span className="pt-sp-tag">继承 {s.inherited} 个圈</span>
        </div>
        <div className="mt">{s.members.length} 位队员 · {when}打开</div>
      </div>
    </button>
  )
}
