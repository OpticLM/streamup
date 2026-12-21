/**
 * What runs a document's code: its `js live` fences, the program's cells,
 * in one scope, and the expressions and statements of its directives against
 * that scope. Values cross it as data, never as code, so a program can run
 * anywhere, such as a sandbox.
 */
export interface Program {
  /**
   * Run the document's complete cells, in document order. Cells the program
   * has run are not run again. If `cells` no longer starts with them, the
   * program starts over and runs them all.
   */
  run(cells: readonly string[]): void
  /**
   * Call `onValue` with the value of `expression` at once, then whenever it
   * changes, until the returned function is called. A value is `undefined`
   * while the expression throws. One that throws is tried again once `run`
   * has run more cells, which may define the names it reads.
   */
  watch(expression: string, onValue: (value: unknown) => void): () => void
  /** Run `statements` for an event the user caused, with `$event` set to `event`. */
  handle(statements: string, event: unknown): void
  dispose(): void
}

/** Makes the program of one document, when the document first needs one. */
export type CreateProgram = () => Promise<Program>
