import { expect, it } from 'vitest'
import { judge } from '../../libs/performance-budget/index.ts'
import { budget, runModel, type FakeModel } from './measure-model.ts'

const reference: FakeModel = { hardware: 'reference-a', loadMs: 900, readMsPerWord: 0.1, writeMs: 20 }
const measure = (model: Partial<FakeModel> = {}) => runModel({ kind: 'fake', model: { ...reference, ...model } })
const compare = async (model: Partial<FakeModel>) =>
  judge({ budget, candidate: await measure(model), baseline: await measure(), scope: 'all' })
const over = ({ rows }: Awaited<ReturnType<typeof compare>>) => rows.filter(({ status }) => status === 'over').map(({ operation, metric }) => `${operation} ${metric}`)

it('reports every case of a fake model, and labels it simulated', async () => {
  const run = await measure()
  expect(run.evidence).toBe('simulated')
  expect(run.operations.map(({ operation }) => operation)).toEqual(['cold-load', 'short', 'long-context', 'parallel', 'cancelled', 'recovery'])
  const short = run.operations.find(({ operation }) => operation === 'short')?.metrics
  // Four words to read, then seven pieces of 20 ms, the first of which ends the wait.
  expect(short?.['firstTokenMs']?.flat()[0]).toBeCloseTo(20.4)
  expect(short?.['endToEndMs']?.flat()[0]).toBeCloseTo(140.4)
  expect(short?.['tokensPerSecond']?.flat()[0]).toBeCloseTo(50)
  expect(short?.['outputTokens']?.flat()[0]).toBe(7)
  expect(run.conditions.isolated).toBe(false)
  expect(run.machine).toMatchObject({ peakRam: 'unavailable', peakVram: 'unavailable' })
  // Nothing can read memory for a fake, so the run does not claim a value.
  expect(run.operations.some(({ metrics }) => 'peakMemoryMiB' in metrics)).toBe(false)
})

it('shows a regression against the matched baseline, and a corrected run', async () => {
  const slower = await compare({ writeMs: 30 })
  expect(over(slower)).toEqual(expect.arrayContaining(['short firstTokenMs', 'short tokensPerSecond', 'long-context endToEndMs']))
  const corrected = await compare({})
  expect({ verdict: corrected.verdict, over: over(corrected) }).toEqual({ verdict: 'passed', over: [] })
})

it('fails a faster model whose answers break the contract', async () => {
  const { verdict, broken } = await compare({ writeMs: 1, answer: 'Sure! Here is a title' })
  expect(verdict).toBe('failed')
  expect(broken).toContain('short: answered outside the contract')
})

it('fails a model that goes on after it was cancelled', async () => {
  const { verdict, broken } = await compare({ ignoresCancel: true })
  expect(verdict).toBe('failed')
  expect(broken).toContain('cancelled: went on after it was cancelled')
})

it('requires a nonblank title and a bounded response, and never invents a cancellation time', async () => {
  for (const answer of ['{"title":"  "}', JSON.stringify({ title: 'x '.repeat(70) })]) {
    expect((await compare({ answer })).broken).toContain('short: answered outside the contract')
  }
  const single = await measure({ answer: '{"title":"ok"}' })
  expect(single.operations.find(({ operation }) => operation === 'cancelled')).toMatchObject({
    broken: ['the response ended before cancellation'], metrics: {},
  })
})

it('is inconclusive on other hardware', async () => {
  const { verdict, rows } = await compare({ hardware: 'laptop-b' })
  expect(verdict).toBe('inconclusive')
  expect(rows.find(({ metric }) => metric === 'endToEndMs')?.reason).toBe('another machine: hardware')
})

it('requires named hardware and complete parallel samples even when both records match', async () => {
  const compareSame = (run: Awaited<ReturnType<typeof measure>>) =>
    judge({ budget, candidate: run, baseline: run, scope: 'all' })
  const unknown = compareSame(await measure({ hardware: '' }))
  expect(unknown.verdict).toBe('inconclusive')
  expect(unknown.rows.find(({ metric }) => metric === 'firstTokenMs')?.reason).toContain('hardware unavailable')
  const partial = await measure()
  partial.operations.find(({ operation }) => operation === 'parallel')?.metrics['endToEndMs']?.[0]?.pop()
  expect(compareSame(partial).verdict).toBe('inconclusive')
})

it('never counts a missing model as a pass', async () => {
  const candidate = await runModel({ kind: 'missing', reason: 'no local model is configured' })
  expect(candidate).toMatchObject({ evidence: 'unavailable', operations: [], reason: 'no local model is configured' })
  for (const scope of ['counts', 'all'] as const) {
    expect(judge({ budget, candidate, baseline: await measure(), scope }).verdict).toBe('inconclusive')
  }
})

it('does not certify equally missing identities or a fake relabelled as measured', async () => {
  const fixture = await measure()
  const compareSame = (candidate: typeof fixture) => judge({ budget, candidate, baseline: candidate, scope: 'all' }).verdict
  for (const key of ['model', 'modelVersion', 'runtime', 'runtimeVersion', 'quantization', 'cache']) {
    const partial = structuredClone(fixture)
    delete partial.workload.settings[key]
    expect(compareSame(partial)).toBe('inconclusive')
  }
  const relabelled = structuredClone(fixture)
  relabelled.evidence = 'measured'
  relabelled.revision.clean = true
  relabelled.conditions.isolated = true
  expect(compareSame(relabelled)).toBe('inconclusive')
  const missing = structuredClone(fixture)
  const recovery = missing.operations.find((entry) => entry.operation === 'recovery')
  if (!recovery) throw new Error('missing recovery example')
  delete recovery.metrics['endToEndMs']
  expect(compareSame(missing)).toBe('inconclusive')
})
