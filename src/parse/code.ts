/*
 * Code in Markdown, as sources for the expressions that must pass over it.
 * Each matches it whole; an open fence runs to the end of the document.
 */

/** A fenced code block, with its `fence` and its `info` string. Needs the `m` flag. */
export const FENCED =
  /^[ \t>]*(?<fence>`{3,}(?!.*`)|~{3,})(?<info>.*)(?:\n(?![ \t>]*\k<fence>[`~]*[ \t]*$).*)*(?:\n.*)?/
    .source

/** A code span, which ends in its own paragraph. */
export const CODE_SPAN =
  /(?<!`)(?<ticks>`+)(?!`)(?:.|\n(?!\s*\n))*?(?<!`)\k<ticks>(?!`)/.source
