import { profileMachine, readLoadPerCpu } from '../../infra/performance/machine.ts'
import { summarize } from '../../libs/feedback-timing/feedback-timing.ts'
import { createFixture, KEY } from './fixture.ts'
import { runTrial, type TrialResult } from './run-trial.ts'

/** Above this share of busy processors, slow starts say more about the neighbours than about the trials. */
const QUIET_LOAD_PER_CPU = 0.5

const median = (values: (number | null)[]): number | null =>
  summarize(values.map((value) => ({ milliseconds: value ?? 0, answered: value !== null }))).median ?? null

/** Runs `level` attempts at a time, and as many again behind them in the queue. */
async function measureLevel(level: number) {
  const fixture = createFixture()
  const trials = fixture.open({ limits: { maxConcurrent: level, maxQueued: level } })
  try {
    const run = fixture.createRun(trials, 'one', { maxAttempts: level * 2 + 1, maxMs: 60_000 })
    const started = performance.now()
    const results: TrialResult[] = await Promise.all(Array.from({ length: level * 2 }, (_, index) =>
      runTrial(trials, run, [{ do: 'write', key: KEY, value: `${index}` }, { do: 'expect', key: KEY, value: `${index}` }])))
    const elapsedMs = Math.round(performance.now() - started)
    const attempt = await trials.start(run)
    const resetStarted = performance.now()
    const next = await trials.reset(attempt.claim)
    const resetMs = Math.round(performance.now() - resetStarted)
    await trials.finish(next, 'passed')
    const memory = median(results.map(({ peakMemoryMiB }) => peakMemoryMiB))
    return {
      level, attempts: results.length, passed: results.filter(({ evidence }) => evidence.outcome === 'passed').length, elapsedMs,
      medianColdStartMs: median(results.map(({ coldStartMs }) => coldStartMs)),
      longestQueueMs: Math.max(...results.map(({ queuedMs }) => queuedMs)), resetMs,
      peakMemoryMiBEach: memory, estimatedPeakMemoryMiB: memory === null ? null : memory * level,
    }
  } finally {
    await trials.dispose()
    fixture.remove()
  }
}

/**
 * Finds the highest tested level where everything passed and a start took at most twice as long as
 * alone. On a busy machine the answer is null, because the times compare nothing.
 */
export async function measure(levels: readonly number[] = [1, 2, 4, 8, 16]) {
  const loadPerCpuBefore = readLoadPerCpu()
  const rows: Awaited<ReturnType<typeof measureLevel>>[] = []
  for (const level of levels) rows.push(await measureLevel(level))
  const alone = rows[0]?.medianColdStartMs ?? null
  const failing = rows.findIndex(({ passed, attempts, medianColdStartMs }) =>
    passed < attempts || alone === null || medianColdStartMs === null || medianColdStartMs > alone * 2)
  const conclusive = loadPerCpuBefore <= QUIET_LOAD_PER_CPU
  return {
    measured: 'the synthetic worker of apps/trial-state, not a Workshop',
    machine: profileMachine(), loadPerCpuBefore, loadPerCpuAfter: readLoadPerCpu(),
    conclusive,
    rows, highestLevelWithinLimits: !conclusive ? null : rows[(failing === -1 ? rows.length : failing) - 1]?.level ?? null,
  }
}
