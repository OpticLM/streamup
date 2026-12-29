/** Global object installed in a program VM for host communication. */
export const PROGRAM_HOST_GLOBAL = '__streamup'
/** Module specifier for the `alien-signals` entry loaded by the prelude. */
export const SIGNALS_MODULE = 'alien-signals/index.mjs'
/** Module specifier for the `alien-signals` system module. */
export const SIGNALS_SYSTEM_MODULE = 'alien-signals/system.mjs'

/**
 * The ESM prelude for a QuickJS (or embedded `quickjs-ng`) program context.
 * Exposes `signal`, `computed`, and `actions` as globals, bridges `Intl` /
 * `toLocale*` through `host.locale`, and installs `host.watch` / `host.unwatch`
 * using `alien-signals`'s `effect`.
 */
export const createProgramPrelude = (actions: readonly string[]): string => `
import { computed, effect, signal } from '${SIGNALS_MODULE}'
const host = globalThis.${PROGRAM_HOST_GLOBAL}
const stops = new Map()
host.watch = (id, read) => stops.set(id, effect(() => {
  let json, ok = true
  try { json = JSON.stringify(read()) } catch { ok = false }
  host.emit(id, ok, json)
}))
host.unwatch = (id) => { stops.get(id)?.(); stops.delete(id) }
globalThis.signal = signal
globalThis.computed = computed
for (const name of ${JSON.stringify(actions)})
  globalThis[name] = (value) => host.act(name, JSON.stringify(value))
for (const type of [Number, Date])
  for (const method of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])
    if (method in type.prototype)
      type.prototype[method] = function (...options) {
        return host.locale(type.name, method, Number(this), JSON.stringify(options))
      }
const formatter = (write) => class {
  constructor(...options) { this.format = (value) => write(value, options) }
}
globalThis.Intl = {
  NumberFormat: formatter((value, options) => Number(value).toLocaleString(...options)),
  DateTimeFormat: formatter((value, options) =>
    (value === undefined ? new Date() : new Date(value)).toLocaleDateString(...options)),
}
`

/** Source evaluated in the program VM to subscribe watcher `id` to `expression`. */
export const watchExpression = (id: number, expression: string): string =>
  `${PROGRAM_HOST_GLOBAL}.watch(${id}, () => (${expression}\n))`

/** Source evaluated in the program VM to unsubscribe watcher `id`. */
export const unwatchExpression = (id: number): string =>
  `${PROGRAM_HOST_GLOBAL}.unwatch(${id})`

/** Source evaluated in the program VM to run event handler `statements` with `$event`. */
export const invokeHandler = (statements: string, eventJson: string): string =>
  `(function ($event) {${statements}\n})(${eventJson})`

/** A number or a date as the host's `Intl` writes it, by the method's own name. */
export const formatInLocale = (
  type: string,
  method: 'toLocaleString' | 'toLocaleDateString' | 'toLocaleTimeString',
  value: number,
  [locale, options]: [string | string[] | undefined, object | undefined],
): string =>
  type === 'Number'
    ? value.toLocaleString(locale, options)
    : new Date(value)[method](locale, options)
