import type { Tags } from './directives.js'

/** The element `{{ expression }}` stands for, which shows the expression's value. */
export const VALUE_TAG = 'live-value'

/**
 * The attribute a tag's own attributes reach Words in, as they are written.
 * CommonMark has no `@click`, and Words' list of what it allows is short:
 * `readAttributes` reads them, once Words has read the tag.
 */
export const ATTRIBUTES_NAME = 'attributes'

/** An attribute, as HTML reads one: `@click` too. */
const ATTRIBUTE =
  /\s+(?<attribute>[^\s"'<>/=]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'<>`]+)))?/
    .source
const ATTRIBUTES = `(?:${ATTRIBUTE.replace(/\(\?<\w+>/g, '(?:')})*`

const TAG = `<(?<close>/?)(?<name>[a-zA-Z][\\w-]*)(?<attributes>${ATTRIBUTES})\\s*(?<empty>/?)>`

/**
 * What is not plain text in a document: its fences and code spans, which hold
 * tags as text, then its interpolations and its tags.
 */
const TOKEN = new RegExp(
  [
    /^[ \t>]*(?<fence>`{3,}(?!.*`)|~{3,})(?<info>.*)(?:\n(?![ \t>]*\k<fence>[`~]*[ \t]*$).*)*(?:\n.*)?/
      .source,
    /(?<!`)(?<ticks>`+)(?!`)(?:.|\n(?!\s*\n))*?(?<!`)\k<ticks>(?!`)/.source,
    /(?<dollar>(?<!\\)\$)?\{\{(?<expression>.*?)\}\}/.source,
    TAG,
  ].join('|'),
  'gm',
)

const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/
const LIVE = /\s*(?:js|javascript)\s(?:.*\s)?live(?!\S)/.source
const LIVE_INFO = new RegExp(`^${LIVE}`)
const CELL = new RegExp(`^[ \\t>]*(?:\`{3,}|~{3,})${LIVE}`, 'm')

/** Whether a fence's info string makes it a cell of the document's program. */
export const isLive = (info: string): boolean => LIVE_INFO.test(info)

/** Whether `markdown` has a cell, open or closed: state, for its `{{ }}` to show. */
export const hasCells = (markdown: string): boolean => CELL.test(markdown)

const isDeclared = (tags: Tags, name: string | undefined): boolean =>
  name !== undefined && Object.hasOwn(tags, name.toLowerCase())

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '\n': '&#10;',
  '|': '&#124;',
}

/** `text` as an attribute's value, on one line and in one cell of a table. */
const escaped = (text: string): string =>
  text.replace(/[&"<\n|]/g, (character) => ESCAPES[character] ?? '')

/** A tag's attributes as they are written, each by its name, `true` for one with no value. */
export function attributesOf(written: string): [string, string | true][] {
  return Array.from(
    ` ${written}`.matchAll(new RegExp(ATTRIBUTE, 'g')),
    ({ groups = {} }) => [
      groups.attribute ?? '',
      groups.double ?? groups.single ?? groups.bare ?? true,
    ],
  )
}

/**
 * Each declared tag on one line, its attributes in one; and each
 * `{{ expression }}` as an element, safe from the Markdown and the math its
 * characters would mean.
 */
function writeTags(markdown: string, tags: Tags, interpolate: boolean): string {
  return markdown.replace(TOKEN, (token: string, ...rest) => {
    const { dollar, expression, close, name, attributes, empty } = rest.at(
      -1,
    ) as Record<string, string | undefined>
    if (expression !== undefined)
      return interpolate
        ? `${dollar ? '\\$' : ''}<${VALUE_TAG} :value="${escaped(expression)}"/>`
        : token
    if (!isDeclared(tags, name)) return token
    const written = attributes?.trim()
      ? ` ${ATTRIBUTES_NAME}="${escaped(attributes.trim())}"`
      : ''
    return `<${close}${name}${written}${empty}>`
  })
}

/** Elements whose content is HTML's own, with no Markdown in it. */
const RAW = /^\s*<(svg|table)\b/i

/**
 * Lay out the lines as Markdown reads them. A line of nothing but tags stands
 * apart, between blank lines, so the content of a tag is Markdown whether or
 * not blank lines set it off; and the content of a tag loses the indentation
 * it has for being inside, which Markdown would read as code.
 */
function layOut(markdown: string, tags: Tags): string {
  const tag = new RegExp(TAG, 'g')
  const lines: string[] = []
  /** The open tags: where each stands, and what its content is moved by. */
  const open: { name: string; at: number; shift?: number }[] = []
  let fence = ''
  let raw: string | undefined
  let apart = false

  const write = (line: string, sets: boolean) => {
    const blank = line.trim() === ''
    if ((sets || (apart && !blank)) && lines.length > 0 && lines.at(-1) !== '')
      lines.push('')
    lines.push(blank ? '' : line)
    apart = sets || (apart && blank)
  }
  const moved = (line: string) => {
    const at = line.search(/\S/)
    if (at === -1) return line
    const inside = open.at(-1)
    if (inside === undefined) return line
    inside.shift ??= Math.max(0, at - inside.at)
    return line.slice(Math.min(at, inside.shift))
  }

  for (const line of markdown.split('\n')) {
    if (fence) {
      write(moved(line), false)
      const [, closing] = FENCE.exec(line) ?? []
      if (closing?.startsWith(fence)) fence = ''
      continue
    }
    if (raw) {
      if (line.trim() !== '') lines.push(moved(line))
      if (line.toLowerCase().includes(`</${raw}>`)) {
        raw = undefined
        apart = true
      }
      continue
    }
    fence = FENCE.exec(line)?.[1] ?? ''
    if (fence) {
      write(moved(line), false)
      continue
    }
    const name = RAW.exec(line)?.[1]?.toLowerCase()
    if (isDeclared(tags, name)) {
      write(moved(line), true)
      if (!line.toLowerCase().includes(`</${name}>`)) raw = name
      continue
    }
    const found = [...line.matchAll(tag)]
    const alone =
      found.length > 0 &&
      line.replace(tag, '').trim() === '' &&
      found.every(({ groups }) => isDeclared(tags, groups?.name))
    if (!alone) {
      write(moved(line), false)
      continue
    }
    // A closing tag stands with the content its element is part of.
    let out: string | undefined
    for (const { groups } of found) {
      const name = groups?.name?.toLowerCase() ?? ''
      if (groups?.close) {
        const at = open.map((tag) => tag.name).lastIndexOf(name)
        if (at !== -1) open.length = at
      }
      out ??= moved(line)
      if (!groups?.close && !groups?.empty)
        open.push({ name, at: out.search(/\S/) })
    }
    write(out ?? line, true)
  }
  return lines.join('\n')
}

/**
 * The Markdown Words reads, from the Markdown a model writes. Models indent
 * nested tags, leave out blank lines and write `@click` and `{{ }}`, as in
 * the HTML and the Vue they know, and CommonMark reads each as something
 * else. `{{ }}` stands for a value only where `interpolate`.
 */
export const toMarkdown = (
  source: string,
  tags: Tags,
  interpolate: boolean,
): string => layOut(writeTags(source, tags, interpolate), tags)

const UNFINISHED_TAG = new RegExp(
  `</?([a-zA-Z][\\w-]*)(${ATTRIBUTES}(?:\\s+[^\\s"'<>/=]+\\s*=\\s*(?:"[^"]*|'[^']*)?)?\\s*/?)$`,
)
const UNFINISHED_VALUE = /\$?\{(?:\{(?:(?!\}\}).)*)?$/

/**
 * Hold back a tag of `tags`, or an interpolation, that the stream is still
 * writing. Words hides a tag that opens a block, but one inside an open
 * element would flash as text.
 */
export function holdUnfinished(
  markdown: string,
  tags: Tags,
  interpolate: boolean,
): string {
  // Both are short: look only at the end, which also bounds the search.
  const tail = markdown.slice(-2048)
  const hold = (at: number) =>
    markdown.slice(0, markdown.length - tail.length + at)
  const value = interpolate ? UNFINISHED_VALUE.exec(tail) : null
  if (value) return hold(value.index)
  const match = UNFINISHED_TAG.exec(tail)
  const name = match?.[1]?.toLowerCase()
  if (!match || name === undefined) return markdown
  const pending =
    match[2] === ''
      ? Object.keys(tags).some((tag) => tag.startsWith(name))
      : isDeclared(tags, name)
  return pending ? hold(match.index) : markdown
}

/**
 * The attributes of each tag named `name` in `markdown`, in order, as they are
 * written: for a host that must know what a document shows before it is
 * rendered. A tag in a code block or a code span is text, and is none.
 */
export const tagsIn = (
  markdown: string,
  name: string,
): Record<string, string | true>[] =>
  Array.from(markdown.matchAll(TOKEN), ({ groups }) => groups).flatMap(
    (groups) =>
      groups?.name?.toLowerCase() === name && !groups.close
        ? [Object.fromEntries(attributesOf(groups.attributes ?? ''))]
        : [],
  )

/**
 * Where a reveal that has come to `end` goes on to: past the cell, the tag or
 * the interpolation it is in the middle of, none of which shows while it is
 * written, so that no time is spent typing what nobody sees.
 */
export function pastHidden(source: string, end: number, tags: Tags): number {
  for (const { index, 0: token, groups } of source.matchAll(TOKEN)) {
    if (index >= end) break
    if (index + token.length <= end) continue
    return groups?.expression !== undefined ||
      isLive(groups?.info ?? '') ||
      isDeclared(tags, groups?.name)
      ? index + token.length
      : end
  }
  return end
}
