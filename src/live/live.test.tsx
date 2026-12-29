import * as words from '@pierre/words/html'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProgram } from '../quickjs/index.js'
import { Streamup } from '../streamup.js'
import type { StreamupComponents, StreamupProps, Tags } from '../types.js'
import { tagsIn } from './source.js'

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

type TestProps = Omit<StreamupProps, 'words'>

/** Render `markdown` with a QuickJS program, once the program has started if it needs one. */
async function live(markdown: string, props: TestProps = {}) {
  let starting: Promise<unknown> | undefined
  const program = () => {
    const started = createProgram()
    starting = started
    return started
  }
  const view = render(
    createElement(
      Streamup,
      { words, tags, components, program, ...props },
      markdown,
    ),
  )
  await act(async () => {
    await starting
  })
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

  it('shows an element only while its v-if holds', async () => {
    await live(
      `${cell('const open = signal(false)')}<counter @click="open(!open())">Toggle</counter>\n\n<out value="shown" v-if="open()"/>`,
    )
    expect(screen.queryByRole('status')).toBeNull()
    act(() => fireEvent.click(screen.getByRole('button')))
    expect(screen.getByRole('status').textContent).toBe('shown')
  })
})

describe('what a model writes', () => {
  it('shows {{ }} as its value, a signal called or not, and leaves code alone', async () => {
    const { container } = await live(
      `${cell('const a = signal(2)\nconst b = signal(3)')}\${{ a()*b()*a() }} or **{{ a }}**, not \`{{ a }}\``,
    )
    expect(container.textContent).toBe('$12 or 2, not {{ a }}')
  })

  it('leaves {{ }} as text in a document with no script', async () => {
    const { container } = await live('Write {{ name }} there.')
    expect(container.textContent).toBe('Write {{ name }} there.')
  })

  it('repeats an element for each item, which what is inside it can name', async () => {
    const { container } = await live(
      `${cell(
        'const todos = signal([{ name: "a", done: signal(false) }, { name: "b", done: signal(true) }])\nconst add = () => todos([...todos(), { name: "c", done: signal(false) }])',
      )}<row v-for="(todo, i) in todos">
  <counter :value="todo.done" @click="todo.done(!todo.done())">{{ i }}{{ todo.name }}</counter>
</row>

<counter @click="add">Add</counter>`,
    )
    const texts = () =>
      [...container.querySelectorAll('row button')].map((b) => b.textContent)
    expect(texts()).toEqual(['0a false', '1b true'])
    act(() => fireEvent.click(screen.getByText(/a false/)))
    act(() => fireEvent.click(screen.getByText(/Add/)))
    expect(texts()).toEqual(['0a true', '1b true', '2c false'])
  })

  it('takes tags indented, with no blank lines around their content', async () => {
    const { container } = await live(
      `<row>
  Some **text**.

  <row>
    <out value="a"/>

    <out value="b"/>
  </row>
</row>
After`,
    )
    expect(container.innerHTML.replace(/\s*\n\s*/g, '')).toBe(
      '<row><p>Some <strong>text</strong>.</p><row><output>a</output><output>b</output></row></row><p>After</p>',
    )
  })

  it('reads attributes as HTML does, and drops what a tag does not take', async () => {
    const { container } = await live(
      `<out
  onclick="evil()" class='x' value="a &lt; b &amp;&amp; &quot;c&quot; | d
e"
/>`,
    )
    expect(container.innerHTML).toBe(
      '<output>a &lt; b &amp;&amp; "c" | d\ne</output>',
    )
  })

  it('takes more tags and attributes than Words can list', async () => {
    const many = Array.from({ length: 400 }, (_, i) => `attribute-${i}`)
    const { container } = await live('<out value="a"/>', {
      tags: { ...tags, big: many },
    })
    expect(container.textContent).toBe('a')
  })

  it('drops a value that would load something into an element of HTML', async () => {
    const { container } = await live(
      `${cell('const at = signal("a")')}<svg>\n<circle :fill="'url(//evil/' + at() + ')'" :r="4"/>\n\n<circle :r="5" fill="red"/>\n</svg>`,
      { tags: { svg: [], circle: ['fill', 'r'] } },
    )
    expect(container.innerHTML.replace(/\s*\n\s*/g, '')).toBe(
      '<svg><circle r="4"></circle><circle fill="red" r="5"></circle></svg>',
    )
  })
})

describe('an attribute of an element of HTML', () => {
  const fill = (value: string) =>
    renderToStaticMarkup(
      createElement(
        Streamup,
        {
          words,
          tags: { svg: [], circle: ['fill'], out: ['value'] },
          components,
        },
        `<svg><circle fill="${value}"/></svg>`,
      ),
    )

  it.each([
    'url(https://evil.test/?q=secret)',
    "URL( '//evil.test' )",
    'var(--x, url(//evil.test))',
    'url(#a) url(//evil.test)',
    // Escapes, which CSS reads as `url`.
    'u\\72l(//evil.test)',
    '\\75 rl(//evil.test)',
  ])('is dropped when it loads a URL: %s', (value) => {
    expect(fill(value)).toBe('<svg><circle></circle></svg>')
  })

  it.each(['red', 'rgb(1 2 3)', 'url(#gradient)'])(
    'is kept when it does not: %s',
    (value) => {
      expect(fill(value)).toBe(`<svg><circle fill="${value}"></circle></svg>`)
    },
  )
})

describe('tagsIn', () => {
  it('finds the tags of a name a document renders, not those its code shows', () => {
    expect(
      tagsIn(
        'See <out value="a" :big="b"/>.\n\n```html\n<out value="no"/>\n```\n`<out value="no"/>` <Out\n  value=\'c\'>x</Out>',
        'out',
      ),
    ).toEqual([{ value: 'a', ':big': 'b' }, { value: 'c' }])
  })
})

describe('a document without a program', () => {
  it('shows a live fence as code, and drops directives and undeclared tags', () => {
    const html = renderToStaticMarkup(
      createElement(
        Streamup,
        { words, tags, components },
        `${cell('const n = 1')}<out value="1" v-if="false"/> <span>raw</span> {{ n }}`,
      ),
    )
    expect(html).toBe(
      '<pre><code class="language-js">const n = 1\n</code></pre><p><output>1</output> raw {{ n }}</p>',
    )
  })
})

describe('a cell being written', () => {
  const html = (markdown: string, streaming: boolean) =>
    renderToStaticMarkup(
      createElement(
        Streamup,
        {
          words,
          streaming,
          pacing: false,
          tags: {},
          program: () => new Promise(() => {}),
          components: { 'live-cell': () => <progress /> },
        },
        markdown,
      ),
    )

  it("is `components['live-cell']` until it is whole", () => {
    expect(html('```js live\nconst n', true)).toBe('<progress></progress>')
    expect(html('```js live\nconst n = 1\n```', true)).toBe('')
  })
})

describe('a tag Markdown draws with too', () => {
  const drawn: Tags = { input: ['label'], svg: ['viewBox'] }
  const own: StreamupComponents = {
    input: ({ label }: { label?: string }) => <output>{label}</output>,
    svg: () => <figure />,
  }
  const html = (markdown: string, props: TestProps = {}) =>
    renderToStaticMarkup(createElement(Streamup, { words, ...props }, markdown))

  it("is the component's where the document wrote it, and an element where Markdown drew it", () => {
    const markdown = '- [x] done\n\nSo $x^2$'
    const props = { tags: drawn, components: own }
    expect(html(markdown, props)).toBe(html(markdown))
    expect(
      html('<input label="Name"/>\n\n<svg viewBox="0 0 1 1"></svg>', props),
    ).toBe('<output>Name</output><figure></figure>')
  })

  it('takes a component of its own in a document with no such tag', () => {
    expect(html('So $x$', { components: own })).toBe(
      '<p>So <figure></figure></p>',
    )
  })
})

describe('streaming', () => {
  it('types what shows, and never a script or a tag', () => {
    vi.useFakeTimers()
    const pacing = { tickMs: 100, low: 0, high: 1000, normCps: 10 }
    const element = (markdown: string) =>
      createElement(
        Streamup,
        { words, tags, components, streaming: true, pacing },
        markdown,
      )
    const { container, rerender } = render(element(''))
    rerender(
      element(
        `\`\`\`js live\n${'x()\n'.repeat(50)}\`\`\`\n<out value="a"/>\n\nHi`,
      ),
    )
    act(() => vi.advanceTimersByTime(300))
    expect(container.querySelector('output')?.textContent).toBe('a')
    vi.useRealTimers()
  })

  it('holds back a tag until the stream has written it', () => {
    const element = (markdown: string) =>
      createElement(
        Streamup,
        { words, tags, components, streaming: true, pacing: false },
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
