import type { Element } from 'hast'
import type * as React from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { CodeBlockProps } from './code-block.js'
import type { FootnoteMode, FootnoteRefProps } from './footnote/types.js'
import type { Words } from './hast/index.js'
import type { Tags } from './live/directives.js'
import type { CreateProgram } from './live/program.js'
import type { CaretShape } from './parse/streaming.js'

export type { CaretShape, Tags, Words }

/**
 * What the component of a tag in `tags` is given: its attributes, as the
 * Markdown wrote them (strings) or as the program bound them (any data), and
 * its content. With a program, it is also given a callback for each event it
 * emits (`onClick` for `v-on:click`), and for `v-model`, `value` and
 * `onValueChange`. A tag can share its name with an HTML element, as
 * `button` does, and its component is given these all the same.
 */
export interface TagProps {
  readonly [attribute: string]: unknown
  readonly children?: ReactNode
}

/**
 * Map tag names to React components, passed to `Streamup` as `components`.
 *
 * Native HTML/SVG tag names get their usual JSX props plus the hast `node`,
 * or for a tag in `tags`, its `TagProps`. Three more names stand for
 * Streamup's own elements: `'code-block'`, which every fenced code block
 * renders through (default `CodeBlock`); `'footnote-ref'` in inline footnote
 * mode; and `'live-value'`, which shows the `value` of a
 * `{{ expression }}` (default: as text).
 */
// An open tagName→component map must accept components with arbitrary prop
// shapes, so the index signature uses `any` while the named keys stay typed.
// biome-ignore lint/suspicious/noExplicitAny: required for an open component map (contravariance — narrower types break assignability of the specific keys)
type AnyComponent = ComponentType<any>

export type StreamupComponents = {
  [TagName in keyof React.JSX.IntrinsicElements]?:
    | ComponentType<React.JSX.IntrinsicElements[TagName] & { node?: Element }>
    | ComponentType<TagProps>
    | keyof React.JSX.IntrinsicElements
} & {
  'code-block'?: ComponentType<CodeBlockProps>
  'footnote-ref'?: ComponentType<FootnoteRefProps>
  'live-cell'?: ComponentType
  'live-value'?: ComponentType<{ readonly value?: unknown }>
  'task-checkbox'?:
    | ComponentType<React.JSX.IntrinsicElements['input']>
    | keyof React.JSX.IntrinsicElements
  [tagName: string]:
    | AnyComponent
    | keyof React.JSX.IntrinsicElements
    | undefined
}

export interface PacingConfig {
  /** Consumer tick interval in ms. Default 33 (~30fps). `<= 0` disables pacing (synchronous passthrough). */
  tickMs?: number
  /** Buffer size (code points) below which the consumer slows to mask stalls. Default 5. */
  low?: number
  /** Buffer size (code points) at/above which the consumer speeds up to drain bursts. Default 25. */
  high?: number
  /** Reveal rate (code points/sec) when buffer < `low`. Default 30 (≈ 1 cp/tick). */
  slowCps?: number
  /** Reveal rate (code points/sec) when `low` <= buffer < `high`. Default 60 (≈ 2 cp/tick). */
  normCps?: number
  /** Base reveal rate (code points/sec) when buffer >= `high`. Default 60 (≈ 2 cp/tick). */
  fastCps?: number
  /** Scale `fastCps` up with `buffer / high`, so the reveal keeps up with a network of any speed. Default true. */
  scaleFast?: boolean
}

export interface StreamupProps {
  /**
   * The `@pierre/words/html` implementation to parse Markdown with. Normally
   * `import * as words from '@pierre/words/html'`, or an equivalent
   * implementation when WebAssembly is unavailable.
   */
  words: Words
  children?: string
  streaming?: boolean
  /**
   * Adaptive typewriter pacing. `false` (or `tickMs <= 0`) disables it (synchronous
   * passthrough). `undefined` paces a stream with defaults, until all of it is on
   * screen, and leaves text that never streamed alone. `true` or an object paces
   * every change. An object tunes the leaky bucket.
   */
  pacing?: PacingConfig | boolean
  components?: StreamupComponents
  /** Render TeX between dollar signs, and `math` fences, as SVG. Default `true`. */
  math?: boolean
  /**
   * `'section'` (default) renders GFM footnotes. `'inline'` renders each
   * reference through `components['footnote-ref']` with its footnote's
   * content, keeping the body's blocks independent of the footnote section.
   */
  footnotes?: FootnoteMode
  /**
   * Fade in new text while streaming, as Words does: each arrival is wrapped
   * in `<span data-markdown="token">` until the stream ends, and a formula
   * fades as one. Code blocks do not fade. Needs `@opticlm/streamup/styles.css`. Default `false`.
   */
  animated?: boolean
  /**
   * Show a caret where text arrives while streaming: a zero-width
   * `<span data-markdown="caret" data-shape>` whose glyph comes from
   * `@opticlm/streamup/styles.css`. Off by default.
   */
  caret?: CaretShape
  /**
   * The tags the Markdown may use, as raw HTML, each with the attributes it
   * takes: its props, and with a `program`, the events it emits
   * (`'v-on:click'`) and `'v-model'` if it has a value. Map each to its
   * component in `components`; one with none is an element of HTML's or
   * SVG's own. Other raw HTML is dropped. Keep it stable.
   */
  tags?: Tags
  /**
   * Makes the document's program, which runs its `js live` fences and binds
   * its directives (`:prop`, `v-on:event`, `v-model`, `v-if`, `v-for`) and its
   * `{{ expression }}`. Called once the document has any of them, and only
   * then. Read when the program is made.
   */
  program?: CreateProgram
}
