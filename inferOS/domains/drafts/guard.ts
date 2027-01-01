import { z } from 'zod'
import {
  InvariantViolation, type OperationCounters, type OperationTrace, type Reason, type Rule, type Status,
  type StepReport,
} from '../../libs/decision-trace/index.ts'
import type { DraftStore, DraftTransaction, SavedOperation } from './adapter.ts'
import {
  saveDraftInput, type Draft, type Drafts, type DraftsOptions, type GuardedDrafts, type SaveDraftInput,
  type SaveDraftResult,
} from './types.ts'

const answer = z.union([
  z.object({ ok: z.literal(true), revision: z.int() }),
  z.object({ ok: z.literal(false) }),
])

/**
 * Checks an implementation while it works. It trusts nothing the implementation says: it watches the
 * permission and every read and write, and breaks off the transaction before a bad save is kept.
 * Each call gets its own implementation, so that calls cannot be mixed up.
 */
export function guardDrafts(
  implement: (store: DraftStore, options: DraftsOptions) => Drafts, store: DraftStore, options: DraftsOptions,
): GuardedDrafts {
  let untraced = 0
  let failures = 0
  /** For measuring only: what it reads must never decide what happens to a save. */
  const attempt: Attempt = (measure) => {
    try {
      return measure()
    } catch {
      failures += 1
      return undefined
    }
  }
  const observe = (trace: OperationTrace | undefined) => {
    if (trace === undefined) untraced += 1
    return createObservation(store, trace, attempt)
  }
  return {
    async saveDraft(input, trace) {
      const observation = observe(trace)
      const save = watchSave(observation, input, options)
      return observation.settle(async () => {
        const result = await implement(save.store, { maySave: save.maySave }).saveDraft(input)
        save.checkAnswer(result)
        return result
      }, save.describe)
    },
    async loadDraft(draftId, trace) {
      const observation = observe(trace)
      return observation.settle(
        () => implement(watchLoad(observation), options).loadDraft(draftId),
        () => ({ status: 'succeeded', reason: 'ok', rule: 'load.read' }),
      )
    },
    untracedCalls: () => untraced,
    traceFailures: () => failures,
  }
}

type Attempt = <T>(measure: () => T) => T | undefined
type Observation = ReturnType<typeof createObservation>
type Ending = Pick<StepReport, 'status' | 'reason' | 'rule'>

/** What one call did, kept until it is over. Nothing is reported while a transaction is open. */
function createObservation(store: DraftStore, trace: OperationTrace | undefined, attempt: Attempt) {
  const steps: StepReport[] = []
  const counters: OperationCounters = { reads: 0, writes: 0, queries: 0, effects: 0 }
  let broken: InvariantViolation | undefined
  let failure: { status: Status; reason: Reason } | undefined
  let queries = 0
  /** Starts a stopwatch. */
  const time = () => {
    const read = attempt(() => trace?.time())
    return () => attempt(() => read?.()) ?? null
  }
  const elapsed = time()
  const add = (step: Omit<StepReport, 'counters'>) => void steps.push({ ...step, counters: { ...counters } })

  return {
    counters,
    time,
    elapsed,
    add,
    read<T>(find: () => T): T {
      counters.reads += 1
      return find()
    },
    fail(status: Status, reason: Reason) {
      failure = { status, reason }
    },
    /** Remembered, so that an implementation that catches the error still cannot commit or answer. */
    violate(rule: Rule): never {
      broken ??= new InvariantViolation(rule)
      throw broken
    },
    throwIfBroken() {
      if (broken) throw broken
    },
    transact<T>(work: (tx: DraftTransaction) => T, whenItFails: Status, rule: Rule): T {
      const latency = time()
      // Not a number when the store cannot say, and then it stays that way.
      const before = attempt(() => store.countQueries?.()) ?? Number.NaN
      const countQueries = () => {
        queries += (attempt(() => store.countQueries?.()) ?? Number.NaN) - before
        counters.queries = Number.isNaN(queries) ? null : queries
      }
      try {
        const result = store.transact(work)
        countQueries()
        return result
      } catch (error) {
        countQueries()
        if (whenItFails === 'unknown') counters.effects = null
        failure = broken ? { status: 'failed', reason: 'invariant' } : { status: whenItFails, reason: 'storage_error' }
        add({ step: 'persistence', rule: broken?.rule ?? rule, ...failure, latencyMs: latency() })
        throw error
      }
    },
    /** Runs the call and reports it, whatever happens. A trace that fails changes nothing. */
    async settle<T>(run: () => Promise<T>, describe: (result: T) => Ending): Promise<T> {
      let ending: Ending = { status: 'failed', reason: 'internal_error', rule: 'success.committed' }
      try {
        const result = await run()
        ending = describe(result)
        return result
      } catch (error) {
        ending = { ...ending, ...failure, ...(broken && { status: 'failed', reason: 'invariant' }) }
        throw error
      } finally {
        add({ step: 'outcome', ...ending, latencyMs: elapsed() })
        attempt(() => trace?.report(steps, broken?.rule))
      }
    },
  }
}

function watchSave(observation: Observation, input: SaveDraftInput, options: DraftsOptions) {
  const { counters, add, violate } = observation
  const parsed = saveDraftInput.safeParse(input)
  let granted: string | undefined
  let seen: { draftId: string; revision: number } | undefined
  // null means the implementation has not checked the key. Only a completed read can prove it unused.
  let earlier: SavedOperation | undefined | null = null
  let put: Draft | undefined
  let recorded: number | undefined
  let accepted: number | undefined

  const reportValidation = (status: Status, reason: Reason) =>
    add({ step: 'validation', rule: 'input.valid', status, reason, latencyMs: observation.elapsed() })

  const watch = (tx: DraftTransaction, request: SaveDraftInput): DraftTransaction => ({
    findDraft(draftId) {
      const found = observation.read(() => tx.findDraft(draftId))
      seen = { draftId, revision: found?.revision ?? 0 }
      return found
    },
    findOperation(operationKey) {
      if (operationKey !== request.operationKey) return violate('replay.same_request')
      earlier = observation.read(() => tx.findOperation(operationKey))
      return earlier
    },
    putDraft(draft) {
      counters.writes += 1
      if (draft.draftId !== request.draftId) violate('permission.granted')
      if (earlier === null) earlier = observation.read(() => tx.findOperation(request.operationKey))
      if (put || earlier) violate('save.once')
      const based = seen?.draftId === draft.draftId && seen.revision === request.expectedRevision
      if (!based || draft.revision !== request.expectedRevision + 1) violate('revision.next')
      // Anything else would be confirmed as saved while the person's own words are lost.
      if (draft.title !== request.title || draft.body !== request.body) violate('save.once')
      tx.putDraft(draft)
      put = draft
    },
    recordOperation(operation) {
      counters.writes += 1
      const isThisSave = operation.request.operationKey === request.operationKey
        && contentOf(operation.request) === contentOf(request)
      const matches = isThisSave && operation.revision === put?.revision
      if (!matches || recorded !== undefined) violate('save.once')
      tx.recordOperation(operation)
      recorded = operation.revision
    },
  })

  /** Runs inside the transaction, so a violation undoes its writes. Returns the revision to answer with. */
  const checkBeforeCommit = (result: unknown, request: SaveDraftInput): number | undefined => {
    observation.throwIfBroken()
    const { data } = answer.safeParse(result)
    if (data === undefined) return violate('success.committed')
    if (!data.ok) return counters.writes > 0 ? violate('refusal.no_write') : undefined
    if (counters.writes > 0) {
      // A failed attempt caught inside work must still abort the transaction, even after a retry.
      if (recorded === undefined || counters.writes !== 2) violate('save.once')
    } else if (earlier && (earlier.request.operationKey !== request.operationKey
      || contentOf(earlier.request) !== contentOf(request))) violate('replay.same_request')
    return data.revision === (recorded ?? earlier?.revision) ? data.revision : violate('success.committed')
  }

  return {
    maySave(draftId: string): boolean {
      if (parsed.success) reportValidation('succeeded', 'ok')
      const latency = observation.time()
      const report = (status: Status, reason: Reason) =>
        add({ step: 'permission', rule: 'permission.granted', status, reason, latencyMs: latency() })
      try {
        // Strictly true: an answer that is only truthy, such as a promise, is not a permission.
        const allowed = options.maySave(draftId) === true
        granted = allowed ? draftId : undefined
        if (allowed) report('succeeded', 'ok')
        else report('refused', 'denied')
        return allowed
      } catch (error) {
        observation.fail('failed', 'permission_error')
        report('failed', 'permission_error')
        throw error
      }
    },
    store: {
      transact<T>(work: (tx: DraftTransaction) => T): T {
        if (!parsed.success) return violate('input.valid')
        const request = parsed.data
        if (granted !== request.draftId) return violate('permission.granted')
        const latency = observation.time()
        let revision: number | undefined
        const result = observation.transact((tx) => {
          const value = work(watch(tx, request))
          revision = checkBeforeCommit(value, request)
          return value
        }, 'unknown', 'save.once')
        // Only now is it committed.
        counters.effects = put ? 1 : 0
        if (revision !== undefined) {
          accepted = revision
          add({ step: 'persistence', rule: 'save.once', status: 'succeeded', reason: put ? 'ok' : 'replayed', latencyMs: latency() })
        } else if (earlier) {
          add({ step: 'persistence', rule: 'replay.same_request', status: 'refused', reason: 'operation_conflict', latencyMs: latency() })
        } else {
          add({ step: 'persistence', rule: 'revision.next', status: 'refused', reason: 'stale_revision', latencyMs: latency() })
        }
        return result
      },
    },
    /** The last gate: an answer has to match what was seen to happen. */
    checkAnswer(result: SaveDraftResult) {
      observation.throwIfBroken()
      if (result.ok) {
        if (granted === undefined) violate('permission.granted')
        if (result.revision !== accepted) violate('success.committed')
      } else if (counters.effects !== 0 || accepted !== undefined) violate('refusal.no_write')
    },
    describe(result: SaveDraftResult): Ending {
      if (result.ok) return { status: 'succeeded', reason: put ? 'ok' : 'replayed', rule: 'success.committed' }
      if (result.error.code === 'invalid_payload') reportValidation('refused', 'invalid_payload')
      return { status: 'refused', reason: result.error.code, rule: 'refusal.no_write' }
    },
  }
}

/** Loading may only read. */
function watchLoad(observation: Observation): DraftStore {
  const { counters, violate } = observation
  const refuseWrite = () => {
    counters.writes += 1
    violate('refusal.no_write')
  }
  return {
    transact(work) {
      const latency = observation.time()
      const result = observation.transact((tx) => {
        const value = work({
          findDraft: (draftId) => observation.read(() => tx.findDraft(draftId)),
          findOperation: (operationKey) => observation.read(() => tx.findOperation(operationKey)),
          putDraft: refuseWrite,
          recordOperation: refuseWrite,
        })
        observation.throwIfBroken()
        return value
      }, 'failed', 'load.read')
      observation.add({ step: 'persistence', rule: 'load.read', status: 'succeeded', reason: 'ok', latencyMs: latency() })
      return result
    },
  }
}

const contentOf = ({ draftId, expectedRevision, title, body }: SaveDraftInput) =>
  JSON.stringify([draftId, expectedRevision, title, body])
