import type { Root } from 'hast'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { visit } from 'unist-util-visit'
import { inlineFootnotes } from '../footnote/inline-footnotes.js'
import type { FootnoteMode } from '../footnote/types.js'
import type { StreamupComponents } from '../types.js'
import { cjkAutolinkBoundary } from './cjk-autolink-boundary.js'
import { codeBlocks } from './code-blocks.js'
import { safeUrls } from './safe-urls.js'

export interface RenderBlockOptions {
  components: StreamupComponents
  footnotes: FootnoteMode
  /** The block is part of an active stream. */
  incomplete?: boolean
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

/** Render a block of Words' HTML to React. */
export function renderBlock(
  html: string,
  { components, footnotes, incomplete = false, decorate }: RenderBlockOptions,
) {
  const tree = fromHtmlIsomorphic(html, { fragment: true })
  if (incomplete) markIncompleteLinks(tree)
  safeUrls(tree)
  cjkAutolinkBoundary(tree)
  if (footnotes === 'inline') inlineFootnotes(tree)
  codeBlocks(tree)
  stripWordsMarkers(tree)
  decorate?.(tree)
  return toJsxRuntime(tree, {
    Fragment,
    components,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  })
}
