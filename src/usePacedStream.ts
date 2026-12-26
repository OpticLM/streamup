import { useEffect, useRef, useState } from 'react'

/**
 * Adaptive leaky-bucket "typewriter" pacing for a streaming string.
 *
 * `received` is the full text arrived from the network so far; the hook returns a
 * growing prefix of it (`displayed`) revealed at a paced rate. The unrevealed suffix
 * (`received` minus `displayed`) is the buffer; a scheduled consumer drains it each
 * `tickMs`, so the reveal rate is decoupled from the network rate.
 *
 * The drain rate adapts to the buffer depth (measured in code points):
 *  - buffer < `low`: the network has stalled — drain at `slowCps` to stretch the
 *    remaining tokens and mask the pause.
 *  - `low` <= buffer < `high`: drain at `normCps` — a steady typewriter cadence.
 *  - buffer >= `high`: a burst arrived — drain at `fastCps` (scaled up with
 *    `buffer / high` when `scaleFast` is on) to catch up.
 *
 * Fractional cp/tick rates (e.g. `slowCps` 15 at 30fps = 0.5 cp/tick = 1 char every
 * 2 ticks) are realized with a credit accumulator. Emission advances by code point
 * so a surrogate pair (emoji) is never split.
 *
 * A reveal does not stop inside what does not show, such as a tag: `past` says
 * where one that has come to `end` goes on to.
 *
 * A stream is paced until all of it is on screen: when `streaming` ends, what is
 * left is revealed within `SETTLE_SECONDS`, not in one jump. Text that never
 * streamed is not paced, unless `always`.
 *
 * When there is nothing to pace, or `tickMs <= 0`, the hook returns `received`
 * synchronously with no timer. On a transition to or from pacing, `displayed`
 * snaps to `received` so content never visibly rewinds or replays backlog.
 *
 * Uses `setInterval` (not `requestAnimationFrame`) so it works under jsdom and is
 * controllable with vitest fake timers. The interval is keyed on the primitive
 * options only — not `received`, not object identity — so it never restarts on a
 * parent re-render with equal config (robust to a non-memoized `pacing` prop). A
 * tick reveals what its real length calls for: a hidden window's timers are slow.
 */
export interface PacingOptions {
  /** Pace every change, not only a stream's. */
  always: boolean
  tickMs: number
  low: number
  high: number
  slowCps: number
  normCps: number
  fastCps: number
  scaleFast: boolean
}

/** How long the text that is left takes to show once its stream has ended. */
const SETTLE_SECONDS = 0.4

function codePointLength(s: string): number {
  let n = 0
  let i = 0
  while (i < s.length) {
    const cp = s.codePointAt(i) as number
    i += cp > 0xffff ? 2 : 1
    n++
  }
  return n
}

/** Advance a UTF-16 offset by `count` code points, never splitting a surrogate pair. */
function advanceCp(s: string, start: number, count: number): number {
  let i = start
  let left = count
  while (left > 0 && i < s.length) {
    const cp = s.codePointAt(i) as number
    i += cp > 0xffff ? 2 : 1
    left--
  }
  return i
}

function rateFor(
  buffer: number,
  o: Omit<PacingOptions, 'always' | 'tickMs'>,
): number {
  if (buffer <= 0) return 0
  if (buffer < o.low) return o.slowCps
  if (buffer >= o.high) {
    if (!o.scaleFast) return o.fastCps
    return o.fastCps * (buffer / o.high)
  }
  return o.normCps
}

export function usePacedStream(
  received: string,
  streaming: boolean,
  o: PacingOptions,
  past: (received: string, end: number) => number,
): string {
  const [displayed, setDisplayed] = useState(received)

  // Destructure once per render so the effect closes over value-compared
  // primitives instead of the `o` object — the interval is keyed on these
  // (not object identity), so a parent re-rendering with an equal inline
  // `pacing` prop never restarts the timer.
  const { always, tickMs, low, high, slowCps, normCps, fastCps, scaleFast } = o

  const unfinished = useRef(streaming)
  if (streaming) unfinished.current = true
  else if (displayed === received) unfinished.current = false
  const paced = tickMs > 0 && (always || unfinished.current)
  const running = paced && (streaming || displayed !== received)

  const streamingRef = useRef(streaming)
  streamingRef.current = streaming
  const pastRef = useRef(past)
  pastRef.current = past
  const receivedRef = useRef(received)
  receivedRef.current = received
  // `receivedCpRef` is valid only for `receivedForCpRef.current`; recompute lazily
  // when `received` actually changes (value-compared), not on every re-render.
  const receivedForCpRef = useRef(received)
  const receivedCpRef = useRef(codePointLength(received))
  if (receivedForCpRef.current !== received) {
    receivedForCpRef.current = received
    receivedCpRef.current = codePointLength(received)
  }

  const displayedLenRef = useRef(received.length)
  const displayedCpRef = useRef(codePointLength(received))
  const creditRef = useRef(0)
  const wasPacedRef = useRef(paced)

  useEffect(() => {
    const rec = receivedRef.current
    const recCp = receivedCpRef.current

    // On a transition to or from pacing (or mount), snap `displayed` to `received`
    // so visible content never rewinds and a re-enable doesn't replay backlog.
    if (paced !== wasPacedRef.current) {
      if (displayedLenRef.current !== rec.length) {
        displayedLenRef.current = rec.length
        displayedCpRef.current = recCp
        setDisplayed(rec)
      }
      creditRef.current = 0
      wasPacedRef.current = paced
    }

    if (!running) return

    const rates = {
      low,
      high,
      slowCps,
      normCps,
      fastCps,
      scaleFast,
    }

    let at = performance.now()
    let settling = 0
    const tick = () => {
      const now = performance.now()
      const elapsed = (now - at) / 1000
      at = now
      const rec = receivedRef.current
      const recCp = receivedCpRef.current
      const dispCp = displayedCpRef.current

      // Received shrank below what we've revealed (parent reset): clamp.
      if (dispCp > recCp) {
        displayedLenRef.current = rec.length
        displayedCpRef.current = recCp
        creditRef.current = 0
        setDisplayed(rec)
        return
      }

      const buffer = recCp - dispCp
      if (buffer <= 0) {
        creditRef.current = 0
        return
      }

      if (streamingRef.current) settling = 0
      else settling ||= buffer / SETTLE_SECONDS
      creditRef.current += Math.max(rateFor(buffer, rates), settling) * elapsed
      const emit = Math.min(Math.floor(creditRef.current), buffer)
      if (emit <= 0) return // no advancement -> no setState -> no re-render/parse
      creditRef.current -= emit

      const from = displayedLenRef.current
      const nextLen = pastRef.current(rec, advanceCp(rec, from, emit))
      displayedLenRef.current = nextLen
      displayedCpRef.current += codePointLength(rec.slice(from, nextLen))
      setDisplayed(rec.slice(0, nextLen))
    }

    const timer = setInterval(tick, tickMs)
    return () => clearInterval(timer)
  }, [paced, running, tickMs, low, high, slowCps, normCps, fastCps, scaleFast])

  return paced ? displayed : received
}
