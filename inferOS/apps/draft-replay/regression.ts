/** Small sequences that once showed a fault. They are replayed with and without it. */
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { findDivergence, shrink } from '../../libs/replay/index.ts'
import { audit } from './audit.ts'
import { FAULTS, type Fault } from './consumer.ts'
import { parseFixture, settleJitter, type Fixture } from './fixture.ts'
import { replay, type Decision } from './run.ts'

const regression = z.strictObject({
  schema: z.literal('replay-regression/v1'),
  /** The fault that `shrink` was given. */
  foundOn: z.enum(FAULTS),
  /** What `describeDivergence` said. */
  firstDivergence: z.string(),
  fixture: z.unknown(),
})

export interface Regression {
  schema: 'replay-regression/v1'
  foundOn: Fault
  firstDivergence: string
  fixture: Fixture
}

export function readRegression(path: string): Regression {
  const { fixture, ...rest } = regression.parse(JSON.parse(readFileSync(path, 'utf8')))
  return { ...rest, fixture: parseFixture(fixture) }
}

const describe = (entry: Decision | undefined): string =>
  (entry ? [`${entry.time} ms`, entry.subject, entry.decision, entry.side, entry.effects].filter((part) => part !== undefined).join(' ') : 'nothing')

/** The first transition where the faulty run leaves the right one. */
export async function describeDivergence(fixture: Fixture, fault: Fault): Promise<string> {
  const [good, bad] = [await replay(fixture), await replay(fixture, { fault })]
  const found = findDivergence(good.decisions, bad.decisions)
  return found ? `decision ${found.index + 1}: expected ${describe(found.expected)}, got ${describe(found.actual)}` : 'no difference'
}

/** The rules that a run breaks. */
const brokenRules = async (fixture: Fixture, fault: Fault) =>
  audit(fixture, await replay(fixture, { fault })).map(({ rule }) => rule)

/** Removes every event that the fault does not need to break the same rules. */
export async function shrinkToRegression(source: Fixture, fault: Fault): Promise<Regression> {
  const settled = settleJitter(source)
  const wanted = await brokenRules(settled, fault)
  if (wanted.length === 0) throw new Error(`${fault} breaks no rule in this sequence`)
  const events = await shrink(settled.events, async (kept) => {
    const broken = await brokenRules({ ...settled, events: [...kept] }, fault)
    return wanted.every((rule) => broken.includes(rule))
  })
  const fixture = { ...settled, name: `${settled.name}-${fault}`, events: [...events] }
  return { schema: 'replay-regression/v1', foundOn: fault, firstDivergence: await describeDivergence(fixture, fault), fixture }
}
