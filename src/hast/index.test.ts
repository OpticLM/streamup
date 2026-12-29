import * as words from '@pierre/words/html'
import { cleanup, render } from '@testing-library/react'
import type { Element, Root } from 'hast'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Streamup } from '../streamup.js'
import {
  BOUND_TAG,
  CODE_BLOCK_TAG,
  createHastRenderer,
  createProgramPrelude,
  directives,
  EACH_TAG,
  eventData,
  FOOTNOTE_REF_TAG,
  formatInLocale,
  invokeHandler,
  loads,
  parseEach,
  serializeHast,
  unwatchExpression,
  type Words,
  watchExpression,
} from './index.js'

afterEach(cleanup)

const firstElement = (tree: Root | undefined): Element | undefined =>
  tree?.children.find((node): node is Element => node.type === 'element')

describe('createHastRenderer', () => {
  it('parses markdown into HAST block roots without React', () => {
    const renderer = createHastRenderer(words)
    const doc = renderer.render('# Title\n\nHello **world**')
    renderer.dispose()

    expect(doc.blocks).toHaveLength(2)
    expect(firstElement(doc.blocks[0])?.tagName).toBe('h1')
    expect(firstElement(doc.blocks[1])?.tagName).toBe('p')
    expect(doc.footnotes.size).toBe(0)
    expect(doc.cells).toEqual([])
    expect(doc.bound).toBe(false)
  })

  it('keeps object identity for unchanged blocks across streaming updates', () => {
    const renderer = createHastRenderer(words)
    const first = renderer.render('# Title\n\nOne', { incomplete: true })
    const second = renderer.render('# Title\n\nOne\n\nTwo', {
      incomplete: true,
    })
    renderer.dispose()

    expect(second.blocks[0]).toBe(first.blocks[0])
    expect(second.blocks[1]).toBe(first.blocks[1])
    expect(second.blocks).toHaveLength(3)
  })

  it('normalizes code blocks, inline footnotes, live cells, and directives', () => {
    const renderer = createHastRenderer(words)
    const doc = renderer.render(
      '```js live\nconst n = 1\n```\n\n```ts\nconst x = 1\n```\n\nBody[^1]\n\n<out :value="n"/>\n\n[^1]: Note.',
      {
        footnotes: 'inline',
        tags: { out: ['value'] },
        program: true,
        components: new Set(['out', 'live-cell']),
      },
    )
    renderer.dispose()

    expect(doc.cells).toEqual(['const n = 1\n'])
    expect(doc.bound).toBe(true)
    expect(doc.footnotes.size).toBe(1)
    expect(firstElement(doc.footnotes.get('1'))?.tagName).toBe('p')

    const codeBlock = firstElement(doc.blocks[1])
    expect(codeBlock?.tagName).toBe('code-block')
    expect(codeBlock?.properties.language).toBe('ts')

    const paragraph = firstElement(doc.blocks[2])
    expect(paragraph?.tagName).toBe('p')
    expect(
      paragraph?.children.some(
        (node) => node.type === 'element' && node.tagName === 'footnote-ref',
      ),
    ).toBe(true)

    expect(firstElement(doc.blocks[3])?.tagName).toBe('streamup-bound')
  })

  it('invalidates cached blocks when footnotes mode changes', () => {
    const renderer = createHastRenderer(words)
    const md = 'Body[^1].\n\n[^1]: Note.'
    const section = renderer.render(md, { footnotes: 'section' })
    const inline = renderer.render(md, { footnotes: 'inline' })
    renderer.dispose()

    expect(section.blocks).toHaveLength(2)
    expect(inline.blocks).toHaveLength(1)
    expect(inline.footnotes.size).toBe(1)
    const p = firstElement(inline.blocks[0])
    expect(
      p?.children.some(
        (node) => node.type === 'element' && node.tagName === 'footnote-ref',
      ),
    ).toBe(true)
  })

  it('applies animated fade and caret only while incomplete, without fading already shown blocks', () => {
    const renderer = createHastRenderer(words)
    const staticDoc = renderer.render('Shown', {
      incomplete: false,
      animated: true,
      caret: 'block',
    })
    expect(JSON.stringify(staticDoc.blocks)).not.toContain('dataMarkdown')

    const streamingDoc = renderer.render('Shown\n\nNew', {
      incomplete: true,
      animated: true,
      caret: 'block',
    })
    expect(JSON.stringify(streamingDoc.blocks[0])).not.toContain(
      '"dataMarkdown":"token"',
    )
    expect(JSON.stringify(streamingDoc.blocks[1])).toContain(
      '"dataMarkdown":"token"',
    )
    expect(JSON.stringify(streamingDoc.blocks[1])).toContain(
      '"dataMarkdown":"caret"',
    )
    renderer.dispose()
  })

  it('accepts a custom non-WASM words implementation in createHastRenderer and Streamup', () => {
    const configure = vi.fn()
    const dispose = vi.fn()
    const defaultUrlTransform = vi.fn((url: string) =>
      url.startsWith('blocked:') ? undefined : url,
    )
    const customWords: Words = {
      createHtmlRenderer() {
        return {
          configure,
          render(source) {
            return {
              html: `<p><a href="blocked:x">bad</a> <a href="https://ok.test">${source}</a></p>`,
              stable: '',
              addition: '',
              pending: '',
              reset: false,
              revision: 1,
            }
          },
          dispose,
        }
      },
      defaultUrlTransform,
    }

    const renderer = createHastRenderer(customWords)
    const doc = renderer.render('custom-text')
    renderer.dispose()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(defaultUrlTransform).toHaveBeenCalledWith('blocked:x')
    expect(defaultUrlTransform).toHaveBeenCalledWith('https://ok.test')
    const p = firstElement(doc.blocks[0])
    const links = p?.children.filter(
      (node): node is Element =>
        node.type === 'element' && node.tagName === 'a',
    )
    expect(links?.[0]?.properties.href).toBeUndefined()
    expect(links?.[1]?.properties.href).toBe('https://ok.test')

    const markup = renderToStaticMarkup(
      createElement(Streamup, { words: customWords }, 'hello'),
    )
    expect(markup).toBe('<p><a>bad</a> <a href="https://ok.test">hello</a></p>')
  })

  it('recreates the renderer when the words prop changes on Streamup', () => {
    const disposeA = vi.fn()
    const makeWords = (label: string, dispose = vi.fn()): Words => ({
      createHtmlRenderer() {
        return {
          configure() {},
          render(source) {
            return {
              html: `<p>${label}:${source}</p>`,
              stable: '',
              addition: '',
              pending: '',
              reset: false,
              revision: 1,
            }
          },
          dispose,
        }
      },
      defaultUrlTransform: (url) => url,
    })

    const wordsA = makeWords('A', disposeA)
    const wordsB = makeWords('B')

    const { container, rerender } = render(
      createElement(Streamup, { words: wordsA }, 'hi'),
    )
    expect(container.innerHTML).toBe('<p>A:hi</p>')

    rerender(createElement(Streamup, { words: wordsB }, 'hi'))
    expect(disposeA).toHaveBeenCalledTimes(1)
    expect(container.innerHTML).toBe('<p>B:hi</p>')
  })

  it('tracks monotonic block and footnote revisions and serializes cleanly to JSON', () => {
    const renderer = createHastRenderer(words)
    const first = renderer.render('# A\n\nBody[^1]\n\n[^1]: One.', {
      incomplete: true,
      footnotes: 'inline',
    })
    const second = renderer.render('# A\n\nBody[^1]\n\nTwo\n\n[^1]: One.', {
      incomplete: true,
      footnotes: 'inline',
    })
    const third = renderer.render('# A\n\nBody[^1]\n\nTwo\n\n[^1]: One!', {
      incomplete: true,
      footnotes: 'inline',
    })
    renderer.dispose()

    expect(second.blockRevisions[0]).toBe(first.blockRevisions[0])
    expect(second.blockRevisions[1]).toBe(first.blockRevisions[1])
    expect(second.blockRevisions[2]).toBeGreaterThan(
      second.blockRevisions[1] ?? 0,
    )
    expect(second.footnoteRevisions.get('1')).toBe(
      first.footnoteRevisions.get('1'),
    )
    expect(third.footnoteRevisions.get('1')).toBeGreaterThan(
      second.footnoteRevisions.get('1') ?? 0,
    )

    const serialized = serializeHast(third)
    const roundTripped = JSON.parse(JSON.stringify(serialized))
    expect(roundTripped.blocks).toHaveLength(3)
    expect(roundTripped.blocks[0].revision).toBe(first.blockRevisions[0])
    expect(roundTripped.footnotes['1'].revision).toBe(
      third.footnoteRevisions.get('1'),
    )
  })

  it('exports tag constants, Live UI binding helpers, and portable prelude helpers', () => {
    expect(BOUND_TAG).toBe('streamup-bound')
    expect(EACH_TAG).toBe('streamup-each')
    expect(CODE_BLOCK_TAG).toBe('code-block')
    expect(FOOTNOTE_REF_TAG).toBe('footnote-ref')

    const parsed = directives({
      ':stroke-width': 'w',
      'v-if': 'open',
      'v-model': 'name',
      'v-on:click': 'inc',
      id: 'x',
    })
    expect(parsed.props).toEqual({ id: 'x' })
    expect(parsed.watched.map(([name]) => name)).toEqual([
      'strokeWidth',
      'v-if',
      'value',
    ])
    expect(parsed.handlers.map(([name]) => name)).toEqual([
      'onValueChange',
      'onClick',
    ])
    expect(parsed.handlers[1]?.[1]).toContain('(inc\n)($event)')

    const each = parseEach('(item, i) in list')
    expect(each.names).toBe('item, i')
    expect(each.scopeAt(0)('(item)')).toContain('[0], 0')

    expect(eventData({ ok: true })).toEqual({ ok: true })
    expect(eventData(new Event('click'))).toBeUndefined()
    expect(loads('url(https://evil.test)')).toBe(true)
    expect(loads('url(#local)')).toBe(false)

    const prelude = createProgramPrelude(['notify'])
    expect(prelude).toContain('alien-signals/index.mjs')
    expect(prelude).toContain('"notify"')
    expect(watchExpression(1, 'n()')).toBe('__streamup.watch(1, () => (n()\n))')
    expect(unwatchExpression(1)).toBe('__streamup.unwatch(1)')
    expect(invokeHandler('n(1)', 'undefined')).toBe(
      '(function ($event) {n(1)\n})(undefined)',
    )
    expect(
      formatInLocale('Number', 'toLocaleString', 1234.5, ['de-DE', undefined]),
    ).toBe('1.234,5')
  })
})
