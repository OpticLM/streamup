import type * as WordsHtml from '@pierre/words/html'
import type { ElementContent, Root } from 'hast'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'
import { visit } from 'unist-util-visit'
import { inlineFootnotes } from '../footnote/inline-footnotes.js'
import {
  LIVE_CELL_TAG,
  live,
  readAttributes,
  type Tags,
  unwrapComponents,
} from '../live/directives.js'
import type { FootnoteMode } from './blocks.js'
import { cjkAutolinkBoundary } from './cjk-autolink-boundary.js'
import { codeBlocks } from './code-blocks.js'
import { safeUrls } from './safe-urls.js'

export interface ParseBlockOptions {
  /** Tag names rendered by custom components rather than native HTML/SVG. */
  components?: ReadonlySet<string>
  footnotes: FootnoteMode
  urlTransform: typeof WordsHtml.defaultUrlTransform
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

/** What a formula goes by where the document may write an `svg` itself. */
export const FORMULA_TAG = 'words-svg'
/** What a task's checkbox goes by. */
export const TASK_CHECKBOX_TAG = 'task-checkbox'

const isTaskCheckbox = (node: ElementContent | undefined): boolean =>
  node?.type === 'element' && node.properties.dataMarkdown === 'input'

/** Mark a task and its list with GitHub's classes, which shadcn/typeset styles. */
function markTasks(tree: Root): void {
  visit(tree, 'element', (item, _, list) => {
    if (item.tagName !== 'li' || list?.type !== 'element') return
    const first = item.children.find(({ type }) => type === 'element')
    // The checkbox of a loose item is in its first paragraph.
    if (
      !isTaskCheckbox(first) &&
      !(first?.type === 'element' && isTaskCheckbox(first.children[0]))
    )
      return
    item.properties.className = ['task-list-item']
    list.properties.className = ['contains-task-list']
  })
}

/**
 * Remove Words' internal markers after its code blocks have been normalized.
 * Words draws a formula as an `svg` and a task's checkbox as an `input`: where
 * the document may write these tags itself, their components are for what it
 * wrote. A formula keeps its marker, for `styles.css` to size it by.
 */
function stripWordsMarkers(tree: Root, tags: Tags | undefined): void {
  visit(tree, 'element', (node) => {
    const marker = node.properties.dataMarkdown
    const formula = marker === 'math' || marker === 'math-display'
    if (!formula) delete node.properties.dataMarkdown
    if (formula && tags && 'svg' in tags) node.tagName = FORMULA_TAG
    if (marker === 'input') node.tagName = TASK_CHECKBOX_TAG
  })
}

/** A block parsed to HAST, with what it brings to the document's program. */
export interface ParsedBlock {
  tree: Root
  /** The block's complete cells, in order. */
  cells: string[]
  /** The block binds something to the program. */
  bound: boolean
}

/** Parse a block of Words' HTML to HAST. */
export function parseBlock(
  html: string,
  {
    components,
    footnotes,
    urlTransform,
    incomplete = false,
    tags,
    program = false,
    decorate,
  }: ParseBlockOptions,
): ParsedBlock {
  const tree = fromHtmlIsomorphic(html, { fragment: true })
  if (tags) {
    readAttributes(tree, tags, program, components)
    unwrapComponents(tree, tags)
  }
  if (incomplete) markIncompleteLinks(tree)
  safeUrls(tree, urlTransform)
  cjkAutolinkBoundary(tree)
  if (footnotes === 'inline') inlineFootnotes(tree)
  codeBlocks(tree)
  const { cells, bound } = program
    ? live(tree, components?.has(LIVE_CELL_TAG) ?? false)
    : { cells: [], bound: false }
  markTasks(tree)
  stripWordsMarkers(tree, tags)
  decorate?.(tree)
  return { tree, cells, bound }
}
