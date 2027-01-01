/** Rules for reading feedback times. `SPEC.md` explains each. All times are in milliseconds. */

/** One wait for an answer. `answered` is false when a check crashed, was missing or ran out of time. */
export interface Sample { milliseconds: number; answered: boolean }

export interface Summary {
  /** The samples that count. */
  samples: number
  unanswered: number
  median: number | undefined
  p95: number | undefined
}

export interface Budget {
  median: number
  p95: number
  /** Whether a person agreed to it. */
  agreed: boolean
}

export type BudgetVerdict = 'within' | 'over' | 'not agreed' | 'too few samples' | 'incomplete'

const ENOUGH_FOR_P95 = 20

function checkTime(milliseconds: number) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new RangeError('a time must be a finite number, zero or more')
  }
}

export function summarize(samples: readonly Sample[]): Summary {
  for (const sample of samples) checkTime(sample.milliseconds)
  const times = samples.filter(({ answered }) => answered).map(({ milliseconds }) => milliseconds)
    .toSorted((one, other) => one - other)
  const [low, high] = [times[Math.ceil(times.length / 2) - 1], times[Math.floor(times.length / 2)]]
  return {
    samples: times.length,
    unanswered: samples.length - times.length,
    median: low === undefined || high === undefined ? undefined : low + (high - low) / 2,
    p95: times.length < ENOUGH_FOR_P95 ? undefined : times[Math.ceil(times.length * 0.95) - 1],
  }
}

export function compareWithBudget({ median, p95, samples, unanswered }: Summary, budget: Budget): BudgetVerdict {
  checkTime(budget.median)
  checkTime(budget.p95)
  if (unanswered > 0) return 'incomplete'
  if (!budget.agreed) return 'not agreed'
  if (samples < ENOUGH_FOR_P95 || median === undefined || p95 === undefined) return 'too few samples'
  return median <= budget.median && p95 <= budget.p95 ? 'within' : 'over'
}

export interface StageChange { stage: string; before: number; after: number }

/** Compares two runs stage by stage. A stage is slower when it grew by more than both limits. */
export function compareStageTimes(
  before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>,
  limits: { factor: number; milliseconds: number },
): { slower: StageChange[]; missing: string[] } {
  if (!Number.isFinite(limits.factor) || limits.factor < 1) throw new RangeError('factor must be at least one')
  checkTime(limits.milliseconds)
  for (const value of [...before.values(), ...after.values()]) checkTime(value)
  const slower: StageChange[] = []
  const missing: string[] = []
  for (const [stage, earlier] of before) {
    const later = after.get(stage)
    if (later === undefined) missing.push(stage)
    else if (later - earlier > limits.milliseconds && later > earlier * limits.factor) slower.push({ stage, before: earlier, after: later })
  }
  return { slower, missing }
}
