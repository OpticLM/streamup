/*
 * What a stream has only half written, and would show as something it is not:
 * `**` before the bold text it opens, a table's header as a line of pipes, a
 * formula as TeX. Words completes what it can (`**bo` is bold already); the
 * rest is held back here until the stream has said what it is.
 *
 * Text grows by the character. A table and a formula, whose layout is one
 * piece, grow by the line, as Words' own diagrams do.
 */

const OPENING =
  /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*(?<mark>`{3,}(?!.*`)|~{3,}|\$\$)(?<rest>.*)$/gm

interface Block {
  /** What it opens with: a fence, or `$$`. */
  mark: string
  at: number
  /** Where it ends, once it is closed. */
  end?: number
}

/** The last code block or display formula of the document. */
function lastBlock(markdown: string): Block | undefined {
  let last: Block | undefined
  OPENING.lastIndex = 0
  for (;;) {
    const opening = OPENING.exec(markdown)
    if (!opening?.groups) return last
    const { mark = '', rest = '' } = opening.groups
    if (mark === '$$' && rest.includes('$$')) continue
    const closing =
      mark === '$$'
        ? /\$\$[ \t]*$/gm
        : new RegExp(`^[ \\t>]*${mark[0]}{${mark.length},}[ \\t]*$`, 'gm')
    closing.lastIndex = OPENING.lastIndex
    last = { mark, at: opening.index }
    if (!closing.test(markdown)) return last
    last.end = closing.lastIndex
    OPENING.lastIndex = closing.lastIndex
  }
}

/**
 * A line that so far is only what a block starts with: a bullet, a number, a
 * heading's `#`, a task's box, or the `-` that would make a heading of the line
 * above.
 */
const MARKER =
  /^(?:[-+*=_#>`~ \t]+|[ \t>]*\d{1,9}[.)]?[ \t]*)(?:\[[ xX]?\]?[ \t]*)?$/

/** Characters that open or close something with what comes next. */
const DELIMITERS = /[*_~`\\]+$/

const ROW = /[ \t>]*\|/y

const isRow = (markdown: string, at: number): boolean => {
  ROW.lastIndex = at
  return ROW.test(markdown)
}

/** Where the line that ends before `end` starts. */
const lineBefore = (markdown: string, end: number): number =>
  end < 2 ? 0 : markdown.lastIndexOf('\n', end - 2) + 1

/**
 * Where the unfinished part of a table at the end starts: its last row, or
 * all of it until the row that makes it a table is complete.
 */
function pendingRow(markdown: string, line: number): number | undefined {
  if (line < markdown.length && !isRow(markdown, line)) return undefined
  let start = line
  let rows = 0
  while (start > 0) {
    const before = lineBefore(markdown, start)
    if (!isRow(markdown, before)) break
    start = before
    rows++
  }
  return rows < 2 ? start : line
}

/** Code spans, formulas and escapes that are complete, or a `$` that opens one. */
const SPANS =
  /(?<!`)(`+)(?!`)(?:[\s\S]*?(?<!`)\1(?!`)|[\s\S]*$)|(?<formula>\$\$[\s\S]*?\$\$|\$(?![\s$])[^$]*?(?<![\s\\])\$(?!\d))|\\[\s\S]|(?<open>\$\$?(?!\s)|\$$)/g

/** What after a `$` says it opened no formula: an amount of money, or words. */
const NOT_TEX = /^\d\S*\s+[^\s\\+\-*/=<>^_&|{}()]|(?:^|\s)[a-z]{3,}[\s,.;:]/i

/** Where the paragraph that `end` is in starts: a formula ends in its own. */
function paragraphStart(markdown: string, end: number, after = 0): number {
  const last = markdown
    .slice(Math.max(after, end - 4096), end)
    .split(/\n[ \t>]*\n/)
    .at(-1)
  return end - (last?.length ?? 0)
}

function pendingFormula(markdown: string, after: number): number | undefined {
  const start = paragraphStart(markdown, markdown.length, after)
  const paragraph = markdown.slice(start)
  for (const { index, 0: token, groups } of paragraph.matchAll(SPANS)) {
    if (groups?.open && !NOT_TEX.test(paragraph.slice(index + token.length)))
      return start + index
  }
  return undefined
}

/** Hold back what the end of a stream has only half written. */
export function holdPending(markdown: string, math: boolean): string {
  const line = markdown.lastIndexOf('\n') + 1
  const block = lastBlock(markdown)
  if (block?.end === markdown.length) return markdown
  if (block && block.end === undefined && block.mark !== '$$') {
    // Its first line says what it is: code, a diagram, or a cell of a program.
    if (block.at >= line) return markdown.slice(0, line)
    const closing = markdown.slice(line).trim()
    return closing !== '' && block.mark.startsWith(closing)
      ? markdown.slice(0, line)
      : markdown
  }
  if (block && block.end === undefined && math) {
    // Its complete lines draw; with none yet, there is nothing to draw.
    const drawn = markdown.slice(block.at, line).replace(/^[^$]*\$\$/, '')
    return markdown.slice(0, drawn.trim() === '' ? block.at : line)
  }
  const row = pendingRow(markdown, line)
  if (row !== undefined) return markdown.slice(0, row)
  if (MARKER.test(markdown.slice(line))) return markdown.slice(0, line)
  const held = markdown.replace(DELIMITERS, '')
  return held.slice(0, math ? pendingFormula(held, block?.end ?? 0) : undefined)
}

/**
 * Where a reveal that has come to `end` goes on to: past the formula it is in
 * the middle of, so that no time is spent typing TeX nobody sees.
 */
export function pastFormula(markdown: string, end: number): number {
  const start = paragraphStart(markdown, end)
  for (const { index, 0: token, groups } of markdown
    .slice(start, end + 4096)
    .matchAll(SPANS)) {
    if (start + index >= end) break
    const until = start + index + token.length
    if (groups?.formula && until > end) return until
  }
  return end
}
