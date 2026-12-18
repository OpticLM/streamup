import type { Element, Root } from 'hast'
import type { Parent } from 'unist'
import { SKIP, visit } from 'unist-util-visit'

export const CODE_BLOCK_TAG = 'code-block'

function languageOf(code: Element): string {
  const classes = code.properties.className
  if (!Array.isArray(classes)) return 'text'
  for (const c of classes) {
    if (typeof c === 'string' && c.startsWith('language-'))
      return c.slice('language-'.length)
  }
  return 'text'
}

const textOf = (node: Element): string =>
  node.children
    .map((child) =>
      child.type === 'text'
        ? child.value
        : child.type === 'element'
          ? textOf(child)
          : '',
    )
    .join('')

function replaceCodeBlock(
  parent: Parent,
  index: number,
  wrapper: Element,
  pre: Element,
  code: Element,
): void {
  const language =
    typeof wrapper.properties.dataLanguage === 'string'
      ? wrapper.properties.dataLanguage
      : languageOf(code)
  const meta =
    typeof wrapper.properties.dataMeta === 'string'
      ? wrapper.properties.dataMeta
      : ''
  parent.children[index] = {
    type: 'element',
    tagName: CODE_BLOCK_TAG,
    properties: {
      code: textOf(code),
      language,
      meta,
      isIncomplete:
        wrapper.properties.dataIncomplete !== undefined ||
        pre.properties.dataMarkdownIncomplete !== undefined,
    },
    children: [],
  } as Element
}

/**
 * Turn every fenced code block (`<pre><code class="language-x">`) into a
 * `<code-block code language isIncomplete>` element, which renders through
 * `components['code-block']`. Inline `<code>` stays. Words marks a fence
 * still streaming as `<pre data-markdown-incomplete>`.
 */
export function codeBlocks(tree: Root): void {
  visit(tree, 'element', (node, index, parent) => {
    if (!parent || index === undefined) return
    const wrapper =
      node.tagName === 'div' && node.properties.dataMarkdown === 'code-block'
        ? node
        : undefined
    const pre = wrapper
      ? wrapper.children.find(
          (child): child is Element =>
            child.type === 'element' && child.tagName === 'pre',
        )
      : node.tagName === 'pre'
        ? node
        : undefined
    if (!pre) return
    const code = pre.children.find(
      (c): c is Element => c.type === 'element' && c.tagName === 'code',
    )
    if (!code) return
    replaceCodeBlock(parent, index, wrapper ?? pre, pre, code)
    return SKIP
  })
}
