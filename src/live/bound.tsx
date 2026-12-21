import type { ElementType } from 'react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { StreamupComponents } from '../types.js'
import type { Program } from './program.js'

/** What an element with directives binds to: the document's program, once it runs. */
export const LiveContext = createContext<{
  program?: Program
  components: StreamupComponents
}>({ components: {} })

/**
 * An element's directives, read from its attributes:
 * - `:name="expression"` binds prop `name` to the expression's value;
 * - `v-model="signal"` binds `value` to the signal, and sets the signal to
 *   what `onValueChange` reports;
 * - `v-on:event="statements"` runs the statements on `onEvent`, with
 *   `$event` set to what it reports.
 */
function directives(attributes: Record<string, unknown>) {
  const watched: [prop: string, expression: string][] = []
  const handlers: [prop: string, statements: string][] = []
  const props: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(attributes)) {
    const code = String(value)
    if (name.startsWith(':')) watched.push([name.slice(1), code])
    else if (name === 'v-model') {
      watched.push(['value', `(${code})()`])
      handlers.push(['onValueChange', `(${code})($event)`])
    } else if (name.startsWith('v-on:')) {
      const event = name.slice('v-on:'.length)
      handlers.push([`on${event[0]?.toUpperCase()}${event.slice(1)}`, code])
    } else props[name] = value
  }
  return { watched, handlers, props }
}

/** What reaches a program of what a component reports: data, not an event object. */
const data = (value: unknown): unknown =>
  typeof value !== 'object' ||
  value === null ||
  Array.isArray(value) ||
  Object.getPrototypeOf(value) === Object.prototype
    ? value
    : undefined

/**
 * An element with directives. It shows once its program has the values of
 * its bound props, and not while `hidden` is.
 */
export function Bound({
  tag,
  node: _node,
  ...attributes
}: {
  tag: string
  node?: unknown
  [attribute: string]: unknown
}) {
  const { program, components } = useContext(LiveContext)
  const { watched, handlers, props } = directives(attributes)
  const watchedKey = JSON.stringify(watched)
  const handlersKey = JSON.stringify(handlers)
  const [values, setValues] = useState<Record<string, unknown>>()

  useEffect(() => {
    if (!program) return
    const current: Record<string, unknown> = {}
    let subscribed = false
    const stops = (JSON.parse(watchedKey) as typeof watched).map(
      ([prop, expression]) =>
        program.watch(expression, (value) => {
          current[prop] = value
          if (subscribed) setValues({ ...current })
        }),
    )
    subscribed = true
    setValues({ ...current })
    return () => {
      for (const stop of stops) stop()
    }
  }, [program, watchedKey])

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

  if (watched.length > 0 && values === undefined) return null
  const { hidden, ...rest } = { ...props, ...values, ...on }
  if (hidden) return null
  // A tag no component takes is a custom element.
  const Component = (components[tag] ?? tag) as ElementType
  return <Component {...rest} />
}
