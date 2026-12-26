import { createHtmlRenderer } from '@pierre/words/html'
import { describe, expect, it } from 'vitest'
import GFM from '../../demo/gfm.md?raw'
import { splitHtml } from './blocks.js'
import { holdPending, pastFormula } from './pending.js'
import { texDelimiters } from './tex.js'

const renderer = createHtmlRenderer({
  cjk: true,
  controls: false,
  lineNumbers: false,
  math: true,
})

const render = (markdown: string) =>
  splitHtml(
    renderer.render(
      holdPending(texDelimiters(markdown, true), true),
      true,
      true,
    ).html,
  )

/** What a block reads as: its element, and its text, a formula being one mark. */
const reads = (block: string) =>
  /^<[a-z0-9]+/.exec(block)?.[0] +
  block
    .replace(/<svg[\s\S]*?<\/svg>/g, '▣')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trimEnd()

describe('holdPending', () => {
  it('never takes back what a stream has shown', () => {
    const takenBack: string[] = []
    let before: string[] = []
    let source = ''
    for (const character of GFM) {
      source += character
      const now = render(source).map(reads)
      before.forEach((block, i) => {
        if (!now[i]?.startsWith(block))
          takenBack.push(`${source.slice(-20)} → ${block} → ${now[i]}`)
      })
      before = now
    }
    expect(takenBack).toEqual([])
  })

  const held = (markdown: string) => holdPending(markdown, true)

  it.each([
    ['a table until its second line', 'Hi\n\n| a | b |\n| - ', 'Hi\n\n'],
    [
      "a table's unfinished row",
      '| a |\n| - |\n| 1 |\n| 2',
      '| a |\n| - |\n| 1 |\n',
    ],
    ['a formula until it closes', 'So $x^2 + ', 'So '],
    ['a display formula until its first line', 'So\n\n$$\n\\fra', 'So\n\n'],
    ["a display formula's unfinished line", '$$\na\\\\\n\\fra', '$$\na\\\\\n'],
    ['the line that would make a heading of its paragraph', 'So\n-', 'So\n'],
    ['a fence until its first line says what it is', 'So\n\n```js', 'So\n\n'],
    ["a task's box until the task", 'So\n\n- [x] ', 'So\n\n'],
    ['the start of a closing fence', '```js\na\n``', '```js\na\n'],
    ['delimiters that open or close', 'So **', 'So '],
  ])('holds back %s', (_, markdown, shown) => {
    expect(held(markdown)).toBe(shown)
  })

  it.each([
    ['money', 'It costs $5 now'],
    ['words after a dollar sign', 'Set $PATH to the directory'],
    ['a dollar sign in code', 'Set `$PATH'],
    ['code', '```sh\necho $HOME | grep -'],
    ['a line of pipes that is no table', '| a\nb'],
    ['a closed fence', '```js\na\n```'],
  ])('shows %s', (_, markdown) => {
    expect(held(markdown)).toBe(markdown)
  })

  it('leaves dollar signs alone without math', () => {
    expect(holdPending('So $x', false)).toBe('So $x')
  })
})

describe('pastFormula', () => {
  it('goes to the end of a formula, and nowhere from other text', () => {
    const markdown = 'So $x^2$ is a square'
    expect(pastFormula(markdown, 5)).toBe('So $x^2$'.length)
    expect(pastFormula(markdown, 2)).toBe(2)
    expect(pastFormula(markdown, 12)).toBe(12)
  })
})

describe('texDelimiters', () => {
  it.each([
    ['\\( x^2 \\)', '$x^2$'],
    ['So \\[ x = 1 \\]', 'So $$ x = 1 $$'],
    ['\\[\na \\\\[4pt]\nb\n\\]', '$$\na \\\\[4pt]\nb\n$$'],
  ])('writes %j as %j', (markdown, written) => {
    expect(texDelimiters(markdown, false)).toBe(written)
  })

  it.each([
    'an escaped \\[1\\] reference',
    '`\\(x\\)`',
    '```tex\n\\[ x \\]\n```',
    '\\[ never closed',
  ])('leaves %j alone', (markdown) => {
    expect(texDelimiters(markdown, false)).toBe(markdown)
  })

  it('opens a formula the stream has not closed yet', () => {
    expect(texDelimiters('So \\( x', true)).toBe('So $x')
  })
})
