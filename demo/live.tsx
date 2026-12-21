import type { ReactNode } from 'react'
import type { StreamupComponents, Tags } from '../src/index.js'

/** The tags the demo's Markdown may use, with what each takes. */
export const tags: Tags = {
  card: ['title'],
  slider: ['label', 'min', 'max', 'step', 'v-model'],
  text: ['value'],
  button: ['v-on:click'],
}

export const components: StreamupComponents = {
  card: ({ title, children }: { title?: string; children?: ReactNode }) => (
    <section className="live-card">
      {title && <h4>{title}</h4>}
      {children}
    </section>
  ),
  slider: ({
    label,
    min,
    max,
    step,
    value,
    onValueChange,
  }: {
    label?: string
    min?: string
    max?: string
    step?: string
    value?: number
    onValueChange?: (value: number) => void
  }) => (
    <label className="live-slider">
      <span>
        {label} <b>{value}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value ?? 0}
        onChange={(event) => onValueChange?.(Number(event.target.value))}
      />
    </label>
  ),
  text: ({ value }: { value?: unknown }) => <span>{String(value ?? '')}</span>,
  button: ({
    onClick,
    children,
  }: {
    onClick?: () => void
    children?: ReactNode
  }) => (
    <button type="button" className="live-button" onClick={() => onClick?.()}>
      {children}
    </button>
  ),
}

export const LIVE_MARKDOWN = `## 贷款计算器

拖动下面的滑块，月供随之重算：状态在 QuickJS 里的 signal 中，每个绑定只在它读到的值变化时更新。

\`\`\`js live
const principal = signal(300000)
const years = signal(30)
const rate = signal(4.2)
const monthly = computed(() => {
  const r = rate() / 100 / 12
  return (principal() * r) / (1 - (1 + r) ** -(years() * 12))
})
\`\`\`

<card title="参数">

<slider label="贷款金额" min="50000" max="1000000" step="10000" v-model="principal"/>
<slider label="年限" min="5" max="30" step="1" v-model="years"/>
<slider label="年利率 %" min="1" max="8" step="0.1" v-model="rate"/>

</card>

每月还款 **<text :value="monthly().toFixed(0)"/>** 元，总利息 <text :value="(monthly() * years() * 12 - principal()).toFixed(0)"/> 元。

<button v-on:click="rate(3.5)">试试 3.5%</button>

脚本只在它的围栏闭合后运行一次；之后流进来的文字不会重置已经调好的滑块。`
