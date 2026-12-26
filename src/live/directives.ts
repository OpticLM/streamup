import type { Element, ElementContent, Root } from 'hast'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'
import { visit } from 'unist-util-visit'
import { CODE_BLOCK_TAG } from '../parse/code-blocks.js'
import { loads } from '../parse/safe-urls.js'
import type { StreamupComponents } from '../types.js'
import { ATTRIBUTES_NAME, attributesOf, isLive, VALUE_TAG } from './source.js'

/** What an element with directives renders as: `Bound`. */
export const BOUND_TAG = 'streamup-bound'
/** What an element with `v-for` renders in: `Each`. */
export const EACH_TAG = 'streamup-each'
/** What stands where a cell is being written. */
export const LIVE_CELL_TAG = 'live-cell'

/**
 * The tags a document may use, each with the attributes it takes: its props,
 * and the events it emits (`v-on:click`) or `v-model` if it has a value.
 */
export type Tags = Readonly<Record<string, readonly string[]>>

const isDirective = (name: string): boolean =>
  name.startsWith(':') || name.startsWith('v-')

/** The raw HTML Words keeps: each tag of `tags`, with its attributes in one. */
export const allowedHtml = (tags: Tags): Record<string, string[]> => ({
  ...Object.fromEntries(
    Object.keys(tags).map((tag) => [tag, [ATTRIBUTES_NAME]]),
  ),
  [VALUE_TAG]: [':value'],
})

/** `text` with its character references read. */
function decoded(text: string): string {
  if (!text.includes('&')) return text
  const [node] = fromHtmlIsomorphic(text.replace(/</g, '&lt;'), {
    fragment: true,
  }).children
  return node?.type === 'text' ? node.value : text
}

/**
 * Give each element of `tags` the attributes it was written with, of those it
 * takes. One with no component is HTML's or SVG's own, and takes none that
 * loads a URL (`fill="url(//evil)"`). With a program, any prop may also be
 * bound (`:name`), and any tag be shown on a condition (`v-if`) or once for
 * each item of a list (`v-for`); without one, a document has no directives.
 */
export function readAttributes(
  tree: Root,
  tags: Tags,
  live: boolean,
  components: StreamupComponents,
): void {
  visit(tree, 'element', (node) => {
    const written = node.properties[ATTRIBUTES_NAME]
    const takes = tags[node.tagName]?.map((name) => name.toLowerCase())
    if (written === undefined || !takes) return
    delete node.properties[ATTRIBUTES_NAME]
    const native = !Object.hasOwn(components, node.tagName)
    for (const [attribute, value] of attributesOf(String(written))) {
      const name = attribute.toLowerCase().replace(/^@/, 'v-on:')
      const taken = isDirective(name)
        ? live &&
          (name === 'v-if' ||
            name === 'v-for' ||
            takes.includes(name.replace(/^:/, '')))
        : takes.includes(name)
      if (!taken) continue
      const read = value === true ? value : decoded(value)
      if (native && !isDirective(name) && loads(read)) continue
      node.properties[name] = read
    }
  })
}

const isBlank = (node: ElementContent): boolean =>
  node.type === 'text' && node.value.trim() === ''

/**
 * Take the paragraph off components that stand alone in one. Markdown puts
 * them there when they are written on a line of their own, as MDX does, which
 * undoes it too: a row then holds its buttons, not a paragraph of them.
 */
export function unwrapComponents(tree: Root, tags: Tags): void {
  const isComponent = (node: ElementContent) =>
    node.type === 'element' && Object.hasOwn(tags, node.tagName)
  visit(tree, 'element', (node, index, parent) => {
    if (node.tagName !== 'p' || !parent || index === undefined) return
    if (!node.children.some(isComponent)) return
    if (!node.children.every((child) => isComponent(child) || isBlank(child)))
      return
    parent.children.splice(index, 1, ...node.children)
    return index
  })
}

const isCell = (node: Element): boolean =>
  node.tagName === CODE_BLOCK_TAG &&
  isLive(`${node.properties.language} ${node.properties.meta}`)

/**
 * Take a block's `js live` fences out of its tree: each complete one is a cell
 * of the program, and does not show; one still being written is where
 * `components['live-cell']` goes, if there is one. Every element with directives renders as
 * `Bound`, which binds them to the program, and one with `v-for` in an `Each`,
 * which repeats it. Returns the cells, and whether the block binds anything.
 */
export function live(
  tree: Root,
  showsWriting: boolean,
): { cells: string[]; bound: boolean } {
  const cells: string[] = []
  let bound = false
  visit(tree, 'element', (node, index, parent) => {
    if (isCell(node) && parent && index !== undefined) {
      if (!node.properties.isIncomplete)
        cells.push(String(node.properties.code))
      else if (showsWriting) {
        parent.children[index] = {
          type: 'element',
          tagName: LIVE_CELL_TAG,
          properties: {},
          children: [],
        }
        return undefined
      }
      parent.children.splice(index, 1)
      return index
    }
    const { 'v-for': each, ...properties } = node.properties
    if (each !== undefined) {
      node.children = [{ ...node, properties }]
      node.tagName = EACH_TAG
      node.properties = { each }
      bound = true
    } else if (Object.keys(properties).some(isDirective)) {
      node.properties.tag = node.tagName
      node.tagName = BOUND_TAG
      bound = true
    }
    return undefined
  })
  return { cells, bound }
}
