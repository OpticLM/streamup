import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { createProgram } from '../quickjs/index.js'
import { Streamup } from '../streamup.js'
import type { StreamupComponents, StreamupProps, Tags } from '../types.js'

afterEach(cleanup)

const tags: Tags = {
  counter: ['value', 'v-on:click'],
  field: ['v-model'],
  out: ['value'],
  row: [],
}

const components: StreamupComponents = {
  counter: ({
    value,
    onClick,
    children,
  }: {
    value?: number
    onClick?: (event: unknown) => void
    children?: ReactNode
  }) => (
    <button type="button" onClick={onClick}>
      {children} {String(value)}
    </button>
  ),
  field: ({
    value,
    onValueChange,
  }: {
    value?: string
    onValueChange?: (value: string) => void
  }) => (
    <input
      aria-label="field"
      value={value ?? ''}
      onChange={(event) => onValueChange?.(event.target.value)}
    />
  ),
  out: ({ value }: { value?: unknown }) => <output>{String(value)}</output>,
}

const cell = (code: string) => `\`\`\`js live\n${code}\n\`\`\`\n\n`

/** Render `markdown` with a QuickJS program, and let the program start. */
async function live(markdown: string, props: StreamupProps = {}) {
  const view = render(
    createElement(
      Streamup,
      { tags, components, program: createProgram, ...props },
      markdown,
    ),
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  return view
}

describe('a document with a program', () => {
  it("binds a component's props to its cells, and runs its events", async () => {
    await live(
      `${cell('const n = signal(1)')}<counter :value="n() * 2" v-on:click="n(n() + 1)">Count</counter>`,
    )
    const button = screen.getByRole('button')
    expect(button.textContent).toBe('Count 2')
    act(() => fireEvent.click(button))
    expect(button.textContent).toBe('Count 4')
  })

  it('binds a value both ways with v-model', async () => {
    await live(
      `${cell('const name = signal("Ada")')}<field v-model="name"/>\n\n<out :value="'Hi ' + name()"/>`,
    )
    expect(screen.getByRole('status').textContent).toBe('Hi Ada')
    act(() =>
      fireEvent.change(screen.getByLabelText('field'), {
        target: { value: 'Bo' },
      }),
    )
    expect(screen.getByRole('status').textContent).toBe('Hi Bo')
  })

  it('shows an element only while it is not hidden', async () => {
    await live(
      `${cell('const open = signal(false)')}<counter v-on:click="open(!open())">Toggle</counter>\n\n<out value="shown" :hidden="!open()"/>`,
    )
    expect(screen.queryByRole('status')).toBeNull()
    act(() => fireEvent.click(screen.getByRole('button')))
    expect(screen.getByRole('status').textContent).toBe('shown')
  })
})

describe('a document without a program', () => {
  it('shows a live fence as code, and drops directives and undeclared tags', () => {
    const html = renderToStaticMarkup(
      createElement(
        Streamup,
        { tags, components },
        `${cell('const n = 1')}<out value="1" :hidden="true"/> <span>raw</span>`,
      ),
    )
    expect(html).toBe(
      '<pre><code class="language-js">const n = 1\n</code></pre><p><output>1</output> raw</p>',
    )
  })
})

describe('streaming', () => {
  it('holds back a tag until the stream has written it', () => {
    const element = (markdown: string) =>
      createElement(
        Streamup,
        { tags, components, streaming: true, pacing: false },
        markdown,
      )
    const { container, rerender } = render(element(''))
    rerender(element('<row>\n<out value="a"/>\n<out val'))
    expect(container.innerHTML).toBe('<row>\n<output>a</output>\n</row>')
    rerender(element('<row>\n<out value="a"/>\n<out value="b"/>'))
    expect(container.innerHTML).toBe(
      '<row>\n<output>a</output>\n<output>b</output>\n</row>',
    )
  })
})
