/**
 * Decision traces: what was decided about a request and what it changed, without the request. Every
 * field is a word from a list below, a number the code measured or an ID the tracer made, so private
 * data has nowhere to go. See docs/decision-trace.md.
 */
import { z } from 'zod'

export const OPERATIONS = ['draft.save', 'draft.load'] as const
export const STATUSES = ['succeeded', 'refused', 'failed', 'unknown'] as const
export const REASONS = [
  'ok', 'replayed', 'invalid_payload', 'denied', 'stale_revision', 'operation_conflict',
  'permission_error', 'storage_error', 'internal_error', 'invariant', 'no_response',
] as const
/** Requirement IDs in docs/requirements/. */
export const CHECKS = ['DRAFT-001', 'DRAFT-002', 'DRAFT-003', 'DRAFT-004'] as const
export const RULES = [
  'input.valid', 'permission.granted', 'save.once', 'replay.same_request', 'refusal.no_write',
  'revision.next', 'success.committed', 'load.read',
] as const

/** The event each step reports. A broken invariant is reported as `invariant.failed` instead. */
const EVENT_OF_STEP = {
  validation: 'decision.validation',
  permission: 'decision.permission',
  persistence: 'effect.persistence',
  outcome: 'operation.outcome',
  visible: 'outcome.visible',
} as const

export type Operation = (typeof OPERATIONS)[number]
export type Status = (typeof STATUSES)[number]
export type Reason = (typeof REASONS)[number]
export type Rule = (typeof RULES)[number]
export type Check = (typeof CHECKS)[number]
export type Step = keyof typeof EVENT_OF_STEP

/** Where each rule is enforced, and the requirement it protects. */
export const RULE_SOURCES: Readonly<Record<Rule, { step: Step; check: Check | null }>> = {
  'input.valid': { step: 'validation', check: 'DRAFT-003' },
  'permission.granted': { step: 'permission', check: 'DRAFT-004' },
  'save.once': { step: 'persistence', check: 'DRAFT-001' },
  'replay.same_request': { step: 'persistence', check: 'DRAFT-002' },
  'refusal.no_write': { step: 'persistence', check: 'DRAFT-003' },
  'revision.next': { step: 'persistence', check: 'DRAFT-003' },
  'success.committed': { step: 'outcome', check: 'DRAFT-001' },
  'load.read': { step: 'persistence', check: null },
}

const count = z.int().min(0)

const operationCounters = z.strictObject({
  /** Lookups asked of the store. */
  reads: count,
  /** Writes asked of the store, whether or not they were kept. */
  writes: count,
  /** Statements the database ran, without BEGIN and COMMIT. Null when the store cannot say. */
  queries: count.nullable(),
  /** Revisions committed. Null when nobody can tell, for example after a storage failure. */
  effects: count.nullable(),
})

export type OperationCounters = z.infer<typeof operationCounters>

/** Made only by a tracer and never taken from a caller, not even for `retryOf`, so it carries nothing. */
const correlationId = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)

/** The whole allow-list. An event with any other field, or any other word, is dropped. */
export const decisionEvent = z.strictObject({
  schema: z.literal('decision-trace/v1'),
  event: z.enum([...Object.values(EVENT_OF_STEP), 'invariant.failed']),
  correlationId,
  /** The attempt this one repeats. */
  retryOf: correlationId.nullable(),
  /** Counts from 1 without gaps within one correlation ID. */
  sequence: z.int().min(1),
  operation: z.enum(OPERATIONS),
  step: z.enum(['validation', 'permission', 'persistence', 'outcome', 'visible']),
  rule: z.enum(RULES),
  status: z.enum(STATUSES),
  reason: z.enum(REASONS),
  /** The requirement that was broken. Set only on `invariant.failed`. */
  check: z.enum(CHECKS).nullable(),
  /** Null when the clock gave no usable answer. */
  latencyMs: z.number().min(0).nullable(),
  /** Totals for the operation up to this event. */
  counters: operationCounters,
})

export type DecisionEvent = z.infer<typeof decisionEvent>

/** An event without what identifies one request, so that equal ones can be added up. */
export type DecisionMetric = Omit<DecisionEvent, 'correlationId' | 'retryOf' | 'sequence'>

export interface TraceSink {
  /** May throw, reject or never settle. Nothing waits for it and nothing depends on it. */
  write(event: Readonly<DecisionEvent>): void | Promise<void>
}

/** Passed in, so that a replay can repeat the same times and IDs. */
export interface TraceSources {
  /** Milliseconds from any fixed point. */
  now(): number
  /** A new lower-case UUID. */
  newId(): string
  sink: TraceSink
}

/** One step, as the code that took it reports it. */
export interface StepReport {
  step: Step
  rule: Rule
  status: Status
  reason: Reason
  latencyMs: number | null
  counters: OperationCounters
}

/** A rule was broken. The message names the rule and nothing about the request. */
export class InvariantViolation extends Error {
  readonly rule: Rule

  constructor(rule: Rule) {
    const { step, check } = RULE_SOURCES[rule]
    super(`invariant ${rule} failed at ${step} (${check ?? 'no requirement'})`)
    this.name = 'InvariantViolation'
    this.rule = rule
  }
}

export interface Tracer {
  /** Starts the trace of one call. `retryOf` is the trace of the attempt it repeats. */
  begin(operation: Operation, retryOf?: OperationTrace): OperationTrace
  /** How many events were lost. Anything above 0 means the traces are incomplete. */
  dropped(): number
}

/** Used for an ID source that failed. Traces that share it cannot be told apart. */
const NO_ID = '00000000-0000-0000-0000-000000000000'

export function createTracer({ now, newId, sink }: TraceSources): Tracer {
  let dropped = 0
  const drop = () => {
    dropped += 1
  }
  const write = (event: unknown) => {
    try {
      const { counters, ...rest } = decisionEvent.parse(event)
      const written = sink.write(Object.freeze({ ...rest, counters: Object.freeze(counters) }))
      Promise.resolve(written).catch(drop)
    } catch {
      drop()
    }
  }
  const readClock = () => {
    let time = Number.NaN
    try {
      time = now()
    } catch {
      // Without a time there is no latency, and nothing else changes.
    }
    return time
  }
  const mintId = () => {
    try {
      return correlationId.parse(newId())
    } catch {
      return NO_ID
    }
  }
  return {
    begin: (operation, retryOf) =>
      new OperationTrace(write, readClock, operation, mintId(), retryOf?.correlationId ?? null),
    dropped: () => dropped,
  }
}

/** The trace of one call. Use a new one for every attempt. */
export class OperationTrace {
  readonly correlationId: string
  readonly #write: (event: unknown) => void
  readonly #readClock: () => number
  readonly #operation: Operation
  readonly #retryOf: string | null
  readonly #began: number
  #sequence = 0
  #succeeded = false
  #counters: OperationCounters = { reads: 0, writes: 0, queries: null, effects: null }

  constructor(
    write: (event: unknown) => void, readClock: () => number,
    operation: Operation, id: string, retryOf: string | null,
  ) {
    this.#write = write
    this.#readClock = readClock
    this.#operation = operation
    this.correlationId = id
    this.#retryOf = retryOf
    this.#began = readClock()
  }

  /** Starts a stopwatch. It reads null if the clock failed or went backwards. */
  time(): () => number | null {
    const from = this.#readClock()
    return () => this.#since(from)
  }

  /** For the domain that did the work, once the outcome is settled and no transaction is open. */
  report(steps: readonly StepReport[], broken?: Rule): void {
    for (const step of steps) {
      if (step.step === 'outcome') {
        if (broken !== undefined) this.#reportBroken(broken, step.latencyMs, step.counters)
        this.#succeeded = step.status === 'succeeded'
        this.#counters = step.counters
      }
      this.#emit({ ...step, event: EVENT_OF_STEP[step.step], check: null })
    }
  }

  /** For the app: what the person was told. Claiming a success that did not happen is a broken rule. */
  visible(status: Status, reason: Reason): void {
    const counters = this.#counters
    const latencyMs = this.#since(this.#began)
    const honest = status !== 'succeeded' || this.#succeeded
    if (!honest) this.#reportBroken('success.committed', latencyMs, counters)
    this.#emit({
      event: EVENT_OF_STEP.visible, step: 'visible', rule: 'success.committed', check: null, latencyMs, counters,
      ...(honest ? { status, reason } : { status: 'failed', reason: 'invariant' }),
    })
  }

  #reportBroken(rule: Rule, latencyMs: number | null, counters: OperationCounters): void {
    this.#emit({
      event: 'invariant.failed', rule, ...RULE_SOURCES[rule], status: 'failed', reason: 'invariant', latencyMs, counters,
    })
  }

  #emit(fields: Omit<DecisionEvent, 'schema' | 'correlationId' | 'retryOf' | 'sequence' | 'operation'>): void {
    this.#sequence += 1
    this.#write({
      ...fields,
      schema: 'decision-trace/v1',
      correlationId: this.correlationId,
      retryOf: this.#retryOf,
      sequence: this.#sequence,
      operation: this.#operation,
    })
  }

  #since(from: number): number | null {
    const elapsed = this.#readClock() - from
    return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null
  }
}

/** For one operation, in sequence order. A repeated event cannot fill a gap. */
export function hasCompleteSequence(events: readonly DecisionEvent[]): boolean {
  return events.every(({ sequence }, index) => sequence === index + 1)
}

/**
 * How the operation ended, going by its events. `unknown` when events are missing, repeated or say
 * so themselves: a trace that was lost is never a success.
 */
export function outcomeOf(events: readonly DecisionEvent[], id: string): Status {
  const own = events.filter((event) => event.correlationId === id).toSorted((a, b) => a.sequence - b.sequence)
  if (own.some(({ event }) => event === 'invariant.failed')) return 'failed'
  const [outcome, ...others] = own.filter(({ event }) => event === 'operation.outcome')
  return outcome !== undefined && others.length === 0 && hasCompleteSequence(own) ? outcome.status : 'unknown'
}
