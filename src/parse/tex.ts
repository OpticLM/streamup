import { CODE_SPAN, FENCED } from './code.js'

/** Text up to a delimiter, within one paragraph. */
const TEX = /(?:(?!\n[ \t>]*\n)[\s\S])*?/.source

const delimiters = (end: string) =>
  new RegExp(
    [
      FENCED,
      CODE_SPAN,
      /\$\$[\s\S]*?\$\$/.source,
      `\\\\\\((?<inline>${TEX})(?:\\\\\\)${end})`,
      `\\\\\\[(?<display>${TEX})(?:\\\\\\]${end})`,
      // An escape, so that the second backslash of `\\[4pt]` opens nothing.
      /\\[\s\S]/.source,
    ].join('|'),
    'gm',
  )

const CLOSED = delimiters('')
/** The last formula may still be open: it goes on to the end. */
const OPEN = delimiters('|(?![\\s\\S])')

/** What tells a formula from brackets escaped for Markdown, as in `\[1\]`. */
const FORMULA = /^\s|^$|[\\^_={}<>+]/

/**
 * Write LaTeX's own delimiters, `\(…\)` and `\[…\]`, as the `$…$` and `$$…$$`
 * Words reads. Many models use them, and Markdown would read each as an
 * escaped bracket.
 */
export function texDelimiters(markdown: string, live: boolean): string {
  if (!/\\[([]/.test(markdown)) return markdown
  return markdown.replace(live ? OPEN : CLOSED, (token: string, ...rest) => {
    const { inline, display } = rest.at(-1) as Record<
      string,
      string | undefined
    >
    if (inline !== undefined) {
      // `$` opens and closes a formula only next to its text.
      if (!token.endsWith('\\)')) return `$${inline.trimStart()}`
      return inline.trim() === '' ? token : `$${inline.trim()}$`
    }
    if (display === undefined || !FORMULA.test(display)) return token
    return `$$${display}${token.endsWith('\\]') ? '$$' : ''}`
  })
}
