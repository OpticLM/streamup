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

/** Remove Words' internal markers after its code blocks have been normalized. */
function stripWordsMarkers(tree: Root): void {
  visit(tree, 'element', (node) => {
    delete node.properties.dataMarkdown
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
  stripWordsMarkers(tree)
  decorate?.(tree)
  const element = toJsxRuntime(tree, {
    Fragment,
    components,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  })
  return { element, cells, bound }
}
