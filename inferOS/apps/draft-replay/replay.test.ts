import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRandom } from '../../libs/replay/index.ts'
import { audit } from './audit.ts'
import { checkAll } from './check.ts'
import { FAULTS, type Fault } from './consumer.ts'
import { parseFixture, readFixture, type Fixture, type ReplayEvent } from './fixture.ts'
import { shrinkToRegression } from './regression.ts'
import { replay, STORES, type Report } from './run.ts'

const incident = readFixture(join(import.meta.dirname, 'fixtures/incident.json'))
const revoked = readFixture(join(import.meta.dirname, 'fixtures/revoked-while-down.json'))

/** What the run decided about saves, one line each. */
const saves = ({ decisions }: Report) => decisions.filter(({ side }) => side !== undefined)
  .map(({ time, subject, decision, side, effects }) => `${time} ${subject} ${decision} ${side} ${effects}`)

const reading = (id: number, side: 'inside' | 'outside', at: number, deliveredAt = at): ReplayEvent =>
  ({ kind: 'reading', id: `ev-${id}`, side, at, deliveredAt })

const sequence = (...events: ReplayEvent[]): Fixture => ({ ...revoked, name: 'test', events })

describe.each(STORES)('on %s', (store) => {
  it('cannot commit a denied transition by resending it after a grant', async () => {
    const source = sequence(
      reading(1, 'inside', 1000),
      { kind: 'grant', allowed: false, deliveredAt: 3500 },
      { kind: 'grant', allowed: true, deliveredAt: 5000 },
      { kind: 'resend', operation: 'op-42', side: 'inside', deliveredAt: 6000 },
    )
    const report = await replay(source, { store })
    expect(report.state.draft).toBeNull()
    expect(saves(report)).toEqual(['4000 op-42 denied inside 0'])
    expect(report.decisions.at(-1)).toMatchObject({ subject: 'op-42', decision: 'unknown_operation' })
    expect(audit(source, report)).toEqual([])
  })

  it('drains the largest valid burst without multiplying wakeups', async () => {
    const source = sequence(...Array.from({ length: 200 }, (_, index) => reading(index + 1, 'outside', index, 200)))
    const report = await replay(source, { store })
    expect(report.decisions).toHaveLength(200)
    expect(report.state.draft).toBeNull()
    expect(audit(source, report)).toEqual([])
  })

  // Worked out by hand from the rules in docs/replay.md.
  it('saves each transition of the incident once, through duplicates, a restart and a revocation', async () => {
    const report = await replay(incident, { store })
    expect(saves(report)).toEqual([
      '4600 op-42 ack_lost inside 1',
      '5100 op-42 replayed inside 0',
      '6000 op-42 replayed inside 0',
      '6100 op-42 operation_conflict outside 0',
      '10000 op-43 ok outside 1',
      '16000 op-44 denied inside 0',
      '16500 op-42 denied inside 0',
      '21500 op-45 ok outside 1',
    ])
    expect(report.decisions.filter(({ subject }) => subject.startsWith('ev-')).map(({ subject, decision }) => `${subject} ${decision}`)).toEqual([
      'ev-1 accepted', 'ev-1 duplicate', 'ev-3 accepted', 'ev-2 accepted', 'ev-4 accepted', 'ev-4 changed_duplicate',
      'ev-5 late', 'ev-6 accepted', 'ev-7 accepted',
    ])
    expect(report.state).toEqual({
      draft: { draftId: 'D-17', revision: 3, title: 'Synthetic transition', body: 'outside' }, side: 'outside', nextOperation: 46,
    })
    expect(audit(incident, report)).toEqual([])
  })

  it('authorizes nothing new when access is revoked between a write and its acknowledgment', async () => {
    const report = await replay(revoked, { store })
    expect(saves(report)).toEqual([
      '4000 op-42 ack_lost inside 1', '9000 op-42 denied inside 0', '9000 op-43 denied outside 0', '14000 op-44 ok inside 1',
    ])
    expect(audit(revoked, report)).toEqual([])
  })
})

it('decides the same at the edges of its limits: 1000 ms late, 2000 ms held', async () => {
  const sidesOf = async (...events: ReplayEvent[]) => saves(await replay(sequence(...events)))
  expect(await sidesOf(reading(1, 'inside', 1000), reading(2, 'outside', 3000))).toEqual(['4000 op-42 ok inside 1', '6000 op-43 ok outside 1'])
  expect(await sidesOf(reading(1, 'inside', 1000), reading(2, 'outside', 2999))).toEqual([])
  expect(await sidesOf(reading(1, 'inside', 1000, 2000))).toEqual(['4000 op-42 ok inside 1'])
  expect(await sidesOf(reading(1, 'inside', 1000, 2001))).toEqual([])
  // At the same moment, the higher number is the newer one, whichever arrives first.
  expect(await sidesOf(reading(2, 'outside', 1000), reading(1, 'inside', 1000))).toEqual([])
})

it.each([[false, '4000 op-42 denied inside 0'], [true, '4000 op-42 ok inside 1']])(
  'applies a permission of %s before a save that is due at the same moment', async (allowed, expected) => {
    // ev-2 is delivered at that moment too, and is listed first.
    const events = [reading(1, 'inside', 1000), reading(2, 'inside', 4000), { kind: 'grant', allowed, deliveredAt: 4000 } as const]
    const before = { kind: 'grant', allowed: !allowed, deliveredAt: 0 } as const
    expect(saves(await replay(sequence(before, ...events)))).toEqual([expected])
  })

/** A random sequence with everything the rules are about. The seed decides all of it. */
function generate(seed: number): Fixture {
  const random = createRandom(seed)
  const events: ReplayEvent[] = []
  const count = 4 + random(8)
  for (let id = 1; id <= count; id += 1) {
    const at = random(20) * 500
    const event = reading(id, random(1) === 0 ? 'inside' : 'outside', at, at + random(6) * 200)
    events.push(event)
    if (random(3) === 0) events.push({ ...event, deliveredAt: at + 100 + random(20) * 100 })
  }
  for (let left = random(3); left > 0; left -= 1) events.push({ kind: 'grant', allowed: random(1) === 0, deliveredAt: random(140) * 100 })
  for (let left = random(2); left > 0; left -= 1) events.push({ kind: 'lost-ack', deliveredAt: random(100) * 100, downMs: random(40) * 100 })
  return sequence(...events)
}

const SEEDS = Array.from({ length: 300 }, (_, index) => index + 1)

it('keeps every rule on 300 generated sequences', async () => {
  let effects = 0
  for (const seed of SEEDS) {
    const fixture = generate(seed)
    const report = await replay(fixture)
    expect({ seed, problems: audit(fixture, report) }).toEqual({ seed, problems: [] })
    effects += report.state.draft?.revision ?? 0
  }
  // Otherwise nothing much was tried.
  expect(effects).toBeGreaterThan(300)
})

it('ends the same however the readings arrive, while none of them is late', async () => {
  const quiet = sequence(
    reading(1, 'inside', 1000), reading(2, 'outside', 1300), reading(3, 'inside', 1600), reading(4, 'outside', 9000))
  const calm = await replay(quiet)
  const orders = new Set<string>()
  for (const seed of SEEDS.slice(0, 50)) {
    const shaken = await replay({ ...quiet, jitter: { seed, maxMs: 1000 } })
    expect(saves(shaken)).toEqual(saves(calm))
    expect(shaken.state).toEqual(calm.state)
    orders.add(shaken.decisions.filter(({ decision }) => decision === 'accepted').map(({ subject }) => subject).join())
  }
  expect(orders.size).toBeGreaterThan(1)
})

const HARM: Record<Fault, string> = {
  'no-event-dedupe': 'eligible-transitions',
  'arrival-order': 'eligible-transitions',
  'new-key-on-retry': 'one-effect',
  'cached-grant': 'no-effect-after-revocation',
}

it.each(FAULTS)('notices %s and shrinks the incident to events that are all needed', async (fault) => {
  const { fixture, firstDivergence } = await shrinkToRegression(incident, fault)
  expect(audit(fixture, await replay(fixture, { fault })).map(({ rule }) => rule)).toContain(HARM[fault])
  expect(audit(fixture, await replay(fixture))).toEqual([])
  expect(firstDivergence).toMatch(/^decision \d+: expected /)
  expect(fixture.events.length).toBeLessThan(5)
})

it('has nothing to shrink when the fault does no harm', async () => {
  await expect(shrinkToRegression(sequence(), 'arrival-order')).rejects.toThrow('breaks no rule')
})

it.each([
  ['a coordinate', { lat: 41.87811 }], ['a name', { note: 'Alex' }], ['another kind of ID', { id: 'alex@example.test' }],
])('does not read a fixture that holds %s', (_what, extra) => {
  const event = { ...reading(1, 'inside', 0), ...extra }
  expect(() => parseFixture({ ...revoked, events: [event] })).toThrow()
})

describe('the check', () => {
  let root = ''
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'replay-check-'))
  })
  afterEach(() => rmSync(root, { recursive: true }))

  it('passes on two clean processes for each fixture and store, and on every regression', async () => {
    const results = await checkAll()
    expect(results).toHaveLength(2 * STORES.length + FAULTS.length)
    expect(results.filter(({ problems }) => problems.length > 0)).toEqual([])
  }, 60_000)

  it('fails when a regression no longer shows its fault', async () => {
    for (const part of ['fixtures', 'regressions']) cpSync(join(import.meta.dirname, part), join(root, part), { recursive: true })
    // One fixture is enough here, and each one starts four processes.
    rmSync(join(root, 'fixtures/incident.json'))
    const path = join(root, 'regressions/arrival-order.json')
    writeFileSync(path, readFileSync(path, 'utf8').replace('"foundOn": "arrival-order"', '"foundOn": "cached-grant"'))
    const failed = (await checkAll(root)).filter(({ problems }) => problems.length > 0)
    expect(failed).toMatchObject([{ name: 'regressions/arrival-order.json', problems: ['cached-grant is no longer noticed in the same place: no difference'] }])
  }, 60_000)

  it('has no verdict without fixtures', async () => {
    await expect(checkAll(root)).rejects.toThrow('ENOENT')
    for (const part of ['fixtures', 'regressions']) mkdirSync(join(root, part))
    await expect(checkAll(root)).rejects.toThrow('there are no fixtures')
  })
})

it.each([
  [0, ['run', 'fixtures/incident.json']],
  [1, ['run', 'fixtures/incident.json', '--fault', 'new-key-on-retry']],
  [2, ['run', 'fixtures/missing.json']],
  [2, ['run', 'fixtures/incident.json', '--fault', 'unknown']],
  [2, ['shrink', 'fixtures/incident.json']],
  [2, []],
] as const)('exits with %i for %j', (status, args) => {
  expect(spawnSync(process.execPath, ['cli.ts', ...args], { cwd: import.meta.dirname }).status).toBe(status)
})
