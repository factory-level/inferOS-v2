/** Replays a fixture against the real drafts service, on a virtual clock and made-up storage. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Draft, GuardedDrafts, SaveDraftInput } from '../../domains/drafts/index.ts'
import { createMemorySink } from '../../infra/decision-trace/sinks.ts'
import { createMemoryDrafts } from '../../infra/drafts/memory.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createTracer, outcomeOf, type DecisionEvent } from '../../libs/decision-trace/index.ts'
import { createAgenda, createIds, createVirtualClock } from '../../libs/replay/index.ts'
import { nextWake, receive, settle, startState, type Fault, type ReadingDecision } from './consumer.ts'
import { settleJitter, type Fixture, type Reading, type ReplayEvent, type Side } from './fixture.ts'

export const STORES = ['memory', 'sqlite'] as const
export type StoreName = (typeof STORES)[number]

/** One line of what happened. `time` is when it was handled. */
export interface Decision {
  time: number
  /** An event ID, an operation or the part that acted. */
  subject: string
  decision: ReadingDecision | 'granted' | 'revoked' | 'stopped' | 'restarted' | 'unknown_operation' | SaveDecision
  /** Only for saves: the side, and how many revisions were committed. Null when nobody can tell. */
  side?: Side
  effects?: number | null
}

/** The reason in the save's own trace, or `ack_lost` when the process stopped before the answer. */
type SaveDecision = DecisionEvent['reason'] | 'ack_lost'

export interface Report {
  schema: 'replay-report/v1'
  fixture: string
  store: StoreName
  fault: Fault | null
  decisions: Decision[]
  state: { draft: Draft | null; side: Side; nextOperation: number }
  traces: DecisionEvent[]
}

export interface ReplayOptions {
  store?: StoreName
  fault?: Fault
}

class ProcessStopped extends Error {}

export async function replay(source: Fixture, { store = 'memory', fault }: ReplayOptions = {}): Promise<Report> {
  const fixture = settleJitter(source)
  const clock = createVirtualClock()
  const agenda = createAgenda(clock)
  const sink = createMemorySink()
  const tracer = createTracer({ now: clock.now, newId: createIds(), sink })
  const decisions: Decision[] = []
  const log = (entry: Omit<Decision, 'time'>) => void decisions.push({ time: clock.now(), ...entry })

  let allowed = true
  let remembered: boolean | undefined
  const maySave = () => (fault === 'cached-grant' ? (remembered ??= allowed) : allowed)

  const storage = STORAGE[store](maySave)
  let connection = storage.connect()
  let isUp = true
  let downMsAfterNextSave: number | undefined
  let attempts = 0
  /** Deliveries stay here until they are finished, so a stopped process gets the same one again. */
  const inbox: Reading[] = []
  const sent = new Map<string, SaveDraftInput>()
  const scheduled = new Set<number>()
  let checkpoint = startState(fixture)

  /** Returns the revision when it was saved, now or earlier. */
  const save = async (operation: string, side: Side, input: SaveDraftInput): Promise<number | undefined> => {
    const trace = tracer.begin('draft.save')
    const result = await connection.drafts.saveDraft(input, trace)
    const own = sink.events.filter(({ correlationId }) => correlationId === trace.correlationId)
    const outcome = own.find(({ event }) => event === 'operation.outcome')
    if (outcome === undefined || outcomeOf(own, trace.correlationId) === 'unknown') throw new Error('the trace is incomplete')
    const { reason, counters: { effects } } = outcome
    // A lost reply can be replayed. A refused transition can never become a new write on regrant.
    if (result.ok) sent.set(operation, input)
    if (effects === 1 && downMsAfterNextSave !== undefined) {
      trace.visible('unknown', 'no_response')
      log({ subject: operation, decision: 'ack_lost', side, effects })
      throw new ProcessStopped()
    }
    trace.visible(result.ok ? 'succeeded' : 'refused', result.ok ? 'ok' : result.error.code)
    log({ subject: operation, decision: reason, side, effects })
    return result.ok ? result.revision : undefined
  }

  const handle = async (reading: Reading | undefined, time: number) => {
    const state = structuredClone(checkpoint)
    if (reading) log({ subject: reading.id, decision: receive(state, reading, fixture.latenessMs, fault) })
    for (const side of settle(state, time, fixture)) {
      const operation = `op-${state.nextOperation}`
      state.nextOperation += 1
      let input: SaveDraftInput = contentOf(fixture, operation, side, state.revision)
      if (fault === 'new-key-on-retry') {
        attempts += 1
        input = { ...input, operationKey: `${operation}-${attempts}`, expectedRevision: await revisionOf(connection.drafts, fixture) }
      }
      // Refused: what is stored may be newer than what this consumer last heard.
      state.revision = await save(operation, side, input) ?? await revisionOf(connection.drafts, fixture)
    }
    checkpoint = state
    if (reading) inbox.shift()
  }

  /** Handles all that is due, in the order it became due, even when that was during downtime. */
  const catchUp = async (): Promise<void> => {
    if (!isUp) return
    for (;;) {
      const delivery = inbox[0]
      const wake = nextWake(checkpoint, fixture)
      const isDelivery = delivery !== undefined && (wake === undefined || delivery.deliveredAt <= wake)
      const due = isDelivery ? delivery.deliveredAt : wake
      if (due === undefined) return
      if (due > clock.now()) {
        // Later deliveries can point to the same deadline. One wake drains all due work.
        if (!scheduled.has(due)) {
          scheduled.add(due)
          agenda.at(due, catchUp)
        }
        return
      }
      try {
        await handle(isDelivery ? delivery : undefined, due)
      } catch (error) {
        if (!(error instanceof ProcessStopped)) throw error
        stop()
        return
      }
    }
  }

  const stop = () => {
    isUp = false
    connection.close()
    log({ subject: 'process', decision: 'stopped' })
    agenda.at(clock.now() + (downMsAfterNextSave ?? 0), async () => {
      connection = storage.connect()
      isUp = true
      log({ subject: 'process', decision: 'restarted' })
      await catchUp()
    })
    downMsAfterNextSave = undefined
  }

  const take = async (event: ReplayEvent): Promise<void> => {
    switch (event.kind) {
      case 'reading':
        inbox.push(event)
        return catchUp()
      case 'grant':
        allowed = event.allowed
        return log({ subject: 'grant', decision: allowed ? 'granted' : 'revoked' })
      case 'lost-ack':
        downMsAfterNextSave = event.downMs
        return
      case 'resend': {
        const input = sent.get(event.operation)
        if (input === undefined || !isUp) return log({ subject: event.operation, decision: 'unknown_operation' })
        await save(event.operation, event.side, { ...input, body: event.side })
      }
    }
  }

  try {
    // At the same moment a change of permission comes first, so a revocation never loses a tie.
    const isGrant = ({ kind }: ReplayEvent) => kind === 'grant'
    for (const event of fixture.events.toSorted((a, b) => Number(isGrant(b)) - Number(isGrant(a)))) {
      agenda.at(event.deliveredAt, () => take(event))
    }
    await agenda.run()
    const draft = await connection.drafts.loadDraft(fixture.draft) ?? null
    const { side, nextOperation } = checkpoint
    return {
      schema: 'replay-report/v1', fixture: fixture.name, store, fault: fault ?? null, decisions,
      state: { draft, side, nextOperation }, traces: sink.events,
    }
  } finally {
    connection.close()
    storage.remove()
  }
}

const contentOf = ({ draft }: Fixture, operationKey: string, side: Side, expectedRevision: number): SaveDraftInput =>
  ({ draftId: draft, expectedRevision, operationKey, title: 'Synthetic transition', body: side })

const revisionOf = async (drafts: GuardedDrafts, { draft }: Fixture): Promise<number> =>
  (await drafts.loadDraft(draft))?.revision ?? 0

interface Connection {
  drafts: GuardedDrafts
  close(): void
}

/** Storage that outlives the process. A restart connects to it again. */
interface Storage {
  connect(): Connection
  remove(): void
}

const STORAGE: Record<StoreName, (maySave: () => boolean) => Storage> = {
  memory(maySave) {
    // Stands for a service elsewhere, which keeps running when the consumer stops.
    const drafts = createMemoryDrafts({ maySave })
    return { connect: () => ({ drafts, close() {} }), remove() {} }
  },
  sqlite(maySave) {
    const folder = mkdtempSync(join(tmpdir(), 'replay-'))
    return {
      connect() {
        const db = openDraftDatabase(join(folder, 'drafts.sqlite'))
        return { drafts: createSqliteDrafts(db, { maySave }), close: () => void (db.isOpen && db.close()) }
      },
      remove: () => rmSync(folder, { recursive: true }),
    }
  },
}
