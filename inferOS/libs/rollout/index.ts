/**
 * Who gets a new path, and whether what was seen is good enough to ask a person about more. Nothing here
 * releases anything: the best answer is a recommendation to review. See docs/rollout-rehearsal.md.
 */
import { z } from 'zod'

/** The path that everybody has, and the one behind the flag. */
export type Path = 'current' | 'candidate'

/** At most half, so that there is always something to compare with. Everybody is a release, not a canary. */
const percent = z.int().min(1).max(50)

const flagState = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('off') }),
  z.strictObject({ state: z.literal('canary'), percent }),
])

export type FlagState = z.infer<typeof flagState>

/** The flag called `name`. Off when it is missing, unknown or not exactly in the right form. */
export function readFlag(flags: unknown, name: string): FlagState {
  const entry = z.record(z.string(), z.unknown()).safeParse(flags).data
  const own = entry && Object.hasOwn(entry, name) ? entry[name] : undefined
  return flagState.safeParse(own).data ?? { state: 'off' }
}

/** The same subject always gets the same answer, and raising the percentage only adds subjects. */
export function pathFor(flag: FlagState, name: string, subject: string): Path {
  return flag.state === 'canary' && bucketOf(`${name}:${subject}`) < flag.percent ? 'candidate' : 'current'
}

/** A number from 0 to 99 (FNV-1a, with its bits mixed so that similar names spread out). */
function bucketOf(text: string): number {
  let hash = 0x811c9dc5
  for (const character of text) hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b)
  return ((hash ^ (hash >>> 16)) >>> 0) % 100
}

/** Written before the run. */
export const rolloutPlan = z.strictObject({
  schema: z.literal('rollout-plan/v1'),
  flag: z.string().regex(/^[a-z]+(?:[.-][a-z]+)*$/),
  percent,
  /** How long to watch. */
  windowMs: z.int().min(1),
  /** On each path. With less than this, the numbers say nothing. */
  minimumRequests: z.int().min(1),
  guards: z.strictObject({
    /** How much higher the candidate's share of failed requests may be, from 0 to 1. */
    errorRateIncrease: z.number().min(0).max(1),
    /** How many times the current path's 95th percentile the candidate's may be. */
    p95LatencyRatio: z.number().min(1),
  }),
})

export type RolloutPlan = z.infer<typeof rolloutPlan>

export interface PathMetrics {
  /** Counted by whoever sent them, not from the telemetry, which may be what is missing. */
  requests: number
  /** Requests whose whole trace arrived. */
  traced: number
  /** Ended as failed or unknown. A refusal is an answer, not an error. */
  errors: number
  /** Requests that broke a runtime invariant. */
  breaches: number
  latenciesMs: readonly number[]
}

export type HaltReason =
  | 'invariant_breach' | 'missing_telemetry' | 'error_regression' | 'latency_regression' | 'insufficient_evidence'

/** What stands against asking for more. `insufficient_evidence` may still go away while the window is open. */
export function findHaltReasons(
  { windowMs, minimumRequests, guards }: RolloutPlan, elapsedMs: number, seen: Readonly<Record<Path, PathMetrics>>,
): HaltReason[] {
  const { current, candidate } = seen
  const both = [current, candidate]
  const reasons: HaltReason[] = []
  if (both.some(({ breaches }) => breaches > 0)) reasons.push('invariant_breach')
  const isComplete = both.every(({ requests, traced, latenciesMs }) => traced === requests && latenciesMs.length === requests)
  if (!isComplete) reasons.push('missing_telemetry')
  const isEnough = both.every(({ requests }) => requests >= minimumRequests)
  if (!isEnough || !(elapsedMs >= windowMs)) reasons.push('insufficient_evidence')
  if (!isEnough) return reasons
  // Written so that a number that is not one counts against the candidate.
  if (!(errorRate(candidate) <= errorRate(current) + guards.errorRateIncrease)) reasons.push('error_regression')
  if (!(p95(candidate.latenciesMs) <= p95(current.latenciesMs) * guards.p95LatencyRatio)) reasons.push('latency_regression')
  return reasons
}

const errorRate = ({ errors, requests }: PathMetrics): number => errors / requests

/** The nearest-rank 95th percentile. Not a number when there is nothing to rank. */
export const p95 = (latenciesMs: readonly number[]): number =>
  latenciesMs.toSorted((a, b) => a - b)[Math.ceil(latenciesMs.length * 0.95) - 1] ?? Number.NaN
