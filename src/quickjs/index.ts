import system from 'alien-signals/esm/system?raw'
import signals from 'alien-signals/esm?raw'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'
import type { Program } from '../live/program.js'

export type { Program }

export interface QuickJSProgramOptions {
  /**
   * Functions the program may call, as globals of those names, and only
   * while it handles an event the user caused: a program cannot act on its
   * own. Each takes one value, which arrives as data.
   */
  actions?: Readonly<Record<string, (value: unknown) => void>>
  /** The language numbers and dates are written in, unless the code names one. Default: the page's. */
  locale?: string
  /** Told of each cell and handler that fails, by its message. Default: a `console.warn`. */
  onError?: (message: string) => void
  /** How long one run of the program's code may take, in ms. Default 200. */
  timeout?: number
  /** The program's memory limit, in bytes. Default 32 MiB. */
  memory?: number
}

/** alien-signals, as the program imports it. */
const modules: Readonly<Record<string, string>> = {
  'alien-signals/index.mjs': signals,
  'alien-signals/system.mjs': system,
}

/**
 * What a program has beyond the language: `signal` and `computed`, and the
 * actions, all as globals; and numbers and dates in the user's language,
 * which QuickJS leaves out and the host's `Intl` writes. `__streamup` is the
 * host's way in: it watches an expression with an effect, which reports its
 * value as JSON, and so only data leaves the program.
 */
const prelude = (actions: readonly string[]) => `
import { computed, effect, signal } from 'alien-signals/index.mjs'
const host = globalThis.__streamup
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

/** A number or a date as the host's `Intl` writes it, by the method's own name. */
const inLocale = (
  type: string,
  method: 'toLocaleString' | 'toLocaleDateString' | 'toLocaleTimeString',
  value: number,
  [locale, options]: [string | string[] | undefined, object | undefined],
): string =>
  type === 'Number'
    ? value.toLocaleString(locale, options)
    : new Date(value)[method](locale, options)

let quickjs: Promise<QuickJSWASMModule> | undefined

interface Watcher {
  expression: string
  onValue: (value: unknown) => void
  /** The JSON of the value last reported, `undefined` for none. */
  json?: string
  reported: boolean
  /** Its expression threw when it last ran. */
  failed: boolean
}

/**
 * A program that runs in QuickJS, a JavaScript engine of its own in
 * WebAssembly: it reaches nothing of the page, and nothing outside, but what
 * `actions` gives it. State is alien-signals' `signal` and `computed`, and
 * each expression the document binds is an effect, so a change updates
 * exactly the props that read it.
 */
export async function createProgram({
  actions = {},
  locale,
  onError = (message) => console.warn(`streamup: ${message}`),
  timeout = 200,
  memory = 32 * 1024 * 1024,
}: QuickJSProgramOptions = {}): Promise<Program> {
  quickjs ??= newQuickJSWASMModuleFromVariant(
    import('@jitl/quickjs-singlefile-browser-release-sync'),
  )
  const runtime = (await quickjs).newRuntime()
  runtime.setMemoryLimit(memory)
  runtime.setModuleLoader((name) => modules[name] ?? { error: new Error(name) })

  const watchers = new Map<number, Watcher>()
  let ran: readonly string[] = []
  let ids = 0
  /** A handler of the user's runs: the program may act. */
  let acting = false
  /** What outlives the program, such as an element's unwatching, does nothing. */
  let disposed = false

  const report = (vm: QuickJSContext, error: QuickJSHandle, what: string) => {
    const { name, message } = Object(vm.dump(error)) as Partial<Error>
    onError(`${what} failed: ${name ?? 'Error'}: ${message ?? 'unknown'}`)
    error.dispose()
  }

  const limit = () =>
    runtime.setInterruptHandler(
      shouldInterruptAfterDeadline(Date.now() + timeout),
    )

  const reportValue = (watcher: Watcher, json: string | undefined) => {
    if (watcher.reported && json === watcher.json) return
    watcher.json = json
    watcher.reported = true
    watcher.onValue(json === undefined ? undefined : JSON.parse(json))
  }

  /** Run `code` in the program, within the time it is given. */
  const evaluate = (code: string, what: string): boolean => {
    if (disposed) return false
    limit()
    const result = vm.evalCode(code, what)
    if (result.error) {
      report(vm, result.error, what)
      return false
    }
    result.value.dispose()
    const jobs = runtime.executePendingJobs()
    if (jobs.error) report(jobs.error.context, jobs.error, what)
    return true
  }

  const subscribe = (id: number, watcher: Watcher) => {
    const read = `__streamup.watch(${id}, () => (${watcher.expression}\n))`
    if (!evaluate(read, 'an expression')) {
      watcher.failed = true
      reportValue(watcher, undefined)
    }
  }

  const start = (): QuickJSContext => {
    const vm = runtime.newContext()
    const host = vm.newObject()
    const functions = {
      emit: vm.newFunction('emit', (id, ok, json) => {
        const watcher = watchers.get(vm.getNumber(id))
        if (!watcher) return
        watcher.failed = !vm.dump(ok)
        reportValue(watcher, watcher.failed ? undefined : vm.dump(json))
      }),
      locale: vm.newFunction('locale', (type, method, value, options) => {
        const [language, style] = JSON.parse(vm.getString(options))
        return vm.newString(
          inLocale(
            vm.getString(type),
            vm.getString(method) as 'toLocaleString',
            vm.getNumber(value),
            [language ?? locale, style ?? undefined],
          ),
        )
      }),
      act: vm.newFunction('act', (name, json) => {
        if (!acting)
          throw new Error('An action runs only in response to the user.')
        const value = vm.dump(json)
        actions[vm.getString(name)]?.(
          value === undefined ? undefined : JSON.parse(value),
        )
      }),
    }
    for (const [name, fn] of Object.entries(functions)) {
      vm.setProp(host, name, fn)
      fn.dispose()
    }
    vm.setProp(vm.global, '__streamup', host)
    host.dispose()
    limit()
    const loaded = vm.evalCode(prelude(Object.keys(actions)), 'prelude.mjs', {
      type: 'module',
    })
    vm.unwrapResult(loaded).dispose()
    runtime.executePendingJobs()
    return vm
  }

  let vm = start()

  return {
    run(cells) {
      if (disposed) return
      const goesOn = ran.every((cell, i) => cells[i] === cell)
      if (goesOn && cells.length === ran.length) return
      if (!goesOn) {
        vm.dispose()
        vm = start()
        ran = []
        for (const watcher of watchers.values()) watcher.failed = true
      }
      for (const cell of cells.slice(ran.length)) evaluate(cell, 'a script')
      ran = cells
      for (const [id, watcher] of watchers) {
        if (!watcher.failed) continue
        if (goesOn) evaluate(`__streamup.unwatch(${id})`, 'unwatch')
        watcher.failed = false
        subscribe(id, watcher)
      }
    },
    watch(expression, onValue) {
      const id = ++ids
      const watcher: Watcher = {
        expression,
        onValue,
        reported: false,
        failed: false,
      }
      watchers.set(id, watcher)
      subscribe(id, watcher)
      return () => {
        watchers.delete(id)
        evaluate(`__streamup.unwatch(${id})`, 'unwatch')
      }
    },
    handle(statements, event) {
      acting = true
      try {
        const json = JSON.stringify(event) ?? 'undefined'
        evaluate(`(function ($event) {${statements}\n})(${json})`, 'a handler')
      } finally {
        acting = false
      }
    },
    dispose() {
      disposed = true
      watchers.clear()
      vm.dispose()
      runtime.dispose()
    },
  }
}
