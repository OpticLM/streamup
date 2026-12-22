import type { ElementType, ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { StreamupComponents } from '../types.js'
import type { Program } from './program.js'
import { VALUE_TAG } from './source.js'

/** What an element with directives binds to: the document's program, once it runs. */
export const LiveContext = createContext<{
  program?: Program
  components: StreamupComponents
}>({ components: {} })

/**
 * Puts code in the scope it is written in, as the body of an arrow function:
 * `(expression)` or `{statements}`. Inside a `v-for`, that is its item.
 */
type Scope = (body: string) => string

const ScopeContext = createContext<Scope>((body) => `(() => ${body})()`)

/** `expression`, where a signal stands for its value, called or not. */
const readOf = (expression: string): string =>
  `(((v) => typeof v === 'function' ? v() : v)(${expression}\n))`

/** A handler given as a function, by name or in place, as Vue tells one from statements. */
const FUNCTION =
  /^\s*(?:[\w$]+(?:\.[\w$]+|\[[^\]]+\])*\s*$|(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>)/

const statementsOf = (code: string): string =>
  FUNCTION.test(code) ? `(${code}\n)($event)` : code

/** `:stroke-width` as React names it. */
const propOf = (attribute: string): string =>
  attribute.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())

/**
 * An element's directives, read from its attributes:
 * - `:name="expression"` binds prop `name` to the expression's value;
 * - `v-if="expression"` shows the element while the value is truthy;
 * - `v-model="signal"` binds `value` to the signal, and sets the signal to
 *   what `onValueChange` reports;
 * - `v-on:event="statements"` runs the statements on `onEvent`, with
 *   `$event` set to what it reports, or calls the function it names with it.
 */
function directives(attributes: Record<string, unknown>, scope: Scope) {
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

/** The values of `watched` expressions, by name, once the program has them all. */
function useValues(
  watched: readonly (readonly [name: string, expression: string])[],
): Record<string, unknown> | undefined {
  const { program } = useContext(LiveContext)
  const [values, setValues] = useState<Record<string, unknown>>()
  // Streaming renders a block again with every token: what an element watches
  // is the same expressions in a new array.
  const key = JSON.stringify(watched)
  useEffect(() => {
    if (!program) return
    const current: Record<string, unknown> = {}
    let subscribed = false
    const stops = (JSON.parse(key) as typeof watched).map(
      ([name, expression]) =>
        program.watch(expression, (value) => {
          current[name] = value
          if (subscribed) setValues({ ...current })
        }),
    )
    subscribed = true
    setValues({ ...current })
    return () => {
      for (const stop of stops) stop()
    }
  }, [program, key])
  return watched.length === 0 ? {} : values
}

/** What reaches a program of what a component reports: data, not an event object. */
const data = (value: unknown): unknown =>
  typeof value !== 'object' ||
  value === null ||
  Array.isArray(value) ||
  Object.getPrototypeOf(value) === Object.prototype
    ? value
    : undefined

/** How `{{ expression }}` shows its value, unless `components['live-value']` does. */
const Value = ({ value }: { value?: unknown }): ReactNode =>
  typeof value === 'object' && value !== null
    ? JSON.stringify(value)
    : value === undefined || value === null
      ? null
      : String(value)

/**
 * An element of HTML's own takes a program's values as they are, and CSS in
 * one could load a URL, which would carry data out: such a value is dropped.
 */
const loads = (value: unknown): boolean =>
  typeof value === 'string' && /url\s*\(/i.test(value)

/** An element with directives. It shows once its program has the values of its bound props. */
export function Bound({
  tag,
  node: _node,
  children,
  ...attributes
}: {
  tag: string
  node?: unknown
  children?: ReactNode
  [attribute: string]: unknown
}) {
  const { program, components } = useContext(LiveContext)
  const { watched, handlers, props } = directives(
    attributes,
    useContext(ScopeContext),
  )
  const values = useValues(watched)
  const handlersKey = JSON.stringify(handlers)
  const on = useMemo(
    () =>
      Object.fromEntries(
        (JSON.parse(handlersKey) as typeof handlers).map(
          ([prop, statements]) => [
            prop,
            (event?: unknown) => program?.handle(statements, data(event)),
          ],
        ),
      ),
    [program, handlersKey],
  )

  if (values === undefined) return null
  const { 'v-if': shown = !('v-if' in attributes), ...bound } = values
  if (!shown) return null
  // A tag no component takes is HTML's or SVG's own.
  const Component = (components[tag] ??
    (tag === VALUE_TAG ? Value : tag)) as ElementType
  if (typeof Component === 'string')
    for (const name of Object.keys(bound))
      if (loads(bound[name])) delete bound[name]
  return (
    <Component {...props} {...bound} {...on}>
      {children}
    </Component>
  )
}

/** The items of what a `v-for` goes over: a list, an object's values, or `1` to a number. */
const itemsOf = (list: string): string =>
  `((v) => typeof v === 'number' ? Array.from({ length: v }, (_, i) => i + 1) : Object.values(v ?? []))(${readOf(list)})`

/**
 * An element with `v-for="item in list"`, once for each item, which the
 * expressions inside it can name; `(item, index) in list` names its place too.
 */
export function Each({
  each,
  children,
}: {
  each: string
  children?: ReactNode
}) {
  const outer = useContext(ScopeContext)
  const [, names = '', list = '[]'] =
    /^\s*\(?(.*?)\)?\s+(?:in|of)\s+([\s\S]+)$/.exec(each) ?? []
  const items = itemsOf(list)
  const { count } = useValues([['count', outer(`(${items}.length)`)]]) ?? {}
  const length = typeof count === 'number' ? count : 0
  return Array.from({ length }, (_, index) => (
    <ScopeContext.Provider
      key={index}
      value={(body) =>
        outer(`(((${names}) => ${body})(${items}[${index}], ${index}))`)
      }
    >
      {children}
    </ScopeContext.Provider>
  ))
}
