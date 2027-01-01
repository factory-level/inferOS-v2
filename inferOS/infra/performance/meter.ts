import { resourceUsage } from 'node:process'

/** What a measurement reads. Passed in, so that a test can slow the product down without waiting. */
export interface Meter {
  /** Milliseconds from any fixed point. */
  now(): number
  /** Milliseconds of processor time this process has used. */
  cpuMs(): number
  /** The most memory this process has held so far, in MiB. */
  peakMemoryMiB(): number
  /** Time the work is made to take. Does nothing on a real machine. */
  spend(ms: number): void
}

export const systemMeter = (): Meter => ({
  now: () => performance.now(),
  cpuMs() {
    const { userCPUTime, systemCPUTime } = resourceUsage()
    return (userCPUTime + systemCPUTime) / 1000
  },
  // In KiB on every platform.
  peakMemoryMiB: () => resourceUsage().maxRSS / 1024,
  spend() {},
})

/** A clock that moves only when told to. Its times are made up and say nothing about a machine. */
export function simulatedMeter(): Meter {
  let time = 0
  return {
    now: () => time,
    cpuMs: () => time,
    peakMemoryMiB: () => 64,
    spend(ms) {
      time += ms
    },
  }
}
