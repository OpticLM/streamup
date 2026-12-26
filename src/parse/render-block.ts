import type { Root } from 'hast'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import type { ReactNode } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { visit } from 'unist-util-visit'
import { inlineFootnotes } from '../footnote/inline-footnotes.js'
import type { FootnoteMode } from '../footnote/types.js'
import {
  live,
  readAttributes,
  type Tags,
  unwrapComponents,
} from '../live/directives.js'
import type { StreamupComponents } from '../types.js'
import { cjkAutolinkBoundary } from './cjk-autolink-boundary.js'
import { codeBlocks } from './code-blocks.js'
import { safeUrls } from './safe-urls.js'

export interface RenderBlockOptions {
  components: StreamupComponents
  footnotes: FootnoteMode
  /** The block is part of an active stream. */
  incomplete?: boolean
  /** The raw HTML tags the document may use. */
  tags?: Tags
  /** The document has a program: its `js live` fences are cells, and its directives bind. */
  program?: boolean
  /** A last step on the block's tree, such as the streaming effects. */
  decorate?: (tree: Root) => void
}

/** Restore the public marker Words uses for links awaiting their destination. */
function markIncompleteLinks(tree: Root): void {
  visit(tree, 'element', (node) => {
    if (node.tagName === 'a' && node.properties.href === undefined)
      node.properties.dataMarkdownIncomplete = ''
  })
}

/**
 * Words draws a formula as an `svg` and a task's checkbox as an `input`. Where
 * the document may write these tags itself, their components are for what it
 * wrote, so Words' own go by these names.
 */
const DRAWN = { 'words-svg': 'svg', 'words-input': 'input' } as const

/**
 * Remove Words' internal markers after its code blocks have been normalized.
 * A formula keeps its own, for `styles.css` to size it by.
 */
function stripWordsMarkers(tree: Root, tags: Tags | undefined): void {
  visit(tree, 'element', (node) => {
    const marker = node.properties.dataMarkdown
    const formula = marker === 'math' || marker === 'math-display'
    if (!formula) delete node.properties.dataMarkdown
    if (tags && node.tagName in tags && (formula || marker === 'input'))
      node.tagName = `words-${node.tagName}`
  })
}

/** A block rendered to React, with what it brings to the document's program. */
export interface RenderedBlock {
  element: ReactNode
  /** The block's complete cells, in order. */
  cells: string[]
  /** The block binds something to the program. */
  bound: boolean
}

/** Render a block of Words' HTML to React. */
export function renderBlock(
  html: string,
  {
    components,
    footnotes,
    incomplete = false,
    tags,
    program = false,
    decorate,
  }: RenderBlockOptions,
): RenderedBlock {
  const tree = fromHtmlIsomorphic(html, { fragment: true })
  if (tags) {
    readAttributes(tree, tags, program, components)
    unwrapComponents(tree, tags)
  }
  if (incomplete) markIncompleteLinks(tree)
  safeUrls(tree)
  cjkAutolinkBoundary(tree)
  if (footnotes === 'inline') inlineFootnotes(tree)
  codeBlocks(tree)
  const { cells, bound } = program ? live(tree) : { cells: [], bound: false }
  stripWordsMarkers(tree, tags)
  decorate?.(tree)
  const element = toJsxRuntime(tree, {
    Fragment,
    components: tags ? { ...components, ...DRAWN } : components,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  })
  return { element, cells, bound }
}
