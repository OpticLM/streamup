import type { Element, Root } from 'hast'
import { visit } from 'unist-util-visit'
import { CODE_BLOCK_TAG } from '../parse/code-blocks.js'

/** The element an element with directives renders as: `Bound`. */
export const BOUND_TAG = 'streamup-bound'

/**
 * The tags a document may use, each with the attributes it takes: its props,
 * and the events it emits (`v-on:click`) or `v-model` if it has a value.
 */
export type Tags = Readonly<Record<string, readonly string[]>>

const isDirective = (name: string): boolean =>
  name.startsWith(':') || name.startsWith('v-on:') || name === 'v-model'

/**
 * The raw HTML Words keeps: each tag with its attributes, and `hidden`. With
 * a program, any prop may also be bound (`:name`); without one, a document
 * has no directives, and Words drops them.
 */
export function allowedHtml(
  tags: Tags,
  live: boolean,
): Record<string, string[]> {
  const allowed: Record<string, string[]> = {}
  for (const [tag, attributes] of Object.entries(tags)) {
    const props = [...attributes.filter((a) => !isDirective(a)), 'hidden']
    allowed[tag] = live
      ? [
          ...props,
          ...props.map((p) => `:${p}`),
          ...attributes.filter(isDirective),
        ]
      : props
  }
  return allowed
}

/** A start or end tag the stream has not finished, at its very end. */
const UNFINISHED_TAG =
  /<\/?([a-z][a-z\d-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"?|'[^']*'?|[^\s"'<>]*))?)*\s*\/?)$/

/**
 * Hold back a tag of `tags` the stream is still writing. Words hides one that
 * opens a block, but one inside an open element would flash as text.
 */
export function holdUnfinishedTag(markdown: string, tags: Tags): string {
  // A tag is short: look only at the end, which also bounds the search.
  const tail = markdown.slice(-2048)
  const match = UNFINISHED_TAG.exec(tail)
  if (!match?.[1]) return markdown
  const name = match[1]
  const pending =
    match[2] === ''
      ? Object.keys(tags).some((tag) => tag.startsWith(name))
      : Object.hasOwn(tags, name)
  return pending
    ? markdown.slice(0, markdown.length - tail.length + match.index)
    : markdown
}

const isCell = (node: Element): boolean =>
  node.tagName === CODE_BLOCK_TAG &&
  (node.properties.language === 'js' ||
    node.properties.language === 'javascript') &&
  String(node.properties.meta).split(/\s+/).includes('live')

/**
 * Take a block's `js live` fences out of its tree: each complete one is a cell
 * of the program, and none shows. Every element with directives renders as
 * `Bound`, which binds them to the program. Returns the cells, and whether
 * the block binds anything.
 */
export function live(tree: Root): { cells: string[]; bound: boolean } {
  const cells: string[] = []
  let bound = false
  visit(tree, 'element', (node, index, parent) => {
    if (isCell(node) && parent && index !== undefined) {
      if (!node.properties.isIncomplete)
        cells.push(String(node.properties.code))
      parent.children.splice(index, 1)
      return index
    }
    if (Object.keys(node.properties).some(isDirective)) {
      node.properties.tag = node.tagName
      node.tagName = BOUND_TAG
      bound = true
    }
    return undefined
  })
  return { cells, bound }
}
