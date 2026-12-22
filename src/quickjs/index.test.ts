import { describe, expect, it, vi } from 'vitest'
import { createProgram } from './index.js'

const watching = (
  program: Awaited<ReturnType<typeof createProgram>>,
  expression: string,
) => {
  const values: unknown[] = []
  program.watch(expression, (value) => values.push(value))
  return values
}

describe('createProgram', () => {
  it('runs cells in one scope, and reports what a handler changes', async () => {
    const program = await createProgram()
    program.run([
      'const n = signal(10)',
      'const rows = computed(() => [n(), n() * 2])',
    ])
    const values = watching(program, 'rows()')
    program.handle('n(n() + $event)', 5)
    program.handle('n(n())', undefined)
    expect(values).toEqual([
      [10, 20],
      [15, 30],
    ])
    program.dispose()
  })

  it('reports an expression once the cell that defines its names has run', async () => {
    const program = await createProgram()
    const values = watching(program, 'label()')
    program.run(['const label = signal("hi")'])
    expect(values).toEqual([undefined, 'hi'])
    program.dispose()
  })

  it('starts over when the cells no longer start with those it ran', async () => {
    const program = await createProgram()
    program.run(['const n = signal(1)'])
    const values = watching(program, 'n()')
    program.handle('n(2)', undefined)
    program.run(['const n = signal(7)'])
    expect(values).toEqual([1, 2, 7])
    program.dispose()
  })

  it('lets an action run only in response to the user', async () => {
    const send = vi.fn()
    const program = await createProgram({ actions: { send } })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    program.run(['send("by itself")', 'const answer = signal("yes")'])
    program.handle('send({ text: answer() })', undefined)
    expect(send.mock.calls).toEqual([[{ text: 'yes' }]])
    program.dispose()
  })

  it("writes numbers and dates in the user's language, as a browser does", async () => {
    const program = await createProgram({ locale: 'de-DE' })
    program.run([
      'const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })',
    ])
    expect(watching(program, '(1234.5).toLocaleString()')).toEqual(['1.234,5'])
    expect(watching(program, 'usd.format(1234.5)')).toEqual(['$1,234.50'])
    expect(
      watching(
        program,
        'new Date(0).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })',
      ),
    ).toEqual(['Jan'])
    program.dispose()
  })

  it('tells of a script and a handler that fail', async () => {
    const onError = vi.fn()
    const program = await createProgram({ onError })
    program.run(['const n = nothing', 'const m = signal(1)'])
    program.handle('m(nothing)', undefined)
    expect(onError.mock.calls).toEqual([
      ["a script failed: ReferenceError: 'nothing' is not defined"],
      ["a handler failed: ReferenceError: 'nothing' is not defined"],
    ])
    program.dispose()
  })

  it('stops code that runs too long, and goes on', async () => {
    const program = await createProgram({ timeout: 50, onError: () => {} })
    program.run(['const n = signal(1)', 'while (true) {}'])
    const values = watching(program, 'n()')
    program.handle('n(2)', undefined)
    expect(values).toEqual([1, 2])
    program.dispose()
  })
})
