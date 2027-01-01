/**
 * Turns readings into at most one save per transition. The ordering and deduplication rules are in
 * docs/replay.md. It only knows the times it is given, so the same input always gives the same answer.
 */
import type { Fixture, Reading, Side } from './fixture.ts'

/** Each one breaks a rule on purpose, to show that the replay notices. */
export const FAULTS = ['no-event-dedupe', 'arrival-order', 'new-key-on-retry', 'cached-grant'] as const
export type Fault = (typeof FAULTS)[number]

/** Everything that has to survive a restart. It is stored after each input is finished, and not before. */
export interface Checkpoint {
  /** What each event ID said the first time. */
  seen: Record<string, string>
  /** Readings that wait for earlier ones. */
  waiting: Reading[]
  side: Side
  /** A change of side that has not held for long enough yet. */
  pending: { side: Side; since: number } | null
  nextOperation: number
  /** The draft's revision, as far as this consumer knows. */
  revision: number
}

export const startState = ({ firstOperation }: Fixture): Checkpoint =>
  ({ seen: {}, waiting: [], side: 'outside', pending: null, nextOperation: firstOperation, revision: 0 })

export type ReadingDecision = 'accepted' | 'duplicate' | 'changed_duplicate' | 'late'

type Limits = Pick<Fixture, 'latenessMs' | 'dwellMs'>

/** When something is due even if nothing else arrives. */
export function nextWake({ waiting, pending }: Checkpoint, { latenessMs, dwellMs }: Limits): number | undefined {
  const due = waiting.map(({ at }) => at + latenessMs + 1)
  if (pending) due.push(pending.since + dwellMs + latenessMs)
  return due.length > 0 ? Math.min(...due) : undefined
}

/** Files a delivery. `state` is changed in place. */
export function receive(state: Checkpoint, reading: Reading, latenessMs: number, fault?: Fault): ReadingDecision {
  const content = `${reading.side}@${reading.at}`
  const before = state.seen[reading.id]
  if (before !== undefined && fault !== 'no-event-dedupe') return before === content ? 'duplicate' : 'changed_duplicate'
  state.seen[reading.id] = content
  // As if it had happened when it arrived.
  const filed = fault === 'arrival-order' ? { ...reading, at: reading.deliveredAt } : reading
  if (filed.at < reading.deliveredAt - latenessMs) return 'late'
  state.waiting.push(filed)
  return 'accepted'
}

/** The sides that now count, in order. `time` is when the input arrived, not when it is handled. */
export function settle(state: Checkpoint, time: number, { latenessMs, dwellMs }: Limits): Side[] {
  const complete = time - latenessMs
  const settled: Side[] = []
  const confirmUpTo = (limit: number) => {
    if (state.pending === null || state.pending.since + dwellMs > limit) return
    state.side = state.pending.side
    settled.push(state.pending.side)
    state.pending = null
  }
  const ready = state.waiting.filter(({ at }) => at < complete)
    .toSorted((a, b) => a.at - b.at || idNumber(a) - idNumber(b))
  state.waiting = state.waiting.filter(({ at }) => at >= complete)
  for (const { side, at } of ready) {
    confirmUpTo(at)
    if (side === state.side) state.pending = null
    else state.pending ??= { side, since: at }
  }
  confirmUpTo(complete)
  return settled
}

const idNumber = ({ id }: Reading): number => Number(id.slice('ev-'.length))
