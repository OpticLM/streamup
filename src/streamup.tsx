import { createHtmlRenderer } from '@pierre/words/html'
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CodeBlock } from './code-block.js'
import { FootnoteProvider, FootnoteRef } from './footnote/footnote-ref.js'
import { FOOTNOTE_REF_TAG } from './footnote/inline-footnotes.js'
import { Bound, Each, LiveContext } from './live/bound.js'
import { allowedHtml, BOUND_TAG, EACH_TAG } from './live/directives.js'
import type { Program } from './live/program.js'
import {
  hasCells,
  holdUnfinished,
  pastHidden,
  toMarkdown,
} from './live/source.js'
import {
  holdPendingFootnote,
  isFootnoteSection,
  settleOpenFence,
  splitDocument,
} from './parse/blocks.js'
import { CODE_BLOCK_TAG } from './parse/code-blocks.js'
import { holdPending, pastFormula } from './parse/pending.js'
import { type RenderedBlock, renderBlock } from './parse/render-block.js'
import type { Fading } from './parse/streaming.js'
import { fadeIn, placeCaret, shown } from './parse/streaming.js'
import { texDelimiters } from './parse/tex.js'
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
  const options = useMemo(
    () => ({
      cjk: true,
      controls: false,
      lineNumbers: false,
      math,
      allowedHtml: tags ? allowedHtml(tags) : {},
    }),
    [math, tags],
  )
  // Words' HTML renderer keeps the completed HTML and exposes code metadata.
  const [renderer] = useState(() => createHtmlRenderer(options))
  useEffect(() => () => renderer.dispose(), [renderer])
  const rendererOptions = useRef(options)
  const html = useMemo(() => {
    if (rendererOptions.current !== options) {
      renderer.configure(options, true)
      rendererOptions.current = options
    }
    let input = math ? texDelimiters(source, live) : source
    if (live) input = holdPending(input, math)
    if (live && footnotes === 'inline') input = holdPendingFootnote(input)
    if (tags) {
      const interpolate = hasProgram && hasCells(input)
      if (live) input = holdUnfinished(input, tags, interpolate)
      input = toMarkdown(input, tags, interpolate)
    }
    const { html } = renderer.render(input, live, live)
    return settleOpenFence(html, input, live)
  }, [renderer, options, source, live, math, footnotes, tags, hasProgram])
  const { blocks, footnotes: definitions } = useMemo(
    () => splitDocument(html, footnotes),
    [html, footnotes],
  )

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

  // Streaming effects exist only while more text is coming, so the finished
  // document is the same HTML as without them.
  const fade = animated && live
  const shape = live ? caret : undefined
  // The caret goes into the last block of the body, not the footnote section.
  let caretAt = shape === undefined ? -1 : blocks.length - 1
  while (caretAt >= 0 && isFootnoteSection(blocks[caretAt] ?? '')) caretAt--

  // A block's element depends on its HTML, on `renderComponents` (which also
  // changes with `footnotes`), on whether text fades, on `tags`, and on
  // whether the document has a program. When any of the last four changes,
  // the cache starts over: once the stream ends, every block renders again
  // without its fade spans.
  const cacheRef = useRef({
    components: renderComponents,
    fade,
    tags,
    hasProgram,
    map: new Map<string, RenderedBlock>(),
    fading: new Map<string, Fading>(),
  })
  const rendered = useMemo(() => {
    let onScreen: ReadonlyMap<string, RenderedBlock> | undefined
    if (
      cacheRef.current.components !== renderComponents ||
      cacheRef.current.fade !== fade ||
      cacheRef.current.tags !== tags ||
      cacheRef.current.hasProgram !== hasProgram
    ) {
      // Text already on screen does not fade in again.
      if (fade) onScreen = cacheRef.current.map
      cacheRef.current = {
        components: renderComponents,
        fade,
        tags,
        hasProgram,
        map: new Map(),
        fading: new Map(),
      }
    }
    const { map: cache, fading } = cacheRef.current
    const next = new Map<string, RenderedBlock>()
    const nextFading = new Map<string, Fading>()
    // `place` names where the block is, which its fade state belongs to.
    const render = (place: string, block: string, withCaret = false) => {
      const id = withCaret ? `\0${block}` : block
      let rendered = cache.get(id)
      if (rendered === undefined) {
        rendered = renderBlock(block, {
          components: renderComponents,
          footnotes,
          incomplete: live,
          tags,
          program: hasProgram,
          decorate: (tree) => {
            if (fade)
              nextFading.set(
                place,
                onScreen?.has(block)
                  ? shown(tree)
                  : fadeIn(tree, fading.get(place)),
              )
            if (withCaret && shape) placeCaret(tree, shape)
          },
        })
      } else {
        const state = fading.get(place)
        if (state) nextFading.set(place, state)
      }
      next.set(id, rendered)
      return rendered
    }
    const body = blocks.map((block, i) => render(`${i}`, block, i === caretAt))
    // Footnote contents share the cache, so an unchanged definition renders
    // to the very same element and the store sees no change.
    const result = {
      blocks: body.map(({ element }) => element),
      footnotes: new Map(
        Array.from(definitions, ([footnote, content]) => [
          footnote,
          render(`fn-${footnote}`, content).element,
        ]),
      ),
      cells: body.flatMap(({ cells }) => cells),
      bound: body.some(({ bound }) => bound),
    }
    cacheRef.current.map = next
    cacheRef.current.fading = nextFading
    return result
  }, [
    blocks,
    definitions,
    renderComponents,
    footnotes,
    fade,
    shape,
    caretAt,
    live,
    tags,
    hasProgram,
  ])

  const program = useProgram(
    createProgram,
    rendered.cells.length > 0 || rendered.bound,
  )
  const cells = rendered.cells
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
