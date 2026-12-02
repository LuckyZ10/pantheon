/**
 * 点开一个圈（ADR-017 ②）：本事 + 能调的几项。
 *
 * 现在只做契约里已有字段能撑住的部分：gives、settings。
 * 「点开先说的那句」（openNote）、「下面能调的只管万神殿队伍自己用多少」（adjustableNote）、最下面
 * 「跟队长 Hermes 说一句」的按钮（sheet.talkLabel）三个字段等后台那半进来再接，这里不自己拼话。
 *
 * 可调项：数字给数、选择给选项，按队员的那几项带队员名；改了发 domain.setSetting。
 * 每项都是“草稿 + 应用”（Athena 认可）：打“10”会先经过“1”，不能边打边发。
 * 界面收到推送才改显示值（契约总则 3），所以：
 *   - 没改的时候“应用”灰着；
 *   - 按下去写“正在办…”；办成了后台会推提示，这里在按钮旁给一句回执；
 *   - 没办成：框里的数回到后台认的值（不然看着像改成了），“应用”能再点，
 *     按钮旁边一个琥珀色的点加“再试一次”（06 §5.5：不显示英文、编号、红色报错）。
 */
import { useId, useState } from 'react'
import type { DomainView, NodeView, SettingView } from 'pantheon-contract'
import type { SheetStore } from './store.ts'

export function DomainPop({ domain, nodes, send, onClose }: {
  domain: DomainView
  nodes: NodeView[]
  send: SheetStore['send']
  onClose: () => void
}) {
  const titleId = useId()
  return (
    <section className="pt-pop pt-domain-pop" role="dialog" aria-labelledby={titleId}>
      <header>
        <h4 id={titleId}>{domain.name}</h4>
        <button type="button" className="pt-btn ghost" aria-label="关闭" autoFocus onClick={onClose}>✕</button>
      </header>
      <p>{domain.gives}</p>
      {domain.settings.map((setting) => (
        // 后台认的值一变（推送回写）就整项重来：草稿、回执、“再试一次”都跟着清掉
        <DomainSetting key={JSON.stringify([setting.key, setting.nodeId, setting.value])}
          domainId={domain.id} setting={setting} send={send}
          memberName={nodes.find((node) => node.id === setting.nodeId)?.name} />
      ))}
    </section>
  )
}

type Value = SettingView['value']
type Phase = 'idle' | 'saving' | 'done' | 'failed'

function DomainSetting({ domainId, setting, memberName, send }: {
  domainId: DomainView['id']
  setting: SettingView
  memberName?: string
  send: SheetStore['send']
}) {
  const id = useId()
  // 草稿存字串，不存数：人清空框重打的时候，读不出数，存数会把旧值顶回框里
  const [draft, setDraft] = useState(String(setting.value))
  const [phase, setPhase] = useState<Phase>('idle')
  // 没办成的那次填的数：按“再试一次”就再送它，不用人重打
  const [failedValue, setFailedValue] = useState<string | null>(null)
  const locked = setting.locked || (setting.scope === 'node' && !setting.nodeId)
  const parsed = setting.kind === 'number' ? Number(draft) : draft
  const dirty = setting.kind === 'number'
    ? draft.trim() !== '' && Number.isFinite(parsed) && parsed !== setting.value
    : draft !== setting.value
  // 办成之后到推送回来之前，草稿和后台认的值还不一样：这时不许再送第二遍
  const disabled = locked || phase === 'saving' || phase === 'done'
  const canApply = !disabled && dirty

  async function save(value: Value) {
    if (disabled) return
    setPhase('saving')
    const r = await send({
      type: 'domain.setSetting',
      payload: { domainId, key: setting.key, value, ...(setting.scope === 'node' ? { nodeId: setting.nodeId } : {}) },
    }).catch(() => null)
    if (r?.ok) {
      setPhase('done')
      return
    }
    // 回执拒绝和请求中断都要恢复控件，让人能重试刚才那一项。
    setDraft(String(setting.value))
    setFailedValue(String(value))
    setPhase('failed')
  }

  function apply() {
    if (canApply) void save(parsed)
  }

  function retry() {
    if (failedValue === null || disabled) return
    setDraft(failedValue)
    void save(setting.kind === 'number' ? Number(failedValue) : failedValue)
  }

  // 顺序：先“应用”；没办成的“再试一次”跟在它后面（Athena：写在“应用”旁边）
  const controls = (
    <>
      <button type="submit" className="pt-btn line" disabled={!canApply}>
        {phase === 'saving' ? '正在办…' : '应用'}
      </button>
      {phase === 'failed' && (
        <button type="button" className="pt-retry" onClick={retry}><i aria-hidden="true" />再试一次</button>
      )}
      {phase === 'done' && <span className="pt-receipt" role="status">办好了</span>}
    </>
  )

  return (
    <div className="pt-domain-setting">
      <label htmlFor={id}>{setting.scope === 'node' ? `${memberName ?? '队员'} · ` : ''}{setting.label}</label>
      {setting.kind === 'number' ? (
        <form onSubmit={(e) => { e.preventDefault(); apply() }}>
          <input id={id} type="number" required step="any" min={setting.min} max={setting.max}
            value={draft} disabled={disabled} onChange={(e) => setDraft(e.currentTarget.value)}
            aria-describedby={setting.unit ? `${id}-unit` : undefined} />
          {setting.unit && <span id={`${id}-unit`}>{setting.unit}</span>}
          {controls}
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); apply() }}>
          {/* 选择项也是“草稿 + 应用”：选了不等于送了 */}
          <select id={id} value={draft} disabled={disabled || !setting.choices?.length} onChange={(e) => setDraft(e.target.value)}>
            {/* 后台给的值不在选项里（或者根本没给选项）：也要显示得出来，不悄悄换成第一项 */}
            {!setting.choices?.some((choice) => choice.value === draft) && <option value={draft}>{draft}</option>}
            {setting.choices?.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
          </select>
          {controls}
        </form>
      )}
    </div>
  )
}
