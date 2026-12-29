/**
 * Puts code in the scope it is written in, as the body of an arrow function:
 * `(expression)` or `{statements}`. Inside a `v-for`, that is its item.
 */
export type Scope = (body: string) => string

/** The top-level scope of a document's program. */
export const rootScope: Scope = (body) => `(() => ${body})()`

/** `expression`, where a signal stands for its value, called or not. */
export const readOf = (expression: string): string =>
  `(((v) => typeof v === 'function' ? v() : v)(${expression}\n))`

/** A handler given as a function, by name or in place, as Vue tells one from statements. */
const FUNCTION =
  /^\s*(?:[\w$]+(?:\.[\w$]+|\[[^\]]+\])*\s*$|(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>)/

/** `code` as handler statements, calling it with `$event` when written as a function. */
export const statementsOf = (code: string): string =>
  FUNCTION.test(code) ? `(${code}\n)($event)` : code

/** `:stroke-width` as camelCase (`strokeWidth`). */
export const propOf = (attribute: string): string =>
  attribute.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())

/** The items of what a `v-for` goes over: a list, an object's values, or `1` to a number. */
export const itemsOf = (list: string): string =>
  `((v) => typeof v === 'number' ? Array.from({ length: v }, (_, i) => i + 1) : Object.values(v ?? []))(${readOf(list)})`

export interface BoundDirectives {
  /** `[propName, scopedExpression]` entries to watch on the program. */
  watched: [prop: string, expression: string][]
  /** `[handlerPropName, scopedStatements]` entries to run on events. */
  handlers: [prop: string, statements: string][]
  /** Static attributes passed through unchanged. */
  props: Record<string, unknown>
}

/**
 * An element's directives, read from its attributes:
 * - `:name="expression"` binds prop `name` to the expression's value;
 * - `v-if="expression"` shows the element while the value is truthy;
 * - `v-model="signal"` binds `value` to the signal, and sets the signal to
 *   what `onValueChange` reports;
 * - `v-on:event="statements"` runs the statements on `onEvent`, with
 *   `$event` set to what it reports, or calls the function it names with it.
 */
export function directives(
  attributes: Record<string, unknown>,
  scope: Scope = rootScope,
): BoundDirectives {
  const watched: [prop: string, expression: string][] = []
  const handlers: [prop: string, statements: string][] = []
  const props: Record<string, unknown> = {}
  const watch = (prop: string, expression: string) =>
    watched.push([prop, scope(readOf(expression))])
  const on = (event: string, statements: string) =>
    handlers.push([
      `on${event[0]?.toUpperCase()}${event.slice(1)}`,
      scope(`{${statements}\n}`),
    ])
  for (const [name, value] of Object.entries(attributes)) {
    const code = String(value)
    if (name.startsWith(':')) watch(propOf(name.slice(1)), code)
    else if (name === 'v-if') watch('v-if', code)
    else if (name === 'v-model') {
      watch('value', code)
      on('valueChange', `(${code})($event)`)
    } else if (name.startsWith('v-on:'))
      on(name.slice('v-on:'.length), statementsOf(code))
    else props[name] = value
  }
  return { watched, handlers, props }
}

const EACH = /^\s*\(?(.*?)\)?\s+(?:in|of)\s+([\s\S]+)$/

export interface EachBinding {
  /** Loop variable binding pattern, e.g. `item` or `item, index`. */
  names: string
  /** Source list expression as written. */
  list: string
  /** Expression evaluating to the normalized array of items. */
  items: string
  /** Scoped expression evaluating to the item count. */
  countExpression: string
  /** Scope wrapper for the item at `index`. */
  scopeAt: (index: number) => Scope
}

/**
 * Parse a `v-for` attribute (e.g. `"(item, index) in list"`) into the count
 * expression and per-item scope builder shared by React and non-React hosts.
 */
export function parseEach(each: string, outer: Scope = rootScope): EachBinding {
  const [, names = '', list = '[]'] = EACH.exec(each) ?? []
  const items = itemsOf(list)
  return {
    names,
    list,
    items,
    countExpression: outer(`(${items}.length)`),
    scopeAt: (index: number) => (body: string) =>
      outer(`(((${names}) => ${body})(${items}[${index}], ${index}))`),
  }
}

/** What reaches a program of what a component reports: data, not an event object. */
export const eventData = (value: unknown): unknown =>
  typeof value !== 'object' ||
  value === null ||
  Array.isArray(value) ||
  Object.getPrototypeOf(value) === Object.prototype
    ? value
    : undefined
