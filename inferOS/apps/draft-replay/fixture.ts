/**
 * A sanitized sequence of events. Everything is a made-up ID, a listed word or a number of milliseconds,
 * so a place, a person or a message has nowhere to go.
 */
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { createRandom } from '../../libs/replay/index.ts'

const milliseconds = z.int().min(0).max(3_600_000)
const side = z.enum(['inside', 'outside'])
const operation = z.string().regex(/^op-\d{1,4}$/)
/** When it reaches us. */
const deliveredAt = milliseconds

const reading = z.strictObject({
  kind: z.literal('reading'),
  /** Given by the source. A repeated delivery has the same ID. */
  id: z.string().regex(/^ev-\d{1,4}$/),
  side,
  /** When it happened, by the source's clock. */
  at: milliseconds,
  deliveredAt,
}).refine((event) => event.deliveredAt >= event.at, 'delivered before it happened')

const event = z.discriminatedUnion('kind', [
  reading,
  /** Permission to save is given or withdrawn, and applies at once. */
  z.strictObject({ kind: z.literal('grant'), allowed: z.boolean(), deliveredAt }),
  /** The next save is committed, but the process stops before it hears so. It is back after `downMs`. */
  z.strictObject({ kind: z.literal('lost-ack'), deliveredAt, downMs: milliseconds }),
  /** Someone sends an earlier operation again, with the same content or with another side. */
  z.strictObject({ kind: z.literal('resend'), operation, side, deliveredAt }),
])

const fixture = z.strictObject({
  schema: z.literal('replay-fixture/v1'),
  name: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/),
  draft: z.string().regex(/^D-\d{1,4}$/),
  /** The number of the first operation, which is then called op-<number>. */
  firstOperation: z.int().min(0).max(9_000),
  /** How long to wait for readings that are still on their way. */
  latenessMs: milliseconds,
  /** How long a side has to hold before it counts. */
  dwellMs: milliseconds,
  /** Delays each reading by up to `maxMs` more, always the same way for one seed. */
  jitter: z.strictObject({ seed: z.int(), maxMs: milliseconds }).nullable(),
  events: z.array(event).max(200),
})

export type Fixture = z.infer<typeof fixture>
export type ReplayEvent = z.infer<typeof event>
export type Reading = z.infer<typeof reading>
export type Side = z.infer<typeof side>

/** Throws on anything that is not in the lists above. */
export function parseFixture(value: unknown): Fixture {
  return fixture.parse(value)
}

export const readFixture = (path: string): Fixture => parseFixture(JSON.parse(readFileSync(path, 'utf8')))

/** The same sequence with its jitter written out, so that removing one event does not move the others. */
export function settleJitter(source: Fixture): Fixture {
  const { jitter } = source
  if (jitter === null) return source
  const random = createRandom(jitter.seed)
  const events = source.events.map((entry) =>
    (entry.kind === 'reading' ? { ...entry, deliveredAt: entry.deliveredAt + random(jitter.maxMs) } : entry))
  return { ...source, jitter: null, events }
}
