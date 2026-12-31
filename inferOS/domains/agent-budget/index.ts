/**
 * Law 12, inferOS-workflow-12-retry-limits: when an automated repair task may try again. Pure rules:
 * the caller runs the client and the check, and keeps the task record. See docs/retry-limits.md.
 */

/** What a client reported. A missing number means unknown, never zero. */
export type Usage = { costUsd?: number | undefined; tokens?: number | undefined }

export type Limits = {
  attempts: number
  /** Time the task has been running, checks included. Time between runs does not count. */
  activeMs: number
  /** How many attempts in a row may end in the same failure. */
  sameFailure: number
  costUsd?: number | undefined
  tokens?: number | undefined
}

export type Attempt = {
  /** Identifies the failure left after this attempt. Missing if no check finished. */
  failure?: string | undefined
  usage?: Usage | undefined
}

export type Task = {
  limits: Limits
  activeMs: number
  attempts: readonly Attempt[]
  cancelled: boolean
  /** Attempts made before the last extension. Repeated failures are counted from there. */
  extendedAfter: number
}

export type LimitReached = 'cancelled' | 'attempts' | 'time' | 'cost' | 'tokens' | 'same-failure'

export type NextStep = { attempt: true; remainingMs: number } | { attempt: false; reason: LimitReached }

/** What is known to be spent, and how many attempts did not report it. */
export type Spend = { known: number; unknownAttempts: number }

export const DEFAULT_LIMITS: Limits = { attempts: 3, activeMs: 30 * 60_000, sameFailure: 2 }

/** Whether the task may start another attempt, and how long it has left. */
export function nextStep(task: Task): NextStep {
  const { limits, attempts } = task
  const remainingMs = limits.activeMs - task.activeMs
  if (task.cancelled) return { attempt: false, reason: 'cancelled' }
  if (attempts.length >= limits.attempts) return { attempt: false, reason: 'attempts' }
  if (remainingMs <= 0) return { attempt: false, reason: 'time' }
  if (limits.costUsd !== undefined && spend(attempts, 'costUsd').known >= limits.costUsd) {
    return { attempt: false, reason: 'cost' }
  }
  if (limits.tokens !== undefined && spend(attempts, 'tokens').known >= limits.tokens) {
    return { attempt: false, reason: 'tokens' }
  }
  if (repeatedFailures(attempts.slice(task.extendedAfter)) >= limits.sameFailure) {
    return { attempt: false, reason: 'same-failure' }
  }
  return { attempt: true, remainingMs }
}

export function spend(attempts: readonly Attempt[], measure: keyof Usage): Spend {
  let known = 0
  let unknownAttempts = 0
  for (const { usage } of attempts) {
    const value = usage?.[measure]
    if (value === undefined) unknownAttempts++
    else known += value
  }
  return { known, unknownAttempts }
}

/**
 * Check output without the parts that change on every run: colours, timestamps and durations. Other
 * numbers stay, because "expected 3, got 4" and "expected 3, got 5" are different failures.
 */
export function stableFailureText(output: string): string {
  return output
    // Built from a code, because lint rejects a literal escape character in a pattern.
    .replaceAll(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g'), '')
    .replaceAll(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?/g, '<time>')
    .replaceAll(/\b\d\d:\d\d:\d\d\b/g, '<time>')
    .replaceAll(/\b\d+(?:\.\d+)? ?(?:ms|s|seconds)\b/g, '<duration>')
    .split('\n').map((line) => line.trimEnd()).join('\n')
    .trim()
}

function repeatedFailures(attempts: readonly Attempt[]): number {
  const last = attempts.at(-1)?.failure
  if (last === undefined) return 0
  let count = 0
  for (const { failure } of attempts.toReversed()) {
    if (failure !== last) break
    count++
  }
  return count
}
