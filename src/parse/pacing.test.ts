import { describe, expect, it } from 'vitest'
import { createPacer, resolvePacing } from './pacing.js'

describe('createPacer', () => {
  const options = resolvePacing({
    tickMs: 100,
    low: 5,
    high: 50,
    slowCps: 5,
    normCps: 20,
    fastCps: 40,
    scaleFast: false,
  })

  it('reveals at slow/norm/fast rates using elapsed seconds', () => {
    const pacer = createPacer('A')
    expect(
      pacer.update({ received: `A${'B'.repeat(20)}`, streaming: true, options })
        .running,
    ).toBe(true)
    expect(pacer.tick(0.1)).toEqual({
      displayed: 'ABB',
      changed: true,
      done: false,
    })
    expect(pacer.tick(0.1)).toEqual({
      displayed: 'ABBBB',
      changed: true,
      done: false,
    })
  })

  it('accumulates fractional credits in slow mode', () => {
    const pacer = createPacer('A')
    pacer.update({ received: 'ABCD', streaming: true, options })
    expect(pacer.tick(0.1)).toEqual({
      displayed: 'A',
      changed: false,
      done: false,
    })
    expect(pacer.tick(0.1)).toEqual({
      displayed: 'AB',
      changed: true,
      done: false,
    })
  })

  it('never splits surrogate pairs and honors past()', () => {
    const pacer = createPacer('')
    pacer.update({
      received: 'a😀<tag>hi',
      streaming: true,
      options: resolvePacing({
        tickMs: 100,
        low: 5,
        high: 50,
        slowCps: 10,
        normCps: 10,
      }),
      past: (text, end) => (end === 3 ? text.indexOf('>') + 1 : end),
    })
    expect(pacer.tick(0.1).displayed).toBe('a')
    expect(pacer.tick(0.1).displayed).toBe('a😀<tag>')
    expect(pacer.tick(0.1).displayed).toBe('a😀<tag>h')
  })

  it('clamps when received shrinks below displayed and settles after stream end', () => {
    const pacer = createPacer('ABCDEFGH')
    pacer.update({ received: 'AB', streaming: true, options })
    expect(pacer.tick(0.1)).toEqual({
      displayed: 'AB',
      changed: true,
      done: true,
    })

    const settler = createPacer('')
    settler.update({
      received: 'X'.repeat(40),
      streaming: false,
      options: resolvePacing(true),
    })
    expect(settler.tick(0.2).changed).toBe(true)
    expect(settler.tick(0.3).done).toBe(true)
  })
})
