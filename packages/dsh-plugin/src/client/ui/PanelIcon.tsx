/** 左侧栏入口的图标：一道彩虹（Iris）。照宿主 sidebar 图标的画法：16×16，线宽 1.8，只用 currentColor */
export function PanelIcon() {
  return (
    <span className="pt-picon" aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <path d="M2 12a6 6 0 0 1 12 0" />
        <path d="M4.6 12a3.4 3.4 0 0 1 6.8 0" />
      </svg>
    </span>
  )
}
