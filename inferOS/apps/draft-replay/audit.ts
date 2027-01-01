/**
 * Judges a finished replay. It works out the eligible transitions from the whole sequence at once and
 * shares no code with the consumer, so that one mistake cannot hide in both.
 */
import { settleJitter, type Fixture, type Reading, type Side } from './fixture.ts'
import type { Report } from './run.ts'

export interface Problem {
  rule: 'eligible-transitions' | 'one-effect' | 'no-effect-after-revocation' | 'counts-match' | 'runtime-invariants'
  detail: string
}

/** What went wrong. Empty for a good run. */
export function audit(source: Fixture, { decisions, state, traces }: Report): Problem[] {
  const fixture = settleJitter(source)
  const problems: Problem[] = []
  const report = (rule: Problem['rule'], detail: string) => void problems.push({ rule, detail })
  const saves = decisions.filter((entry) => entry.side !== undefined)
  const operations = [...new Set(saves.map(({ subject }) => subject))]

  const expected = eligibleSides(fixture)
  const actual = operations.map((operation) => saves.find(({ subject }) => subject === operation)?.side)
  if (expected.join() !== actual.join()) report('eligible-transitions', `expected ${expected.join()}, got ${actual.join()}`)

  for (const operation of operations) {
    const own = saves.filter(({ subject }) => subject === operation)
    const effects = sum(own.map((entry) => entry.effects ?? 0))
    const first = own[0]
    const wanted = first !== undefined && isAllowed(fixture, first.time) ? 1 : 0
    if (effects !== wanted) report('one-effect', `${operation}: expected ${wanted} committed revision(s), got ${effects}`)
  }
  for (const { time, subject, effects } of saves) {
    if (effects !== 0 && !isAllowed(fixture, time)) report('no-effect-after-revocation', `${subject}: saved at ${time} without permission`)
  }

  const traced = sum(traces.filter(({ event }) => event === 'operation.outcome').map(({ counters }) => counters.effects ?? 0))
  const stored = state.draft?.revision ?? 0
  if (traced !== stored) report('counts-match', `the traces count ${traced} revision(s), but ${stored} are stored`)
  const broken = traces.filter(({ event }) => event === 'invariant.failed').map(({ rule }) => rule)
  if (broken.length > 0) report('runtime-invariants', broken.join())
  return problems
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, number) => total + number, 0)

/** The last change up to and including `time` decides. A change at the same moment counts already. */
function isAllowed({ events }: Fixture, time: number): boolean {
  let allowed = true
  const grants = events.flatMap((event) => (event.kind === 'grant' ? [event] : []))
  for (const grant of grants.toSorted((a, b) => a.deliveredAt - b.deliveredAt)) {
    if (grant.deliveredAt <= time) ({ allowed } = grant)
  }
  return allowed
}

/** Every change of side that held long enough, from the readings that count, in the source's order. */
function eligibleSides({ events, latenessMs, dwellMs }: Fixture): Side[] {
  const first = new Map<string, Reading>()
  const byDelivery = events.flatMap((event) => (event.kind === 'reading' ? [event] : []))
    .toSorted((a, b) => a.deliveredAt - b.deliveredAt)
  for (const reading of byDelivery) if (!first.has(reading.id)) first.set(reading.id, reading)
  const readings = [...first.values()].filter(({ at, deliveredAt }) => deliveredAt - at <= latenessMs)
    .toSorted((a, b) => a.at - b.at || Number(a.id.slice(3)) - Number(b.id.slice(3)))

  // Stretches of readings on one side. A stretch lasts until the other side is read.
  const stretches: { side: Side; from: number; to: number }[] = []
  for (const { side, at } of readings) {
    const last = stretches.at(-1)
    if (last?.side === side) continue
    if (last) last.to = at
    stretches.push({ side, from: at, to: Number.POSITIVE_INFINITY })
  }
  const held = stretches.filter(({ from, to }) => to - from >= dwellMs).map(({ side }) => side)
  return held.filter((side, index) => side !== (held[index - 1] ?? 'outside'))
}

export const formatProblem = ({ rule, detail }: Problem): string => `${rule}: ${detail}`
