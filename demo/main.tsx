import * as words from '@pierre/words/html'
import {
  Profiler,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createRoot } from 'react-dom/client'
import { CodeBlock, type CodeBlockProps, Streamup } from '../src/index.js'
import { PeleRenderer } from '../src/pele/index.js'
import { createProgram } from '../src/quickjs/index.js'
import type { CaretShape, PacingConfig } from '../src/types.js'
import '../src/styles.css'
import './demo.css'
import GFM_MARKDOWN from './gfm.md?raw'
import { LIVE_MARKDOWN, components as liveComponents, tags } from './live.js'

const components = {
  ...liveComponents,
  'code-block': (props: CodeBlockProps) =>
    props.language === 'mermaid' ? (
      <PeleRenderer {...props} />
    ) : (
      <CodeBlock {...props} />
    ),
}

type DeliveryMode = 'steady' | 'burst'
type CaretOption = 'off' | CaretShape
type RunState = 'idle' | 'running' | 'paused' | 'done'

type PacingValues = Required<PacingConfig>

interface Controls {
  deliveryMode: DeliveryMode
  chunkSize: number
  intervalMs: number
  pacingEnabled: boolean
  pacing: PacingValues
  animated: boolean
  caret: CaretOption
  math: boolean
}

interface PerformanceStats {
  commits: number
  totalDuration: number
  lastDuration: number
  maxDuration: number
}

const DEFAULT_MARKDOWN = `# 一次回答是怎样“流”出来的

先别把流式输出想成一串快速出现的文字。对 UI 来说，它更像一个不断变化的小型文档：段落会长大，列表会补齐，代码围栏会在某个瞬间闭合，甚至一个链接也可能要等到 URL 到达后才变得完整。

## 这次观测的重点

- **输入节奏**：模拟模型或网络交付 token 的速度与突发程度
- **渲染节奏**：让 Streamup 用自适应 pacing 消化输入缓冲
- **视觉反馈**：观察淡入、光标和不完整 Markdown 的过渡

> 好的流式体验不是“越快越好”，而是在等待、追赶和完成之间保持稳定的阅读节奏。

\`\`\`tsx
function Answer({ markdown }: { markdown: string }) {
  return (
    <Streamup streaming animated caret="block">
      {markdown}
    </Streamup>
  )
}
\`\`\`

当输入突然加速时，缓冲区会变深，渲染器可以暂时追赶；当网络停顿时，它又会放慢，让已经到达的内容不会一下子被“吃完”。

行内公式也可以在同一个文档里参与流式解析：$E = mc^2$。等全部内容抵达后，这个页面会关闭 streaming 状态，清理掉光标和动画标记，留下普通的语义 HTML。

**现在请调整左侧参数，看看你的手机上哪一种节奏最舒服。**`

const LONG_MARKDOWN = `${DEFAULT_MARKDOWN}

## 再多一点内容

流式渲染的压力通常并不只来自字符数量。一个很长的文档还会包含更多块级元素、更多链接定义和更多需要重新解析的 Markdown 结构。可以把下面这组观察问题当作性能检查清单：

1. 页面滚动时，新增内容是否仍然顺滑？
2. 把 chunk 调大后，界面是更及时还是更跳跃？
3. 把 tick 调到 16ms，渲染开销是否明显上升？
4. 在突发输入下，缓冲区追赶完成后是否仍然保持稳定？

| 参数 | 负责什么 | 适合观察的现象 |
| --- | --- | --- |
| chunk | 每次网络到达的内容量 | 输入的颗粒感 |
| tick | 消费缓冲的时间粒度 | 更新频率与 CPU 开销 |
| normCps | 稳态显示速度 | 阅读节奏 |
| fastCps | 追赶突发缓冲 | 延迟是否能回落 |

这段文字会把文档长度拉高一些，适合在桌面浏览器的 Performance 面板和手机上分别观察。`

const CODE_MARKDOWN = `# 一个更像真实回答的代码流

我们先定义一个非常小的请求状态机。它不负责生成答案，只负责把已经到达的 Markdown 安全地交给视图层。

\`\`\`ts
type StreamState = 'idle' | 'reading' | 'done' | 'error'

async function readAnswer(response: Response, onChunk: (text: string) => void) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Response has no body')

  const decoder = new TextDecoder()
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    onChunk(decoder.decode(value, { stream: true }))
  }
}
\`\`\`

实际接入时，网络层可以以任意大小的 chunk 调用 \`onChunk\`，而渲染层只需要继续接收完整字符串。Streamup 会把输入缓冲和屏幕上的显示前缀解耦。

> 试试把左侧“输入模式”切到突发，再把 chunk 调大。你会看到渲染器先稳住视觉节奏，然后快速追赶积累的内容。

最后，等流结束后，所有不完整标记都会被移除，复制出来的内容不会包含视觉光标。`

const PRESETS = [
  { id: 'balanced', label: '综合回答', markdown: DEFAULT_MARKDOWN },
  { id: 'gfm', label: 'GFM 全览', markdown: GFM_MARKDOWN },
  { id: 'long', label: '长文档压力', markdown: LONG_MARKDOWN },
  { id: 'code', label: '代码回答', markdown: CODE_MARKDOWN },
  { id: 'live', label: '交互组件', markdown: LIVE_MARKDOWN },
] as const

const DEFAULT_CONTROLS: Controls = {
  deliveryMode: 'steady',
  chunkSize: 4,
  intervalMs: 38,
  pacingEnabled: true,
  pacing: {
    tickMs: 33,
    low: 5,
    high: 25,
    slowCps: 30,
    normCps: 60,
    fastCps: 60,
    scaleFast: true,
  },
  animated: true,
  caret: 'off',
  math: true,
}

const EMPTY_PERFORMANCE: PerformanceStats = {
  commits: 0,
  totalDuration: 0,
  lastDuration: 0,
  maxDuration: 0,
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function formatNumber(value: number, fractionDigits = 0): string {
  return value.toLocaleString('zh-CN', {
    maximumFractionDigits: fractionDigits,
    minimumFractionDigits: fractionDigits,
  })
}

function App() {
  const [sourceText, setSourceText] = useState(DEFAULT_MARKDOWN)
  const [receivedText, setReceivedText] = useState('')
  const [cursor, setCursor] = useState(0)
  const [runState, setRunState] = useState<RunState>('idle')
  const [controls, setControls] = useState(DEFAULT_CONTROLS)
  const [selectedPreset, setSelectedPreset] = useState('balanced')
  const [clock, setClock] = useState(0)
  const [renderStats, setRenderStats] =
    useState<PerformanceStats>(EMPTY_PERFORMANCE)

  const sourceRef = useRef(sourceText)
  sourceRef.current = sourceText
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  const runIdRef = useRef(0)
  const cursorRef = useRef(0)
  const timerRef = useRef<number | null>(null)
  const stepRef = useRef<(() => void) | null>(null)
  const startedAtRef = useRef<number | null>(null)
  const finishedAtRef = useRef<number | null>(null)
  const performanceRef = useRef<PerformanceStats>({ ...EMPTY_PERFORMANCE })

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const startStream = useCallback(() => {
    clearTimer()
    const runId = runIdRef.current + 1
    runIdRef.current = runId
    const codePoints = Array.from(sourceRef.current)
    const startedAt = globalThis.performance.now()

    cursorRef.current = 0
    startedAtRef.current = startedAt
    finishedAtRef.current = null
    performanceRef.current = { ...EMPTY_PERFORMANCE }
    setRenderStats({ ...EMPTY_PERFORMANCE })
    setCursor(0)
    setReceivedText('')
    setRunState('running')

    const step = () => {
      if (runId !== runIdRef.current) return

      const currentControls = controlsRef.current
      const currentCursor = cursorRef.current
      const nextCursor = Math.min(
        codePoints.length,
        currentCursor + Math.max(1, Math.round(currentControls.chunkSize)),
      )
      cursorRef.current = nextCursor
      setCursor(nextCursor)
      setReceivedText(codePoints.slice(0, nextCursor).join(''))

      if (nextCursor >= codePoints.length) {
        finishedAtRef.current = globalThis.performance.now()
        timerRef.current = null
        setRunState('done')
        return
      }

      const baseDelay = Math.max(8, currentControls.intervalMs)
      const delay =
        currentControls.deliveryMode === 'burst'
          ? currentCursor % 10 < 7
            ? Math.max(8, Math.round(baseDelay * 0.24))
            : Math.round(baseDelay * 4.5)
          : baseDelay
      timerRef.current = window.setTimeout(step, delay)
    }

    stepRef.current = step
    step()
  }, [clearTimer])

  const pauseStream = useCallback(() => {
    if (runState !== 'running') return
    clearTimer()
    setRunState('paused')
  }, [clearTimer, runState])

  const resumeStream = useCallback(() => {
    if (runState !== 'paused') return
    setRunState('running')
    stepRef.current?.()
  }, [runState])

  const resetStream = useCallback(() => {
    clearTimer()
    runIdRef.current += 1
    cursorRef.current = 0
    startedAtRef.current = null
    finishedAtRef.current = null
    stepRef.current = null
    setCursor(0)
    setReceivedText('')
    setRunState('idle')
    performanceRef.current = { ...EMPTY_PERFORMANCE }
    setRenderStats({ ...EMPTY_PERFORMANCE })
  }, [clearTimer])

  useEffect(() => {
    const timer = window.setTimeout(startStream, 240)
    return () => {
      window.clearTimeout(timer)
      clearTimer()
      runIdRef.current += 1
    }
  }, [clearTimer, startStream])

  useEffect(() => {
    const timer = window.setInterval(
      () => setClock(globalThis.performance.now()),
      100,
    )
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRenderStats({ ...performanceRef.current })
    }, 400)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    return () => clearTimer()
  }, [clearTimer])

  const updateControl = useCallback(
    <K extends keyof Controls>(key: K, value: Controls[K]) => {
      setControls((current) => ({ ...current, [key]: value }))
    },
    [],
  )

  const updatePacing = useCallback(
    <K extends keyof PacingValues>(key: K, value: PacingValues[K]) => {
      setControls((current) => ({
        ...current,
        pacing: { ...current.pacing, [key]: value },
      }))
    },
    [],
  )

  const selectPreset = useCallback(
    (presetId: string) => {
      const preset = PRESETS.find((item) => item.id === presetId)
      if (!preset) return
      setSelectedPreset(presetId)
      setSourceText(preset.markdown)
      resetStream()
    },
    [resetStream],
  )

  const handleProfiler = useCallback(
    (
      _id: string,
      _phase: 'mount' | 'update' | 'nested-update',
      actualDuration: number,
    ) => {
      const next = performanceRef.current
      next.commits += 1
      next.totalDuration += actualDuration
      next.lastDuration = actualDuration
      next.maxDuration = Math.max(next.maxDuration, actualDuration)
    },
    [],
  )

  const elapsed = useMemo(() => {
    if (startedAtRef.current === null) return 0
    const end = finishedAtRef.current ?? clock
    return Math.max(0, end - startedAtRef.current)
  }, [clock])

  const sourceLength = Array.from(sourceText).length
  const progress = sourceLength === 0 ? 0 : (cursor / sourceLength) * 100
  const receivedCps = elapsed > 0 ? cursor / (elapsed / 1000) : 0
  const averageRender =
    renderStats.commits > 0
      ? renderStats.totalDuration / renderStats.commits
      : 0
  const streamIsLive = runState === 'running' || runState === 'paused'
  const caret = controls.caret === 'off' ? undefined : controls.caret
  const pacing = controls.pacingEnabled ? controls.pacing : false

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Streamup Lab home">
          <span className="brand-mark">S</span>
          <span>
            <strong>streamup</strong>
            <small>LAB / STREAMING MARKDOWN</small>
          </span>
        </a>
        <div className="topbar-meta">
          <span className="live-dot" />
          <span>LOCAL BENCHMARK</span>
          <span className="version-chip">v1.4</span>
        </div>
      </header>

      <section className="intro" id="top">
        <div>
          <p className="eyebrow">
            RENDERING OBSERVATORY <span>✦</span>
          </p>
          <h1>
            把流式回复，<em>放慢看。</em>
          </h1>
          <p className="intro-copy">
            一个可以在手机上直接操作的 Streamup
            视觉与性能实验台。模拟网络输入，调节自适应消费速度，观察 Markdown
            在不完整状态下如何保持可读。
          </p>
        </div>
        <div className="intro-note">
          <span className="note-line" />
          <p>提示</p>
          <span>
            先试试「突发」输入，再把
            <br />
            <code>fastCps</code> 调到 <strong>240</strong>。
          </span>
        </div>
      </section>

      <section className="metric-strip" aria-label="stream metrics">
        <Metric
          label="STREAM STATUS"
          value={runState === 'running' ? 'RECEIVING' : runState.toUpperCase()}
          accent={runState === 'running'}
        />
        <Metric
          label="PROGRESS"
          value={`${formatNumber(progress, 1)}%`}
          detail={`${formatNumber(cursor)} / ${formatNumber(sourceLength)} cp`}
        />
        <Metric
          label="INPUT RATE"
          value={`${formatNumber(receivedCps, 1)} cp/s`}
          detail="simulated delivery"
        />
        <Metric
          label="LAST COMMIT"
          value={`${formatNumber(renderStats.lastDuration, 2)} ms`}
          detail={`${formatNumber(renderStats.commits)} commits`}
        />
      </section>

      <div className="workspace-grid">
        <aside className="control-panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">CONTROL DECK</p>
              <h2>调整实验参数</h2>
            </div>
            <span className={`state-badge state-${runState}`}>
              <span />{' '}
              {runState === 'running'
                ? '流式中'
                : runState === 'paused'
                  ? '已暂停'
                  : runState === 'done'
                    ? '已完成'
                    : '待开始'}
            </span>
          </div>

          <div className="run-actions">
            <button
              className="button button-primary"
              type="button"
              onClick={startStream}
            >
              <span className="button-icon">↗</span>
              {runState === 'running' ? '重新开始' : '开始流式'}
            </button>
            {runState === 'running' ? (
              <button
                className="button button-quiet"
                type="button"
                onClick={pauseStream}
              >
                暂停
              </button>
            ) : runState === 'paused' ? (
              <button
                className="button button-quiet"
                type="button"
                onClick={resumeStream}
              >
                继续
              </button>
            ) : (
              <button
                className="button button-quiet"
                type="button"
                onClick={resetStream}
              >
                清空
              </button>
            )}
          </div>

          <ControlSection title="输入源" number="01">
            <label className="field-label" htmlFor="preset">
              预设文档
            </label>
            <select
              id="preset"
              value={selectedPreset}
              onChange={(event) => selectPreset(event.target.value)}
            >
              {PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
            <label className="field-label" htmlFor="source">
              Markdown 输入
            </label>
            <textarea
              id="source"
              value={sourceText}
              onChange={(event) => {
                setSelectedPreset('custom')
                setSourceText(event.target.value)
              }}
              spellCheck={false}
              rows={6}
            />
            <p className="field-hint">
              修改后点击“开始流式”应用。支持 Markdown、代码和公式。
            </p>
          </ControlSection>

          <ControlSection title="输入节奏" number="02">
            <fieldset className="segmented-control" aria-label="delivery mode">
              <button
                className={controls.deliveryMode === 'steady' ? 'selected' : ''}
                type="button"
                onClick={() => updateControl('deliveryMode', 'steady')}
              >
                平滑输入
              </button>
              <button
                className={controls.deliveryMode === 'burst' ? 'selected' : ''}
                type="button"
                onClick={() => updateControl('deliveryMode', 'burst')}
              >
                突发输入
              </button>
            </fieldset>
            <NumberField
              label="每次 chunk"
              suffix="cp"
              value={controls.chunkSize}
              min={1}
              max={80}
              step={1}
              onChange={(value) =>
                updateControl('chunkSize', clamp(value, 1, 80))
              }
            />
            <NumberField
              label="基础间隔"
              suffix="ms"
              value={controls.intervalMs}
              min={8}
              max={1000}
              step={1}
              onChange={(value) =>
                updateControl('intervalMs', clamp(value, 8, 1000))
              }
            />
            <p className="field-hint">
              突发模式会交替制造短 burst 和较长 pause，模拟网络 chunk 抖动。
            </p>
          </ControlSection>

          <ControlSection title="Streamup pacing" number="03">
            <Toggle
              label="启用自适应 pacing"
              checked={controls.pacingEnabled}
              onChange={(value) => updateControl('pacingEnabled', value)}
            />
            <div
              className={`pacing-fields ${controls.pacingEnabled ? '' : 'disabled'}`}
            >
              <NumberField
                label="tickMs"
                value={controls.pacing.tickMs}
                min={1}
                max={250}
                step={1}
                onChange={(value) =>
                  updatePacing('tickMs', clamp(value, 1, 250))
                }
              />
              <NumberField
                label="low"
                suffix="cp"
                value={controls.pacing.low}
                min={0}
                max={500}
                step={1}
                onChange={(value) => updatePacing('low', clamp(value, 0, 500))}
              />
              <NumberField
                label="high"
                suffix="cp"
                value={controls.pacing.high}
                min={1}
                max={1000}
                step={1}
                onChange={(value) =>
                  updatePacing('high', clamp(value, 1, 1000))
                }
              />
              <NumberField
                label="slowCps"
                suffix="cp/s"
                value={controls.pacing.slowCps}
                min={0}
                max={1000}
                step={1}
                onChange={(value) =>
                  updatePacing('slowCps', clamp(value, 0, 1000))
                }
              />
              <NumberField
                label="normCps"
                suffix="cp/s"
                value={controls.pacing.normCps}
                min={0}
                max={2000}
                step={1}
                onChange={(value) =>
                  updatePacing('normCps', clamp(value, 0, 2000))
                }
              />
              <NumberField
                label="fastCps"
                suffix="cp/s"
                value={controls.pacing.fastCps}
                min={0}
                max={5000}
                step={1}
                onChange={(value) =>
                  updatePacing('fastCps', clamp(value, 0, 5000))
                }
              />
              <Toggle
                label="scaleFast"
                checked={controls.pacing.scaleFast}
                onChange={(value) => updatePacing('scaleFast', value)}
              />
            </div>
            {!controls.pacingEnabled && (
              <p className="field-hint warning">
                pacing 关闭：每个输入 chunk 会同步渲染。
              </p>
            )}
          </ControlSection>

          <ControlSection title="视觉效果" number="04">
            <Toggle
              label="Animated fade"
              checked={controls.animated}
              onChange={(value) => updateControl('animated', value)}
            />
            <div className="select-line">
              <span>Caret</span>
              <select
                value={controls.caret}
                onChange={(event) =>
                  updateControl('caret', event.target.value as CaretOption)
                }
              >
                <option value="off">关闭</option>
                <option value="block">Block ▍</option>
                <option value="circle">Circle ●</option>
              </select>
            </div>
            <Toggle
              label="Math 公式解析"
              checked={controls.math}
              onChange={(value) => updateControl('math', value)}
            />
          </ControlSection>
        </aside>

        <section className="preview-panel">
          <div className="preview-toolbar">
            <div className="toolbar-title">
              <span className="window-dots">
                <i />
                <i />
                <i />
              </span>
              <span>assistant / response.md</span>
            </div>
            <div className="toolbar-actions">
              <span className="toolbar-tag">
                {controls.pacingEnabled ? 'PACED' : 'SYNC'}
              </span>
              <span className="toolbar-tag toolbar-tag-muted">
                {formatNumber(elapsed / 1000, 1)}s
              </span>
            </div>
          </div>
          <div className="preview-stage">
            {receivedText.length === 0 && runState === 'idle' ? (
              <div className="empty-state">
                <span className="empty-orbit">S</span>
                <p>准备好观察一次流式回答了吗？</p>
                <button type="button" onClick={startStream}>
                  开始实验 <span>↗</span>
                </button>
              </div>
            ) : (
              <Profiler id="streamup-preview" onRender={handleProfiler}>
                <div className="markdown-body">
                  <Streamup
                    words={words}
                    streaming={streamIsLive}
                    pacing={pacing}
                    animated={controls.animated}
                    caret={caret}
                    math={controls.math}
                    tags={tags}
                    components={components}
                    program={createProgram}
                  >
                    {receivedText}
                  </Streamup>
                </div>
              </Profiler>
            )}
          </div>
          <div className="preview-footer">
            <div className="progress-track">
              <span style={{ width: `${progress}%` }} />
            </div>
            <div className="footer-line">
              <span>
                {runState === 'running'
                  ? 'Receiving response…'
                  : runState === 'paused'
                    ? 'Stream paused'
                    : runState === 'done'
                      ? 'Response complete'
                      : 'Waiting to start'}
              </span>
              <span>
                {formatNumber(cursor)} / {formatNumber(sourceLength)} code
                points
              </span>
            </div>
          </div>
        </section>
      </div>

      <section className="telemetry-grid">
        <div className="telemetry-card telemetry-card-wide">
          <div className="telemetry-card-title">
            <span>RENDER TELEMETRY</span>
            <span className="telemetry-live">● LIVE</span>
          </div>
          <div className="telemetry-values">
            <TelemetryValue
              label="AVG COMMIT"
              value={`${formatNumber(averageRender, 2)} ms`}
            />
            <TelemetryValue
              label="PEAK COMMIT"
              value={`${formatNumber(renderStats.maxDuration, 2)} ms`}
            />
            <TelemetryValue
              label="TOTAL RENDER"
              value={`${formatNumber(renderStats.totalDuration, 1)} ms`}
            />
          </div>
          <div className="micro-bars" aria-hidden="true">
            {[
              18, 28, 22, 40, 34, 58, 42, 52, 38, 68, 48, 76, 62, 88, 72, 54,
              82, 66, 96, 78, 100, 84, 92, 68, 86, 74, 98, 80, 90, 72,
            ].map((height, index) => (
              <i key={index} style={{ height: `${height}%` }} />
            ))}
          </div>
        </div>
        <div className="telemetry-card">
          <div className="telemetry-card-title">ACTIVE CONFIG</div>
          <div className="config-readout">
            <span>
              <b>delivery</b>
              <code>{controls.deliveryMode}</code>
            </span>
            <span>
              <b>chunk</b>
              <code>{controls.chunkSize} cp</code>
            </span>
            <span>
              <b>tick</b>
              <code>
                {controls.pacingEnabled
                  ? `${controls.pacing.tickMs} ms`
                  : 'off'}
              </code>
            </span>
            <span>
              <b>effects</b>
              <code>
                {[
                  controls.animated && 'fade',
                  caret && 'caret',
                  controls.math && 'math',
                ]
                  .filter(Boolean)
                  .join(' · ') || 'none'}
              </code>
            </span>
          </div>
        </div>
      </section>

      <footer className="page-footer">
        <span>STREAMUP LABORATORY / LOCAL ONLY</span>
        <span>Input is simulated · no network request</span>
      </footer>
    </main>
  )
}

function Metric({
  label,
  value,
  detail,
  accent = false,
}: {
  label: string
  value: string
  detail?: string
  accent?: boolean
}) {
  return (
    <div className="metric">
      <p>{label}</p>
      <strong className={accent ? 'accent' : ''}>{value}</strong>
      {detail && <span>{detail}</span>}
    </div>
  )
}

function ControlSection({
  title,
  number,
  children,
}: {
  title: string
  number: string
  children: React.ReactNode
}) {
  return (
    <section className="control-section">
      <div className="control-section-heading">
        <span>{number}</span>
        <h3>{title}</h3>
      </div>
      {children}
    </section>
  )
}

function NumberField({
  label,
  suffix,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string
  suffix?: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}) {
  return (
    <label className="number-field">
      <span>{label}</span>
      <span className="number-input-wrap">
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(event) => {
            const next = Number(event.target.value)
            if (Number.isFinite(next)) onChange(next)
          }}
        />
        {suffix && <small>{suffix}</small>}
      </span>
    </label>
  )
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle-ui" aria-hidden="true" />
    </label>
  )
}

function TelemetryValue({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<App />)
