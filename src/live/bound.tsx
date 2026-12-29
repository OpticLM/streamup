import type { ElementType, ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { loads } from '../parse/safe-urls.js'
import type { StreamupComponents } from '../types.js'
import {
  directives,
  eventData,
  parseEach,
  rootScope,
  type Scope,
} from './binding.js'
import type { Program } from './program.js'
import { VALUE_TAG } from './source.js'

/** What an element with directives binds to: the document's program, once it runs. */
export const LiveContext = createContext<{
  program?: Program
  components: StreamupComponents
}>({ components: {} })

const ScopeContext = createContext<Scope>(rootScope)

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

/** How `{{ expression }}` shows its value, unless `components['live-value']` does. */
const Value = ({ value }: { value?: unknown }): ReactNode =>
  typeof value === 'object' && value !== null
    ? JSON.stringify(value)
    : value === undefined || value === null
      ? null
      : String(value)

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
            (event?: unknown) => program?.handle(statements, eventData(event)),
          ],
        ),
      ),
    [program, handlersKey],
  )

  if (values === undefined) return null
  const { 'v-if': shown = !('v-if' in attributes), ...bound } = values
  if (!shown) return null
  // A tag no component takes is HTML's or SVG's own, which takes the program's
  // values as they are.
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
  const binding = parseEach(each, outer)
  const { count } = useValues([['count', binding.countExpression]]) ?? {}
  const length = typeof count === 'number' ? count : 0
  return Array.from({ length }, (_, index) => (
    <ScopeContext.Provider key={index} value={binding.scopeAt(index)}>
      {children}
    </ScopeContext.Provider>
  ))
}
