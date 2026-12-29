import type { Root } from 'hast'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'
import { CodeBlock } from './code-block.js'
import { FootnoteProvider, FootnoteRef } from './footnote/footnote-ref.js'
import { FOOTNOTE_REF_TAG } from './footnote/inline-footnotes.js'
import { createHastRenderer } from './hast/index.js'
import { Bound, Each, LiveContext } from './live/bound.js'
import { BOUND_TAG, EACH_TAG } from './live/directives.js'
import type { Program } from './live/program.js'
import { pastHidden } from './live/source.js'
import { CODE_BLOCK_TAG } from './parse/code-blocks.js'
import { pastFormula } from './parse/pending.js'
import { FORMULA_TAG, TASK_CHECKBOX_TAG } from './parse/render-block.js'
import type {
  PacingConfig,
  StreamupComponents,
  StreamupProps,
} from './types.js'
import type { PacingOptions } from './usePacedStream.js'
import { usePacedStream } from './usePacedStream.js'

/**
 * `fastCps` equals `normCps`, so the rate has no step for the buffer to swing
 * around: above `high` it follows the buffer, and the text stays the same
 * `high / fastCps` seconds, about 0.4, behind a network of any speed.
 */
const DEFAULT_PACING = {
  tickMs: 33,
  low: 5,
  high: 25,
  slowCps: 30,
  normCps: 60,
  fastCps: 60,
  scaleFast: true,
}

function resolvePacing(
  pacing: PacingConfig | boolean | undefined,
): PacingOptions {
  if (pacing === false) return { ...DEFAULT_PACING, tickMs: 0, always: false }
  if (pacing === true || pacing === undefined)
    return { ...DEFAULT_PACING, always: pacing === true }
  return {
    tickMs: pacing.tickMs ?? DEFAULT_PACING.tickMs,
    low: pacing.low ?? DEFAULT_PACING.low,
    high: pacing.high ?? DEFAULT_PACING.high,
    slowCps: pacing.slowCps ?? DEFAULT_PACING.slowCps,
    normCps: pacing.normCps ?? DEFAULT_PACING.normCps,
    fastCps: pacing.fastCps ?? DEFAULT_PACING.fastCps,
    scaleFast: pacing.scaleFast ?? DEFAULT_PACING.scaleFast,
    always: true,
  }
}

export function Streamup({
  words,
  children,
  streaming = false,
  pacing,
  components,
  math = true,
  footnotes = 'section',
  animated = false,
  caret,
  tags,
  program: createProgram,
}: StreamupProps) {
  const markdown = children ?? ''
  const past = useCallback(
    (text: string, end: number) => {
      const shown = math ? pastFormula(text, end) : end
      return tags ? pastHidden(text, shown, tags) : shown
    },
    [math, tags],
  )
  const source = usePacedStream(
    markdown,
    streaming,
    resolvePacing(pacing),
    past,
  )
  // More is coming until the stream ends and pacing has revealed all of it.
  const live = streaming || source !== markdown
  const hasProgram = createProgram !== undefined

  const renderComponents = useMemo<StreamupComponents>(
    () => ({
      [CODE_BLOCK_TAG]: CodeBlock,
      ...components,
      ...(footnotes === 'inline' && { [FOOTNOTE_REF_TAG]: FootnoteRef }),
      [BOUND_TAG]: Bound,
      [EACH_TAG]: Each,
    }),
    [components, footnotes],
  )
  const componentTags = useMemo(
    () => new Set(Object.keys(renderComponents)),
    [renderComponents],
  )
  const jsxComponents = useMemo(
    () => ({
      [FORMULA_TAG]: 'svg',
      [TASK_CHECKBOX_TAG]:
        (tags && 'input' in tags ? undefined : renderComponents.input) ??
        'input',
      ...renderComponents,
    }),
    [renderComponents, tags],
  )

  const hastRenderer = useMemo(() => createHastRenderer(words), [words])
  useEffect(() => () => hastRenderer.dispose(), [hastRenderer])

  const hast = useMemo(
    () =>
      hastRenderer.render(source, {
        incomplete: live,
        math,
        footnotes,
        animated,
        caret,
        tags,
        program: hasProgram,
        components: componentTags,
      }),
    [
      hastRenderer,
      source,
      live,
      math,
      footnotes,
      animated,
      caret,
      tags,
      hasProgram,
      componentTags,
    ],
  )

  // Map each HAST block to its React element, reusing elements for unchanged
  // block trees so DOM identity and inline footnote subscriptions stay stable.
  const elementCacheRef = useRef({
    components: jsxComponents,
    map: new Map<Root, ReactNode>(),
  })
  const rendered = useMemo(() => {
    if (elementCacheRef.current.components !== jsxComponents) {
      elementCacheRef.current = {
        components: jsxComponents,
        map: new Map(),
      }
    }
    const cache = elementCacheRef.current.map
    const next = new Map<Root, ReactNode>()
    const toElement = (tree: Root): ReactNode => {
      let element = cache.get(tree)
      if (element === undefined) {
        element = toJsxRuntime(tree, {
          Fragment,
          components: jsxComponents,
          ignoreInvalidStyle: true,
          jsx,
          jsxs,
          passKeys: true,
          passNode: true,
        })
      }
      next.set(tree, element)
      return element
    }
    const result = {
      blocks: hast.blocks.map(toElement),
      footnotes: new Map(
        Array.from(hast.footnotes, ([footnote, tree]) => [
          footnote,
          toElement(tree),
        ]),
      ),
    }
    elementCacheRef.current.map = next
    return result
  }, [hast, jsxComponents])

  const program = useProgram(createProgram, hast.cells.length > 0 || hast.bound)
  const cells = hast.cells
  const cellsKey = cells.join('\0')
  // biome-ignore lint/correctness/useExhaustiveDependencies: `cellsKey` stands for `cells`, a new array every render
  useEffect(() => program?.run(cells), [program, cellsKey])
  const liveContext = useMemo(
    () => ({ program, components: renderComponents }),
    [program, renderComponents],
  )

  const blockElements = rendered.blocks.map((element, i) => (
    <Fragment key={i}>{element}</Fragment>
  ))
  const body = hasProgram ? (
    <LiveContext.Provider value={liveContext}>
      {blockElements}
    </LiveContext.Provider>
  ) : (
    blockElements
  )
  if (footnotes === 'section') return <>{body}</>
  return (
    <FootnoteProvider
      footnotes={rendered.footnotes}
      component={components?.[FOOTNOTE_REF_TAG]}
    >
      {body}
    </FootnoteProvider>
  )
}

/**
 * The document's program, made once the document has cells or directives,
 * and disposed with it. `create` is read when the program is made.
 */
function useProgram(
  create: (() => Promise<Program>) | undefined,
  needed: boolean,
): Program | undefined {
  const [program, setProgram] = useState<Program>()
  const createRef = useRef(create)
  createRef.current = create
  const wanted = needed && create !== undefined
  useEffect(() => {
    if (!wanted) return
    let made: Program | undefined
    let disposed = false
    createRef
      .current?.()
      .then((program) => {
        if (disposed) return program.dispose()
        made = program
        setProgram(program)
      })
      .catch((error: unknown) => {
        console.error('streamup: the program could not start', error)
      })
    return () => {
      disposed = true
      made?.dispose()
      setProgram(undefined)
    }
  }, [wanted])
  return program
}
