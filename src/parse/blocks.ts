/**
 * How footnotes render:
 *
 * - `'section'` (default): GFM — numbered references linking to a trailing
 *   `<section data-footnotes>`.
 * - `'inline'`: every reference becomes a `<footnote-ref>` element and
 *   definitions are lifted out of the body into `footnotes`.
 */
export type FootnoteMode = 'section' | 'inline'

export interface SplitDocument {
  /** The HTML of each top-level block. */
  blocks: string[]
  /** Footnote contents as HTML, keyed by number (inline mode). */
  footnotes: ReadonlyMap<string, string>
}

/** Elements Words writes without a closing tag or `/>`. */
const VOID = /<(?:br|hr|img|input)[\s/>]/y

/** Whether `block` is the footnote section Words appends. */
export const isFootnoteSection = (block: string): boolean =>
  block.startsWith('<section ') &&
  block.includes('class="footnotes"') &&
  block.includes('data-footnotes')

const FOOTNOTE_ITEM = /^<li[^>]* id="fn-([^"]+)">/

/** A footnote's links back to its references, which only the section needs. */
const BACKREF = /\s*<a [^>]*class="footnote-backref"[^>]*>.*?<\/a>/g

/**
 * A tail that may still turn into footnote syntax: a line that is so far just
 * the opening of a definition (`[`, `[^label`, `[^label]`), or an unclosed
 * `[^label` reference.
 */
const PENDING_FOOTNOTE = /(?:(?<=^|\n)\[(?:\^[^\s[\]]*\]?)?|\[\^[^\s[\]]*)$/

/**
 * Split HTML written by Words into its top-level elements. Words escapes `<`
 * in text and in attribute values, so every `<` opens a tag and the next `>`
 * closes it.
 */
export function splitHtml(html: string): string[] {
  const blocks: string[] = []
  let depth = 0
  let start = 0
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at + 1)) {
    const end = html.indexOf('>', at) + 1
    if (depth === 0) start = at
    VOID.lastIndex = at
    if (html[at + 1] === '/') depth--
    else if (html[end - 2] !== '/' && !VOID.test(html)) depth++
    if (depth === 0) blocks.push(html.slice(start, end))
  }
  return blocks
}

/**
 * Split a rendered document into blocks. Inline footnote mode lifts the
 * footnote section out of the body, as one content per footnote.
 */
export function splitDocument(
  html: string,
  footnotes: FootnoteMode = 'section',
): SplitDocument {
  const blocks = splitHtml(html)
  const section = blocks.at(-1)
  if (footnotes === 'section' || !section || !isFootnoteSection(section))
    return { blocks, footnotes: new Map() }
  blocks.pop()
  const listStart = section.indexOf('<ol')
  const listOpenEnd = section.indexOf('>', listStart) + 1
  const list = section.slice(listOpenEnd, section.lastIndexOf('</ol>'))
  const contents = new Map<string, string>()
  for (const item of splitHtml(list)) {
    const open = FOOTNOTE_ITEM.exec(item)
    if (!open?.[1]) continue
    const content = item
      .slice(open[0].length, -'</li>'.length)
      .replace(BACKREF, '')
      .trim()
    // A definition with no content yet, such as `[^1]:`, has nothing to show.
    if (content !== '') contents.set(open[1], content)
  }
  return { blocks, footnotes: contents }
}

const OPEN_FENCE = '<pre data-markdown-incomplete>'
const OPEN_WORDS_FENCE =
  /<div data-markdown="code-block"[^>]*(?<mark> data-incomplete="true")[^>]*>/

/**
 * Words marks an open fence whether or not more text is coming, and ends its
 * last line with LF even while the line is half written. Make the HTML say
 * what is true: an open fence is incomplete only while `live`, and then its
 * last line has no LF until `markdown` ends with one. Words' own HTML
 * formatter does the same before it calls its code plugins; without it,
 * Words' Mermaid plugin draws half-written lines and blanks between them.
 * There is at most one open fence: the one the document ends in.
 */
export function settleOpenFence(
  html: string,
  markdown: string,
  live: boolean,
): string {
  const open = OPEN_WORDS_FENCE.exec(html)
  if (open) {
    if (!live)
      return (
        html.slice(0, open.index) +
        open[0].replace(open.groups?.mark ?? '', '') +
        html.slice(open.index + open[0].length)
      )
    if (/[\n\r]$/.test(markdown)) return html
    const end = html.indexOf('</span></code></pre>', open.index)
    return html[end - 1] === '\n'
      ? html.slice(0, end - 1) + html.slice(end)
      : html
  }
  const legacyAt = html.indexOf(OPEN_FENCE)
  if (legacyAt === -1) return html
  if (!live)
    return `${html.slice(0, legacyAt)}<pre>${html.slice(legacyAt + OPEN_FENCE.length)}`
  if (/[\n\r]$/.test(markdown)) return html
  const end = html.indexOf('</code></pre>', legacyAt)
  return html[end - 1] === '\n'
    ? html.slice(0, end - 1) + html.slice(end)
    : html
}

/**
 * Hold back pending footnote syntax at the end of a stream. A definition's
 * opening would flash as a paragraph, and an unclosed `[^label` as text.
 */
export function holdPendingFootnote(markdown: string): string {
  return markdown.replace(PENDING_FOOTNOTE, '')
}
