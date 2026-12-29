import * as words from '@pierre/words/html'
import { cleanup, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import type { CodeBlockProps } from '../code-block.js'
import { CodeBlock } from '../code-block.js'
import { Streamup } from '../streamup.js'
import type { PeleRendererProps } from './index.js'
import { PeleRenderer } from './index.js'

// These tests run the real Pele in the browser effect.
const FLOWCHART = 'flowchart TD\n  A --> B\n'
// A syntax error: Pele throws a `PeleError`.
const INVALID = 'flowchart TD\n  A -->\n'

afterEach(cleanup)

const html = (props: PeleRendererProps) =>
  renderToStaticMarkup(createElement(PeleRenderer, props))

const components = {
  'code-block': (props: CodeBlockProps) =>
    createElement(
      props.language === 'mermaid' ? PeleRenderer : CodeBlock,
      props,
    ),
}

describe('PeleRenderer', () => {
  it('leaves a deterministic source fallback during server rendering', () => {
    const out = html({ code: FLOWCHART })
    expect(out).toBe(
      '<pre><code class="language-mermaid">flowchart TD\n  A --&gt; B\n</code></pre>',
    )
  })

  it('draws the diagram after mounting on the client', async () => {
    const { container } = render(<PeleRenderer code={FLOWCHART} />)
    await waitFor(() =>
      expect(container.querySelector('svg.pele')).not.toBeNull(),
    )
    expect(container.textContent).not.toContain('flowchart TD')
  })

  it('shows the source of a closed fence that cannot be rendered', () => {
    expect(html({ code: INVALID })).toBe(
      '<pre><code class="language-mermaid">flowchart TD\n  A --&gt;\n</code></pre>',
    )
  })

  it.each([
    ['closed', `\`\`\`mermaid\n${FLOWCHART}\`\`\``],
    ['still open', `\`\`\`mermaid\n${FLOWCHART}`],
  ])('draws a %s fence mapped through <Streamup>', async (_, markdown) => {
    const { container } = render(
      createElement(
        Streamup,
        { words, streaming: true, pacing: false, components },
        markdown,
      ),
    )
    await waitFor(() =>
      expect(container.querySelector('svg.pele')).not.toBeNull(),
    )
  })

  it('never shows the source of a fence between two diagrams', async () => {
    const { container, rerender } = render(<PeleRenderer code={FLOWCHART} />)
    await waitFor(() =>
      expect(container.querySelector('svg.pele')).not.toBeNull(),
    )
    rerender(<PeleRenderer code={`${FLOWCHART}  B --> C\n`} />)
    expect(container.textContent).toContain('C')
    expect(container.querySelector('svg.pele')).not.toBeNull()
  })

  it('leaves other languages to the code block it delegates to', () => {
    const out = renderToStaticMarkup(
      createElement(Streamup, { words, components }, '```js\nlet a\n```'),
    )
    expect(out).toBe('<pre><code class="language-js">let a\n</code></pre>')
  })

  describe('while the fence is still open', () => {
    it('shows nothing until a line is complete', async () => {
      const { container } = render(
        <PeleRenderer code="flowchart TD" isIncomplete />,
      )
      await waitFor(() => expect(container.innerHTML).toBe(''))
    })

    it('keeps the last diagram while a line does not parse', async () => {
      const block = (code: string) =>
        createElement(PeleRenderer, { code, isIncomplete: true })
      const { container, rerender } = render(block(FLOWCHART))
      await waitFor(() =>
        expect(container.querySelector('svg.pele')).not.toBeNull(),
      )
      const first = container.innerHTML

      rerender(block(`${FLOWCHART}  B -->\n`))
      await waitFor(() => expect(container.innerHTML).toBe(first))

      rerender(block(`${FLOWCHART}  B --> C\n`))
      await waitFor(() => expect(container.innerHTML).not.toBe(first))
      expect(container.querySelector('svg.pele')).not.toBeNull()
    })

    it('draws complete lines only', async () => {
      const { container, rerender } = render(
        <PeleRenderer code={FLOWCHART} isIncomplete />,
      )
      await waitFor(() =>
        expect(container.querySelector('svg.pele')).not.toBeNull(),
      )
      const first = container.innerHTML
      rerender(<PeleRenderer code={`${FLOWCHART}  B --> C`} isIncomplete />)
      await waitFor(() => expect(container.innerHTML).toBe(first))
    })
  })

  it('gives every instance its own SVG id prefix, which options can override', async () => {
    // `accTitle`/`accDescr` make Pele emit `id`s (`<prefix>-title`, `-desc`).
    // With Pele's constant default prefix, two such diagrams would collide.
    const code =
      'flowchart TD\n  accTitle: Title\n  accDescr: Description\n  A --> B\n'
    const { container } = render(
      createElement(
        'div',
        null,
        createElement(PeleRenderer, { code }),
        createElement(PeleRenderer, { code }),
        createElement(PeleRenderer, { code, options: { idPrefix: 'custom' } }),
      ),
    )
    await waitFor(() =>
      expect(container.querySelectorAll('svg.pele')).toHaveLength(3),
    )
    const ids = [...container.innerHTML.matchAll(/ id="([^"]+)"/g)].map(
      (m) => m[1],
    )
    expect(ids).toContain('custom-title') // the option reaches Pele...
    expect(new Set(ids).size).toBe(ids.length) // ...and nothing collides
  })

  it('does not emit scripts or event handlers for hostile diagram source', async () => {
    const { container } = render(
      <PeleRenderer
        code={[
          'flowchart TD',
          '  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(1)</script>"]',
          '  click A href "javascript:alert(1)"',
          '  click B href "data:text/html,<script>alert(1)</script>"',
          '',
        ].join('\n')}
      />,
    )
    await waitFor(() =>
      expect(container.querySelector('svg.pele')).not.toBeNull(),
    )
    expect(container.innerHTML).not.toMatch(
      /<script|<img|<foreignObject|onerror|javascript:|data:/i,
    )
  })
})
