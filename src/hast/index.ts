import type * as WordsHtml from '@pierre/words/html'
import type { Root } from 'hast'
import { FOOTNOTE_REF_TAG } from '../footnote/inline-footnotes.js'
import {
  type BoundDirectives,
  directives,
  type EachBinding,
  eventData,
  itemsOf,
  parseEach,
  propOf,
  readOf,
  rootScope,
  type Scope,
  statementsOf,
} from '../live/binding.js'
import {
  allowedHtml,
  BOUND_TAG,
  EACH_TAG,
  LIVE_CELL_TAG,
  type Tags,
} from '../live/directives.js'
import {
  createProgramPrelude,
  formatInLocale,
  invokeHandler,
  PROGRAM_HOST_GLOBAL,
  SIGNALS_MODULE,
  SIGNALS_SYSTEM_MODULE,
  unwatchExpression,
  watchExpression,
} from '../live/prelude.js'
import type { CreateProgram, Program } from '../live/program.js'
import {
  hasCells,
  holdUnfinished,
  pastHidden,
  tagsIn,
  toMarkdown,
  VALUE_TAG,
} from '../live/source.js'
import {
  type FootnoteMode,
  holdPendingFootnote,
  isFootnoteSection,
  settleOpenFence,
  splitDocument,
} from '../parse/blocks.js'
import { CODE_BLOCK_TAG } from '../parse/code-blocks.js'
import {
  createPacer,
  DEFAULT_PACING,
  type Pacer,
  type PacingConfig,
  type PacingInput,
  type PacingOptions,
  type PacingState,
  type PacingStep,
  resolvePacing,
} from '../parse/pacing.js'
import { holdPending, pastFormula } from '../parse/pending.js'
import {
  FORMULA_TAG,
  type ParsedBlock,
  parseBlock,
  TASK_CHECKBOX_TAG,
} from '../parse/render-block.js'
import { loads } from '../parse/safe-urls.js'
import {
  type CaretShape,
  type Fading,
  fadeIn,
  placeCaret,
  shown,
} from '../parse/streaming.js'
import { texDelimiters } from '../parse/tex.js'

export type {
  BoundDirectives,
  CaretShape,
  CreateProgram,
  EachBinding,
  FootnoteMode,
  Pacer,
  PacingConfig,
  PacingInput,
  PacingOptions,
  PacingState,
  PacingStep,
  Program,
  Scope,
  Tags,
}

export {
  BOUND_TAG,
  CODE_BLOCK_TAG,
  createPacer,
  createProgramPrelude,
  DEFAULT_PACING,
  directives,
  EACH_TAG,
  eventData,
  FOOTNOTE_REF_TAG,
  FORMULA_TAG,
  formatInLocale,
  invokeHandler,
  itemsOf,
  LIVE_CELL_TAG,
  loads,
  PROGRAM_HOST_GLOBAL,
  parseEach,
  pastFormula,
  pastHidden,
  propOf,
  readOf,
  resolvePacing,
  rootScope,
  SIGNALS_MODULE,
  SIGNALS_SYSTEM_MODULE,
  statementsOf,
  TASK_CHECKBOX_TAG,
  tagsIn,
  unwatchExpression,
  VALUE_TAG,
  watchExpression,
}

/**
 * The subset of `@pierre/words/html` that Streamup calls. Pass
 * `import * as words from '@pierre/words/html'`, or an equivalent
 * implementation when WebAssembly is unavailable.
 */
export type Words = Pick<
  typeof WordsHtml,
  'createHtmlRenderer' | 'defaultUrlTransform'
>

export interface StreamupHastOptions {
  /** More text is coming: heal unfinished syntax and enable streaming effects. Default `false`. */
  incomplete?: boolean
  /** Render TeX between dollar signs, and `math` fences, as SVG. Default `true`. */
  math?: boolean
  /**
   * `'section'` (default) keeps GFM's trailing footnote section in `blocks`.
   * `'inline'` lifts each definition into `footnotes` and turns references
   * into `<footnote-ref>`.
   */
  footnotes?: FootnoteMode
  /**
   * Fade in new text while `incomplete`: wraps each arrival in
   * `<span data-markdown="token">`. Code blocks do not fade. Default `false`.
   */
  animated?: boolean
  /**
   * Show a caret where text arrives while `incomplete`: a zero-width
   * `<span data-markdown="caret" data-shape>` in the last block of the body.
   */
  caret?: CaretShape
  /** Raw HTML tags the document may use, each with the attributes it takes. */
  tags?: Tags
  /**
   * The document has a program: `js live` fences become cells and directives
   * become `<streamup-bound>` / `<streamup-each>`. Default `false`.
   */
  program?: boolean
  /**
   * Tag names rendered by custom components rather than native HTML/SVG.
   * For declared tags in this set, attribute values that load URLs are kept;
   * including `'live-cell'` emits `<live-cell>` for an open `js live` fence.
   */
  components?: ReadonlySet<string>
}

export interface StreamupHast {
  /** Top-level body blocks as HAST roots. Unchanged blocks keep object identity. */
  blocks: Root[]
  /** Monotonic revision per body block (parallel to `blocks`). */
  blockRevisions: number[]
  /** Footnote contents as HAST roots, keyed by number (inline mode). */
  footnotes: ReadonlyMap<string, Root>
  /** Monotonic revision per footnote, keyed by number (inline mode). */
  footnoteRevisions: ReadonlyMap<string, number>
  /** Complete `js live` cells across the body, in document order. */
  cells: string[]
  /** Whether any block in the body binds something to the program. */
  bound: boolean
}

export interface SerializedHastBlock {
  revision: number
  tree: Root
}

export interface SerializedStreamupHast {
  blocks: SerializedHastBlock[]
  footnotes: Record<string, SerializedHastBlock>
  cells: string[]
  bound: boolean
}

/**
 * Convert a `StreamupHast` result into a JSON-safe plain object for
 * cross-boundary hosts (e.g. `quickjs-ng` → Kotlin/Swift).
 */
export function serializeHast(hast: StreamupHast): SerializedStreamupHast {
  const footnotes: Record<string, SerializedHastBlock> = {}
  for (const [number, tree] of hast.footnotes) {
    footnotes[number] = {
      revision: hast.footnoteRevisions.get(number) ?? 0,
      tree,
    }
  }
  return {
    blocks: hast.blocks.map((tree, i) => ({
      revision: hast.blockRevisions[i] ?? 0,
      tree,
    })),
    footnotes,
    cells: hast.cells,
    bound: hast.bound,
  }
}

export interface HastRenderer {
  render(markdown: string, options?: StreamupHastOptions): StreamupHast
  dispose(): void
}

function sameSet(
  a: ReadonlySet<string> | undefined,
  b: ReadonlySet<string> | undefined,
): boolean {
  if (a === b) return true
  if ((a?.size ?? 0) === 0 && (b?.size ?? 0) === 0) return true
  if (!a || !b || a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}

interface CachedBlock extends ParsedBlock {
  revision: number
}

/**
 * Create a streaming Markdown-to-HAST renderer backed by the provided
 * `@pierre/words/html` implementation, with no dependency on React.
 * Unchanged blocks keep the same HAST `Root` reference and `revision`
 * across updates.
 */
export function createHastRenderer(words: Words): HastRenderer {
  let renderer: ReturnType<Words['createHtmlRenderer']> | undefined
  let configuredMath: boolean | undefined
  let configuredTags: Tags | undefined
  let nextRevision = 0

  let cache = {
    components: undefined as ReadonlySet<string> | undefined,
    footnotes: 'section' as FootnoteMode,
    fade: false,
    tags: undefined as Tags | undefined,
    program: false,
    map: new Map<string, CachedBlock>(),
    fading: new Map<string, Fading>(),
  }

  return {
    render(
      markdown: string,
      {
        incomplete = false,
        math = true,
        footnotes = 'section',
        animated = false,
        caret,
        tags,
        program = false,
        components,
      }: StreamupHastOptions = {},
    ): StreamupHast {
      if (!renderer || configuredMath !== math || configuredTags !== tags) {
        const wordsOptions = {
          cjk: true,
          controls: false,
          lineNumbers: false,
          math,
          allowedHtml: tags ? allowedHtml(tags) : {},
        }
        if (!renderer) renderer = words.createHtmlRenderer(wordsOptions)
        else renderer.configure(wordsOptions, true)
        configuredMath = math
        configuredTags = tags
      }

      let input = math ? texDelimiters(markdown, incomplete) : markdown
      if (incomplete) input = holdPending(input, math)
      if (incomplete && footnotes === 'inline')
        input = holdPendingFootnote(input)
      if (tags) {
        const interpolate = program && hasCells(input)
        if (incomplete) input = holdUnfinished(input, tags, interpolate)
        input = toMarkdown(input, tags, interpolate)
      }
      const { html } = renderer.render(input, incomplete, incomplete)
      const settled = settleOpenFence(html, input, incomplete)
      const { blocks, footnotes: definitions } = splitDocument(
        settled,
        footnotes,
      )

      // Streaming effects exist only while more text is coming, so the
      // finished document is the same HAST as without them.
      const fade = animated && incomplete
      const shape = incomplete ? caret : undefined
      // The caret goes into the last block of the body, not the footnote section.
      let caretAt = shape === undefined ? -1 : blocks.length - 1
      while (caretAt >= 0 && isFootnoteSection(blocks[caretAt] ?? '')) caretAt--

      let onScreen: ReadonlyMap<string, CachedBlock> | undefined
      if (
        !sameSet(cache.components, components) ||
        cache.footnotes !== footnotes ||
        cache.fade !== fade ||
        cache.tags !== tags ||
        cache.program !== program
      ) {
        // Text already on screen does not fade in again.
        if (fade) onScreen = cache.map
        cache = {
          components: components ? new Set(components) : undefined,
          footnotes,
          fade,
          tags,
          program,
          map: new Map(),
          fading: new Map(),
        }
      }

      const { map: previous, fading } = cache
      const next = new Map<string, CachedBlock>()
      const nextFading = new Map<string, Fading>()
      // `place` names where the block is, which its fade state belongs to.
      const parse = (place: string, block: string, withCaret = false) => {
        const id = withCaret ? `\0${block}` : block
        let parsed = previous.get(id)
        if (parsed === undefined) {
          const result = parseBlock(block, {
            components,
            footnotes,
            urlTransform: words.defaultUrlTransform,
            incomplete,
            tags,
            program,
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
          parsed = { ...result, revision: ++nextRevision }
        } else {
          const state = fading.get(place)
          if (state) nextFading.set(place, state)
        }
        next.set(id, parsed)
        return parsed
      }

      const body = blocks.map((block, i) => parse(`${i}`, block, i === caretAt))
      const footnoteEntries = Array.from(
        definitions,
        ([footnote, content]) =>
          [footnote, parse(`fn-${footnote}`, content)] as const,
      )
      // Footnote contents share the cache, so an unchanged definition parses
      // to the very same tree reference and revision.
      const result: StreamupHast = {
        blocks: body.map(({ tree }) => tree),
        blockRevisions: body.map(({ revision }) => revision),
        footnotes: new Map(
          footnoteEntries.map(([footnote, { tree }]) => [footnote, tree]),
        ),
        footnoteRevisions: new Map(
          footnoteEntries.map(([footnote, { revision }]) => [
            footnote,
            revision,
          ]),
        ),
        cells: body.flatMap(({ cells }) => cells),
        bound: body.some(({ bound }) => bound),
      }
      cache.map = next
      cache.fading = nextFading
      return result
    },

    dispose() {
      renderer?.dispose()
      renderer = undefined
    },
  }
}
