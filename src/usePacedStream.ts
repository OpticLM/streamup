import { useEffect, useRef, useState } from 'react'
import { createPacer, type PacingOptions } from './parse/pacing.js'

export type { PacingOptions }

/**
 * React hook wrapping the timer-free `createPacer` state machine with
 * `setInterval`. Uses primitive option dependencies so an inline `pacing`
 * object with equal values never restarts the interval.
 */
export function usePacedStream(
  received: string,
  streaming: boolean,
  o: PacingOptions,
  past: (received: string, end: number) => number,
): string {
  const [pacer] = useState(() => createPacer(received))
  const [displayed, setDisplayed] = useState(received)

  // Destructure once per render so the effect closes over value-compared
  // primitives instead of the `o` object identity.
  const { always, tickMs, low, high, slowCps, normCps, fastCps, scaleFast } = o
  const { paced, running } = pacer.update({
    received,
    streaming,
    options: {
      always,
      tickMs,
      low,
      high,
      slowCps,
      normCps,
      fastCps,
      scaleFast,
    },
    past,
  })
  const wasPacedRef = useRef(paced)

  // biome-ignore lint/correctness/useExhaustiveDependencies: primitives trigger interval restart only on real option changes
  useEffect(() => {
    // On a transition to or from pacing, snap `displayed` to `received` so
    // content never visibly rewinds or replays backlog.
    if (paced !== wasPacedRef.current) {
      const snapped = pacer.snap()
      setDisplayed((current) => (current === snapped ? current : snapped))
      wasPacedRef.current = paced
    }

    if (!running) return

    let at = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      const elapsed = (now - at) / 1000
      at = now
      const step = pacer.tick(elapsed)
      if (step.changed) setDisplayed(step.displayed)
    }, tickMs)
    return () => clearInterval(timer)
  }, [
    pacer,
    paced,
    running,
    tickMs,
    low,
    high,
    slowCps,
    normCps,
    fastCps,
    scaleFast,
  ])

  return paced ? displayed : received
}
