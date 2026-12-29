import * as words from '@pierre/words/html'
import { cleanup, render } from '@testing-library/react'
import type { Element, Root } from 'hast'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Streamup } from '../streamup.js'
import { createHastRenderer, type Words } from './index.js'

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
})
