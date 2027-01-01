import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import type { DraftsOptions, SaveDraftInput } from '../../domains/drafts/index.ts'
import { createMemorySink } from '../../infra/decision-trace/sinks.ts'
import { openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createTracer } from '../../libs/decision-trace/index.ts'
import { createIds } from '../../libs/replay/index.ts'
import { pathFor, readFlag, type HaltReason, type Path } from '../../libs/rollout/index.ts'
import { measure, readPlan, rehearseCanary } from './canary.ts'
import { openPath, SCENARIOS, type Scenario } from './paths.ts'
import { rehearseRollback } from './rollback.ts'

const first: SaveDraftInput = { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Synthetic draft', body: 'one' }

/** Every kind of answer, from one path on an empty database. */
async function answersOf(path: Path, options: DraftsOptions) {
  const db = openDraftDatabase(':memory:')
  const submit = openPath(path, db, options)
  const tracer = createTracer({ now: () => 0, newId: createIds(), sink: createMemorySink() })
  const answers: unknown[] = []
  for (const change of [{}, {}, { body: 'two' }, { operationKey: 'op-43' }, { title: ' ' }, { draftId: 'D-99', operationKey: 'op-44' }]) {
    answers.push(await submit({ ...first, ...change }, tracer.begin('draft.save')).catch(String))
  }
  const stored = ['drafts', 'draft_operations'].map((table) => db.prepare(`SELECT * FROM ${table}`).all())
  db.close()
  return { answers, stored }
}

describe('both paths', () => {
  it('answer and store the same, and refuse the same person', async () => {
    const options = { maySave: (draftId: string) => draftId === 'D-17' }
    const current = await answersOf('current', options)
    expect(current.answers).toMatchObject([
      { ok: true, revision: 1 }, { ok: true, revision: 1 }, { error: { code: 'operation_conflict' } },
      { error: { code: 'stale_revision' } }, { error: { code: 'invalid_payload' } }, { error: { code: 'denied' } },
    ])
    expect(await answersOf('candidate', options)).toEqual(current)
  })

  it('save nothing when nobody has permission, whatever the flag says', async () => {
    const { flag } = readPlan()
    for (const entry of [undefined, { state: 'off' }, { state: 'on' }, { state: 'canary', percent: 50, maySave: true }, { state: 'canary', percent: 50 }]) {
      const flags = { [flag]: entry }
      const used = new Set(Array.from({ length: 50 }, (_, index) => pathFor(readFlag(flags, flag), flag, `fake-${index}`)))
      for (const path of used) {
        const { answers, stored } = await answersOf(path, { maySave: () => false })
        expect(answers).not.toContainEqual(expect.objectContaining({ ok: true }))
        expect(stored).toEqual([[], []])
      }
    }
  })
})

describe('the canary', () => {
  it('does not let a duplicated event hide the loss of another event', async () => {
    const db = openDraftDatabase(':memory:')
    try {
      const sink = createMemorySink()
      const trace = createTracer({ now: () => 0, newId: createIds(), sink }).begin('draft.save')
      const requests = [{ path: 'candidate', id: trace.correlationId }] as const
      await openPath('candidate', db, { maySave: () => true })(first, trace)
      expect(measure(requests, sink.events).candidate.traced).toBe(1)
      const broken = sink.events.map((event) => event.sequence === 3 ? { ...event, sequence: 2 } : event)
      expect(measure(requests, broken).candidate.traced).toBe(0)
    } finally {
      db.close()
    }
  })

  it('refuses a window that ends partway through a simulated round', async () => {
    for (const windowMs of [1, 1500]) {
      await expect(rehearseCanary('healthy', { ...readPlan(), windowMs, minimumRequests: 1 }))
        .rejects.toThrow('whole seconds')
    }
  })

  it('recommends a review after the whole window, and raises nothing by itself', async () => {
    const plan = readPlan()
    const record = await rehearseCanary('healthy')
    expect(record).toMatchObject({
      plan, decision: 'recommend_review', reasons: [], releaseAuthorized: false, elapsedMs: plan.windowMs,
      flagAfter: { state: 'canary', percent: plan.percent },
      seen: { current: { errors: 0, breaches: 0, p95LatencyMs: 4 }, candidate: { errors: 0, breaches: 0, p95LatencyMs: 5 } },
      // 54 people who may save, in 6 rounds and one more.
      stored: { operations: 54 * 7, revisions: 54 * 7 },
    })
    expect(record.seen.candidate.requests).toBeGreaterThanOrEqual(plan.minimumRequests)
    expect(await rehearseCanary('healthy')).toEqual(record)
  })

  const halts: [Exclude<Scenario, 'healthy'>, HaltReason][] = [
    ['invariant-breach', 'invariant_breach'], ['error-regression', 'error_regression'],
    ['latency-regression', 'latency_regression'], ['missing-telemetry', 'missing_telemetry'],
  ]
  it.each(halts)('halts on %s before the window ends and sends nobody else there', async (scenario, reason) => {
    const plan = readPlan()
    const record = await rehearseCanary(scenario)
    expect(record).toMatchObject({ decision: 'halt', releaseAuthorized: false, flagAfter: { state: 'off' }, requestsAfter: { candidate: 0 } })
    expect(record.reasons.filter((found) => found !== 'insufficient_evidence')).toEqual([reason])
    expect(record.elapsedMs).toBeLessThan(plan.windowMs)
    expect(record.requestsAfter.current).toBeGreaterThan(0)
    expect(record.stored.revisions).toBe(record.stored.operations)
  })

  it('covers every scenario here', () => {
    expect(halts.map(([scenario]) => scenario)).toEqual(SCENARIOS.filter((scenario) => scenario !== 'healthy'))
  })

  it('halts when the window ends without enough requests', async () => {
    expect(await rehearseCanary('healthy', { ...readPlan(), minimumRequests: 10_000 }))
      .toMatchObject({ decision: 'halt', reasons: ['insufficient_evidence'], elapsedMs: 6000, flagAfter: { state: 'off' } })
  })
})

describe('the rollback', () => {
  it('keeps what the canary saved and writes nothing twice', async () => {
    const { steps, problems } = await rehearseRollback()
    expect(problems).toEqual([])
    expect(steps.map(({ path, answer, revision, operations }) => `${path}: ${answer}, ${revision}/${operations}`)).toEqual([
      'candidate: saved as revision 1, 1/1',
      'current: saved as revision 1, 1/1',
      'current: operation_conflict, 1/1',
      'current: denied, 1/1',
      'current: saved as revision 2, 2/2',
    ])
  })

  it('notices a candidate that stores something the current path cannot recognize', async () => {
    expect((await rehearseRollback('trims-text')).problems).toEqual([
      'op-42 is sent again after the rollback: expected saved as revision 1, got operation_conflict',
    ])
  })
})

it.each([
  [0, ['canary', 'healthy']], [1, ['canary', 'missing-telemetry']], [2, ['canary', 'unknown']],
  [0, ['rollback']], [1, ['rollback', 'trims-text']], [2, []],
] as const)('exits with %i for %j', (status, args) => {
  expect(spawnSync(process.execPath, ['cli.ts', ...args], { cwd: import.meta.dirname }).status).toBe(status)
})
