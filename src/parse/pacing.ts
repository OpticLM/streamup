/**
 * Configuration for adaptive leaky-bucket "typewriter" pacing.
 */
export interface PacingConfig {
  /** Consumer tick interval in ms. Default 33 (~30fps). `<= 0` disables pacing (synchronous passthrough). */
  tickMs?: number
  /** Buffer size (code points) below which the consumer slows to mask stalls. Default 5. */
  low?: number
  /** Buffer size (code points) at/above which the consumer speeds up to drain bursts. Default 25. */
  high?: number
  /** Reveal rate (code points/sec) when buffer < `low`. Default 30 (≈ 1 cp/tick). */
  slowCps?: number
  /** Reveal rate (code points/sec) when `low` <= buffer < `high`. Default 60 (≈ 2 cp/tick). */
  normCps?: number
  /** Base reveal rate (code points/sec) when buffer >= `high`. Default 60 (≈ 2 cp/tick). */
  fastCps?: number
  /** Scale `fastCps` up with `buffer / high`, so the reveal keeps up with a network of any speed. Default true. */
  scaleFast?: boolean
}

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

/**
 * `fastCps` equals `normCps`, so the rate has no step for the buffer to swing
 * around: above `high` it follows the buffer, and the text stays the same
 * `high / fastCps` seconds, about 0.4, behind a network of any speed.
 */
export const DEFAULT_PACING = {
  tickMs: 33,
  low: 5,
  high: 25,
  slowCps: 30,
  normCps: 60,
  fastCps: 60,
  scaleFast: true,
} as const

export function resolvePacing(
  pacing: PacingConfig | boolean | undefined,
): PacingOptions {
  if (pacing === false) return { ...DEFAULT_PACING, tickMs: 0, always: false }
  if (pacing === true || pacing === undefined)
    return { ...DEFAULT_PACING, always: pacing === true }
  return {
    tickMs: pacing.tickMs ?? DEFAULT_PACING.tickMs,
    low: pacing.low ?? DEFAULT_PACING.low,
    high: pacing.high ?? DEFAULT_PACING.high,
    slowCps: pacing.slowCps ?? DEFAULT_PACING.slowCps,
    normCps: pacing.normCps ?? DEFAULT_PACING.normCps,
    fastCps: pacing.fastCps ?? DEFAULT_PACING.fastCps,
    scaleFast: pacing.scaleFast ?? DEFAULT_PACING.scaleFast,
    always: true,
  }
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

export interface PacingInput {
  received: string
  streaming: boolean
  options: PacingOptions
  /** Optional jump function so reveal never stops inside hidden syntax (e.g. a tag or formula). */
  past?: (received: string, end: number) => number
}

export interface PacingState {
  displayed: string
  paced: boolean
  running: boolean
}

export interface PacingStep {
  displayed: string
  /** Whether `displayed` changed on this tick. */
  changed: boolean
  /** Whether all received text is now displayed. */
  done: boolean
}

/**
 * Timer-free adaptive pacing state machine. Call `update()` when input or
 * options change, and call `tick(elapsedSeconds)` from your host scheduler
 * (`setInterval`, `requestAnimationFrame`, Kotlin coroutine, etc.).
 */
export interface Pacer {
  update(input: PacingInput): PacingState
  tick(elapsedSeconds: number): PacingStep
  snap(): string
}

export function createPacer(initial = ''): Pacer {
  let received = initial
  let receivedCp = codePointLength(initial)
  let displayed = initial
  let displayedLen = initial.length
  let displayedCp = receivedCp
  let streaming = false
  let unfinished = false
  let options: PacingOptions = resolvePacing(undefined)
  let past: (text: string, end: number) => number = (_, end) => end
  let credit = 0
  let settling = 0

  const snap = (): string => {
    displayed = received
    displayedLen = received.length
    displayedCp = receivedCp
    credit = 0
    settling = 0
    return displayed
  }

  return {
    update(input: PacingInput): PacingState {
      if (received !== input.received) {
        received = input.received
        receivedCp = codePointLength(received)
      }
      streaming = input.streaming
      options = input.options
      past = input.past ?? ((_, end) => end)
      if (streaming) unfinished = true
      else if (displayed === received) unfinished = false
      const paced = options.tickMs > 0 && (options.always || unfinished)
      const running = paced && (streaming || displayed !== received)
      return {
        displayed: paced ? displayed : received,
        paced,
        running,
      }
    },

    snap,

    tick(elapsedSeconds: number): PacingStep {
      // Received shrank below what we've revealed (parent reset): clamp.
      if (displayedCp > receivedCp) {
        snap()
        return { displayed, changed: true, done: true }
      }

      const buffer = receivedCp - displayedCp
      if (buffer <= 0) {
        credit = 0
        return { displayed, changed: false, done: true }
      }

      if (streaming) settling = 0
      else settling ||= buffer / SETTLE_SECONDS
      credit += Math.max(rateFor(buffer, options), settling) * elapsedSeconds
      const emit = Math.min(Math.floor(credit), buffer)
      if (emit <= 0) return { displayed, changed: false, done: false }
      credit -= emit

      const from = displayedLen
      const nextLen = past(received, advanceCp(received, from, emit))
      displayedLen = nextLen
      displayedCp += codePointLength(received.slice(from, nextLen))
      displayed = received.slice(0, nextLen)
      if (!streaming && displayed === received) unfinished = false
      return {
        displayed,
        changed: true,
        done: displayed === received,
      }
    },
  }
}
