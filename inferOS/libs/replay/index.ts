/**
 * Runs the same sequence the same way every time. Time, IDs and chance all come from here, so a replay
 * depends on nothing but its input. See docs/replay.md.
 */

export interface VirtualClock {
  /** Milliseconds since the run began. */
  now(): number
  /** Throws when `time` is in the past. */
  advanceTo(time: number): void
}

/** A clock that moves only when it is told to. */
export function createVirtualClock(): VirtualClock {
  let current = 0
  return {
    now: () => current,
    advanceTo(time) {
      if (!(time >= current)) throw new Error(`the clock is at ${current} and cannot go to ${time}`)
      current = time
    },
  }
}

/** Valid version 4 UUIDs that count up: 1, 2, 3… */
export function createIds(): () => string {
  let count = 0
  return () => `00000000-0000-4000-8000-${String((count += 1)).padStart(12, '0')}`
}

/** Whole numbers from 0 up to and including `max`. The same seed gives the same numbers (mulberry32). */
export function createRandom(seed: number): (max: number) => number {
  let state = seed
  return (max) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * (max + 1))
  }
}

export interface Agenda {
  /** Plans `work`. At equal times, what was planned first runs first. */
  at(time: number, work: () => void | Promise<void>): void
  /** Runs everything, one at a time, moving the clock along. Work may plan more work. */
  run(): Promise<void>
}

/** `maxSteps` stops a sequence that keeps planning more work. */
export function createAgenda(clock: VirtualClock, maxSteps = 10_000): Agenda {
  const planned: { time: number; work: () => void | Promise<void> }[] = []
  return {
    at(time, work) {
      if (!(time >= clock.now())) throw new Error(`it is ${clock.now()}, too late to plan something for ${time}`)
      const later = planned.findIndex((entry) => entry.time > time)
      planned.splice(later === -1 ? planned.length : later, 0, { time, work })
    },
    async run() {
      for (let steps = 1; ; steps += 1) {
        const next = planned.shift()
        if (next === undefined) return
        if (steps > maxSteps) throw new Error(`still not finished after ${maxSteps} steps`)
        clock.advanceTo(next.time)
        await next.work()
      }
    },
  }
}

export interface Divergence<Entry> {
  /** Counts from 0. */
  index: number
  /** Undefined when that side had already ended. */
  expected: Entry | undefined
  actual: Entry | undefined
}

/** The first place where two runs differ, if there is one. Entries are compared as JSON. */
export function findDivergence<Entry>(
  expected: readonly Entry[], actual: readonly Entry[],
): Divergence<Entry> | undefined {
  for (let index = 0; index < Math.max(expected.length, actual.length); index += 1) {
    if (JSON.stringify(expected[index]) !== JSON.stringify(actual[index])) {
      return { index, expected: expected[index], actual: actual[index] }
    }
  }
  return undefined
}

/**
 * Leaves out as much as it can while `stillFails` holds. In the result, every single entry is needed.
 * Throws when the whole list does not fail, because then there is nothing to shrink.
 */
export async function shrink<Entry>(
  entries: readonly Entry[], stillFails: (entries: readonly Entry[]) => Promise<boolean>,
): Promise<readonly Entry[]> {
  if (!(await stillFails(entries))) throw new Error('the sequence does not fail, so it cannot be shrunk')
  let kept = entries
  let size = Math.ceil(kept.length / 2)
  while (size > 0) {
    let removed = false
    for (let start = 0; start < kept.length;) {
      const fewer = kept.toSpliced(start, size)
      if (await stillFails(fewer)) {
        kept = fewer
        removed = true
      } else start += size
    }
    // Something that was needed before may not be needed now, so single entries are tried again.
    if (size > 1) size = Math.floor(size / 2)
    else if (!removed) size = 0
  }
  return kept
}
