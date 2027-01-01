import { expect, it } from 'vitest'
import {
  createTracer, decisionEvent, InvariantViolation, outcomeOf, RULE_SOURCES, type DecisionEvent, type StepReport,
} from './index.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** A tracer with IDs 1, 2, 3… and a clock that gives `times` and then stays at the last one. */
function start(times: readonly number[] = [0]) {
  const events: DecisionEvent[] = []
  const left = [...times]
  let time = 0
  let ids = 0
  const tracer = createTracer({
    now: () => (time = left.shift() ?? time),
    newId: () => id((ids += 1)),
    sink: { write: (event) => void events.push(event) },
  })
  return { events, tracer }
}

const counters = { reads: 2, writes: 2, queries: 4, effects: 1 }
const outcome: StepReport = {
  step: 'outcome', rule: 'success.committed', status: 'succeeded', reason: 'ok', latencyMs: 3, counters,
}
const persistence: StepReport = { ...outcome, step: 'persistence', rule: 'save.once', latencyMs: 2 }

it('gives every event of a call the same ID and the next number', () => {
  const { events, tracer } = start([10, 17])
  const trace = tracer.begin('draft.save')
  trace.report([persistence, outcome])
  trace.visible('succeeded', 'ok')
  const shared = {
    schema: 'decision-trace/v1', correlationId: id(1), retryOf: null, operation: 'draft.save', status: 'succeeded',
    reason: 'ok', check: null, counters,
  }
  expect(events).toEqual([
    { ...shared, event: 'effect.persistence', step: 'persistence', rule: 'save.once', sequence: 1, latencyMs: 2 },
    { ...shared, event: 'operation.outcome', step: 'outcome', rule: 'success.committed', sequence: 2, latencyMs: 3 },
    { ...shared, event: 'outcome.visible', step: 'visible', rule: 'success.committed', sequence: 3, latencyMs: 7 },
  ])
  expect(events.every((event) => Object.isFrozen(event) && Object.isFrozen(event.counters))).toBe(true)
})

it('links a retry to the attempt before it', () => {
  const { events, tracer } = start()
  tracer.begin('draft.save', tracer.begin('draft.save')).visible('refused', 'denied')
  expect(events).toMatchObject([{ correlationId: id(2), retryOf: id(1), status: 'refused', reason: 'denied' }])
})

it.each(Object.entries(RULE_SOURCES))('points from broken rule %s to its step and requirement', (name, source) => {
  const { events, tracer } = start()
  const rule = decisionEvent.shape.rule.parse(name)
  tracer.begin('draft.save').report([persistence, { ...outcome, status: 'failed', reason: 'invariant' }], rule)
  expect(events).toMatchObject([
    { event: 'effect.persistence', check: null },
    { event: 'invariant.failed', rule, ...source, status: 'failed', reason: 'invariant', latencyMs: 3, counters },
    { event: 'operation.outcome', check: null },
  ])
  expect(new InvariantViolation(rule)).toMatchObject({
    name: 'InvariantViolation', rule,
    message: `invariant ${rule} failed at ${source.step} (${source.check ?? 'no requirement'})`,
  })
})

it('flags an app that shows a success nobody confirmed', () => {
  const { events, tracer } = start()
  const trace = tracer.begin('draft.save')
  trace.visible('succeeded', 'ok')
  expect(events).toMatchObject([
    {
      event: 'invariant.failed', rule: 'success.committed', check: 'DRAFT-001',
      counters: { reads: 0, writes: 0, queries: null, effects: null },
    },
    { event: 'outcome.visible', status: 'failed', reason: 'invariant' },
  ])
  expect(outcomeOf(events, trace.correlationId)).toBe('failed')
})

it('accepts a success the domain confirmed, and not one it refused', () => {
  const { events, tracer } = start()
  for (const status of ['succeeded', 'refused'] as const) {
    const trace = tracer.begin('draft.save')
    trace.report([{ ...outcome, status }])
    trace.visible('succeeded', 'ok')
  }
  expect(events.map(({ event, status }) => `${event} ${status}`)).toEqual([
    'operation.outcome succeeded', 'outcome.visible succeeded',
    'operation.outcome refused', 'invariant.failed failed', 'outcome.visible failed',
  ])
})

it('drops an event that says anything outside the lists', () => {
  const { events, tracer } = start()
  const trace = tracer.begin('draft.save')
  const changes: object[] = [
    { title: 'Private title' }, { reason: 'Private title' }, { rule: 'private' }, { status: 'private' },
    { latencyMs: -1 }, { latencyMs: Infinity }, { latencyMs: 'Private title' },
    { counters: { ...counters, note: 'private' } }, { counters: { ...counters, reads: 1.5 } },
    { counters: { ...counters, writes: -1 } },
  ]
  for (const change of changes) trace.report([Object.assign({}, persistence, change)])
  expect(events).toEqual([])
  expect(tracer.dropped()).toBe(changes.length)
})

it('has no latency when the clock goes backwards or gives no number', () => {
  const trace = start([5, 5, 5, 5, 4, 5, Number.NaN]).tracer.begin('draft.save')
  expect([trace.time()(), trace.time()(), trace.time()()]).toEqual([0, null, null])
})

it('counts events the sink refused at once or later', async () => {
  let fails = false
  const failLater = async () => {
    throw new Error('down later')
  }
  const tracer = createTracer({
    now: () => 0,
    newId: () => id(1),
    sink: {
      write() {
        if (fails) throw new Error('down')
        return failLater()
      },
    },
  })
  const trace = tracer.begin('draft.save')
  trace.report([persistence])
  await new Promise((resolve) => setTimeout(resolve))
  expect(tracer.dropped()).toBe(1)
  fails = true
  trace.report([persistence])
  expect(tracer.dropped()).toBe(2)
})

it.each(['private', `${id(1)} private`, `private ${id(1)}`, id(1).replace('4000', 'ABCD')])(
  'replaces the ID %s, which is not a plain UUID', (newId) => {
    const tracer = createTracer({ now: () => 0, newId: () => newId, sink: { write() {} } })
    expect(tracer.begin('draft.save').correlationId).toBe('00000000-0000-0000-0000-000000000000')
  })

it('reads an outcome only from a complete trace', () => {
  const { events, tracer } = start()
  const trace = tracer.begin('draft.save')
  const read = (from: readonly DecisionEvent[]) => outcomeOf(from, trace.correlationId)
  expect(read(events)).toBe('unknown')
  trace.report([persistence])
  expect(read(events)).toBe('unknown')
  trace.report([persistence, outcome])
  tracer.begin('draft.save').report([{ ...outcome, status: 'refused' }])
  expect(read(events)).toBe('succeeded')
  expect(read(events.toReversed())).toBe('succeeded')
  for (const lost of [1, 2, 3]) expect(read(events.filter(({ sequence }) => sequence !== lost))).toBe('unknown')
  trace.report([outcome])
  expect(read(events)).toBe('unknown')
})
