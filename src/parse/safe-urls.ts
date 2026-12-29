import type * as WordsHtml from '@pierre/words/html'
import type { Root } from 'hast'
import { visit } from 'unist-util-visit'

/**
 * Apply Words' URL policy to the HAST tree after parsing. This also protects
 * custom decorators from reintroducing unsafe link or image destinations.
 */
export function safeUrls(
  tree: Root,
  urlTransform: typeof WordsHtml.defaultUrlTransform,
): void {
  visit(tree, 'element', (node) => {
    for (const key of ['href', 'src'] as const) {
      const url = node.properties[key]
      if (typeof url !== 'string') continue
      const safe = urlTransform(url)
      if (safe === undefined) delete node.properties[key]
      else node.properties[key] = safe
    }
  })
}

/**
 * Whether CSS in `value` could load a URL, which would carry data out. A URL
 * of the document's own (`url(#gradient)`) loads nothing; an escape before a
 * parenthesis may spell `url` another way (`u\72l(`).
 */
export const loads = (value: unknown): boolean =>
  typeof value === 'string' && /url\s*\((?!\s*["']?#)|\\[^(]*\(/i.test(value)
