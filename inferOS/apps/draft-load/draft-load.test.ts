import { expect, it } from 'vitest'
import { formatJudgement, judge, type RunRecord } from '../../libs/performance-budget/index.ts'
import { budget, findSmallestReplay, LOAD, runLoad, type ClientMistake } from './load.ts'

/** Real files on a busy machine can be slow. The run has its own ceiling. */
const SLOW = { timeout: 30_000 }

const verdictOf = async (mistake?: ClientMistake) => {
  const run = await runLoad({ ...LOAD, mistake })
  return { run, ...judge({ budget, candidate: run, baseline: undefined, scope: 'counts' }) }
}

it('drains every phase and accounts for every saved revision', SLOW, async () => {
  const { run, verdict, rows, broken } = await verdictOf()
  expect({ verdict, broken }).toEqual({ verdict: 'passed', broken: [] })
  expect(rows.filter(({ gate }) => gate === 'blocking').every(({ status }) => status === 'within')).toBe(true)
  expect(run.operations.map(({ operation }) => operation)).toEqual([
    'memory/light', 'memory/expected', 'memory/peak', 'memory/sustained', 'memory/recovery',
    'sqlite/light', 'sqlite/expected', 'sqlite/peak', 'sqlite/sustained', 'sqlite/recovery',
  ])
  for (const { operation, metrics } of run.operations) {
    expect(metrics['committed']).toEqual([[LOAD.tasks]])
    expect(metrics['confirmed']).toEqual([[LOAD.tasks]])
    expect(metrics['taskMs']?.flat()).toHaveLength(LOAD.tasks)
    expect(metrics['requested']).toEqual([[LOAD.tasks]])
    const dispatch = metrics['dispatchMs']?.flat()
    expect(dispatch).toHaveLength(LOAD.tasks)
    expect(dispatch).toEqual(dispatch?.toSorted((a, b) => a - b))
    expect(metrics['tasksWaiting']?.flat().at(-1)).toEqual(0)
    if (operation.endsWith('/recovery')) expect(metrics['recoveryDrainMs']).toEqual(metrics['durationMs'])
  }
  const collisions = (operation: string) => Math.max(...run.operations.find((each) => each.operation === operation)?.metrics['collisionsPerTask']?.flat() ?? [])
  // The peak really collides, and the phase after it no longer does.
  expect(collisions('sqlite/peak')).toBeGreaterThan(2)
  expect(collisions('sqlite/recovery')).toBe(0)
  const partial = structuredClone(run)
  partial.operations[0]?.metrics['collisionsPerTask']?.[0]?.pop()
  expect(judge({ budget, candidate: partial, baseline: undefined, scope: 'counts' }).verdict).toBe('inconclusive')
})

it('repeats exactly from its seed', async () => {
  const counts = async (seed: number) => (await runLoad({ ...LOAD, seed, stores: ['memory'] })).operations.map(({ metrics }) => metrics['attemptsPerTask'])
  expect(await counts(7)).toEqual(await counts(7))
  expect(await counts(7)).not.toEqual(await counts(8))
})

it('keeps the slower first editor’s retry with its dispatch when the second editor wins', async () => {
  const run = await runLoad({ ...LOAD, stores: ['memory'], seed: 1, tasks: 2, drafts: 1, lostAnswers: 0 })
  // For this seed, the first editor pauses five turns before saving and the second pauses one.
  const expected = run.operations.find((row) => row.operation === 'memory/expected')
  expect(expected?.metrics).toMatchObject({
    tasksWaiting: [[1, 0]], attemptsPerTask: [[2, 1]], collisionsPerTask: [[1, 0]],
  })
})

it.each<[ClientMistake, string]>([
  ['new-key-after-lost-answer', 'saved twice'],
  ['gives-up', 'never finished'],
])('detects a client that %s', SLOW, async (mistake, promise) => {
  const { verdict, broken } = await verdictOf(mistake)
  expect(verdict).toBe('failed')
  expect(broken.join('\n')).toContain(promise)
})

it('finds wasted retries over budget, and a smaller replay of a failure', SLOW, async () => {
  const slow = await verdictOf('retries-stale-save')
  expect(slow).toMatchObject({ verdict: 'passed', broken: [] })
  expect(slow.rows.filter(({ status }) => status === 'over').every(({ gate }) => gate === 'proposed')).toBe(true)
  expect(slow.rows.filter(({ status }) => status === 'over').map(({ metric }) => metric)).toContain('collisionsPerTask')

  const replay = await findSmallestReplay({ ...LOAD, stores: ['memory'], mistake: 'new-key-after-lost-answer' })
  expect(replay?.tasks).toBe(2)
  if (!replay) throw new Error('missing replay')
  expect((await runLoad(replay)).command).toContain('--mistake new-key-after-lost-answer --store memory')
  expect(await findSmallestReplay({ ...LOAD, stores: ['memory'] })).toBeUndefined()
})

it('caps the fixture at a small batch regardless of entrypoint', async () => {
  await expect(runLoad({ ...LOAD, tasks: LOAD.tasks + 1 })).rejects.toThrow('outside')
  await expect(runLoad({ ...LOAD, maxMs: LOAD.maxMs + 1 })).rejects.toThrow('outside')
  await expect(runLoad({ ...LOAD, stores: ['memory', 'memory'] })).rejects.toThrow('outside')
  await expect(findSmallestReplay({ ...LOAD, maxMs: 0 })).rejects.toThrow('replay incomplete')
})

it('reports a phase it had to abort', async () => {
  const run = await runLoad({ ...LOAD, maxMs: 0 })
  expect(run.reason).toBe('stopped in memory/light at the 0 ms ceiling')
  expect(judge({ budget, candidate: run, baseline: undefined, scope: 'counts' }).verdict).toBe('inconclusive')
})

it('rejects missing recovery evidence and contradictory imported totals in either record', () => {
  const run: RunRecord = {
    schema: 'performance-run/v1', evidence: 'simulated', reason: null,
    owner: 'fixture', trigger: 'test', command: 'fixture', startedAt: '2026-12-31T00:00:00.000Z', elapsedMs: 1,
    revision: { clean: true, commit: '1'.repeat(40) }, conditions: { isolated: false, loadPerCpuBefore: 0, loadPerCpuAfter: 0 },
    machine: { simulated: true }, workload: { ...budget.workload, settings: { tasks: 2, stores: 'memory, sqlite' } },
    operations: ['memory', 'sqlite'].flatMap((store) =>
      ['light', 'expected', 'peak', 'sustained', 'recovery'].map((phase) => ({
        operation: `${store}/${phase}`, attempts: 2, broken: [],
        metrics: {
          requested: [[2]], confirmed: [[2]], committed: [[2]], lostAnswers: [[0]], unfinishedTasks: [[0]], errorRate: [[0]],
          attemptsPerTask: [[1, 1]], collisionsPerTask: [[0, 0]], tasksWaiting: [[1, 0]], dispatchMs: [[0, 1]], taskMs: [[1, 1]],
          cpuMs: [[1]], durationMs: [[2]], peakMemoryMiB: [[1]], growthMiB: [[0]], tasksPerSecond: [[1000]],
          ...(phase === 'recovery' && { recoveryDrainMs: [[2]] }),
        },
      }))),
  }
  const compare = (candidate: RunRecord, baseline = run) => judge({ budget, candidate, baseline, scope: 'all' })
  expect(compare(run).verdict).toBe('passed')
  const changed = structuredClone(run)
  const recovery = changed.operations.at(-1)
  if (!recovery) throw new Error('missing recovery fixture')
  delete recovery.metrics['recoveryDrainMs']
  expect(compare(changed).verdict).toBe('inconclusive')
  expect(compare(run, changed).verdict).toBe('inconclusive')
  expect(formatJudgement(compare(changed), changed, run)).toContain('Recovery batch: incomplete')
  recovery.metrics['recoveryDrainMs'] = [[2]]
  recovery.metrics['committed'] = [[3]]
  expect(compare(changed).verdict).toBe('failed')
  expect(compare(run, changed).verdict).toBe('inconclusive')
  expect(formatJudgement(compare(changed), changed, run)).toContain('Recovery batch: failed')
})
