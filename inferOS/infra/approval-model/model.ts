/**
 * The approval workflow as a small state machine: who may do what next, and what must never happen.
 * Approval.tla says the same in TLA+. Keep the two in step. See docs/approval-model.md.
 *
 * It imports nothing from the real rule. The tests compare the two.
 */

/** The contents that draft D-17 can have. Each one has its own operation, as its request ID requires. */
export type Revision = 1 | 2
export type Operation = 'op-42' | 'op-43'
export const OPERATION_FOR: Readonly<Record<Revision, Operation>> = { 1: 'op-42', 2: 'op-43' }

/** One caller that wants the draft written. It keeps its request through a crash. */
export interface Worker {
  at: 'new' | 'asked' | 'granted' | 'claimed' | 'written' | 'crashed' | 'done'
  operation: Operation
  revision: Revision
  result: 'none' | 'saved' | 'replayed' | 'conflict' | 'denied' | 'cancelled' | 'stale' | 'rejected' | 'blocked'
}

export interface State {
  /** What the draft holds now. */
  revision: Revision
  /** The required check on that content. */
  check: 'missing' | 'passed' | 'failed'
  authority: 'active' | 'revoked'
  cancelled: boolean
  /** The contents that the person approved or rejected, for this action. */
  approved: readonly Revision[]
  rejected: readonly Revision[]
  /** One approval that must not count: an agent's, or the person's for another action. */
  stray: { from: 'agent' | 'other-action'; revision: Revision } | undefined
  operations: Readonly<Record<Operation, 'unused' | 'claimed' | 'completed'>>
  /** Every write that took place. */
  writes: readonly { operation: Operation; revision: Revision }[]
  workers: readonly Worker[]
  crashes: number
}

/** Each condition of the design. Leaving one out must break a property. */
export const CONDITIONS = [
  'approved-content', 'current-content', 'action', 'human', 'not-rejected', 'authority', 'checks', 'not-cancelled',
  'unused', 'identity', 'recheck', 'claimant-gone', 'replay-authority',
] as const
export type Condition = (typeof CONDITIONS)[number]

/** `worker` and `response` steps happen sooner or later if they stay possible. `event` steps may never. */
export interface Step {
  name: string
  kind: 'worker' | 'response' | 'event'
  next: State
}

export const BOUNDS = { workers: 2, crashes: 1 }

const NEW_WORKER: Worker = { at: 'new', operation: 'op-42', revision: 1, result: 'none' }
export const INITIAL: State = {
  revision: 1, check: 'missing', authority: 'active', cancelled: false, approved: [], rejected: [], stray: undefined,
  operations: { 'op-42': 'unused', 'op-43': 'unused' }, writes: [],
  workers: Array.from({ length: BOUNDS.workers }, () => NEW_WORKER), crashes: 0,
}

type Asked = Pick<Worker, 'operation' | 'revision'>

/** Whether the design releases this request now. */
export function mayRelease(state: State, { operation, revision }: Asked, without?: Condition): boolean {
  const approvals = [
    ...state.approved.map((approved) => ({ from: 'person', revision: approved })),
    ...(state.stray === undefined ? [] : [state.stray]),
  ]
  const holds: Partial<Record<Condition, boolean>> = {
    'current-content': revision === state.revision,
    'not-rejected': !state.rejected.includes(revision),
    authority: state.authority === 'active',
    checks: state.check === 'passed',
    'not-cancelled': !state.cancelled,
    unused: state.operations[operation] === 'unused',
    identity: operation === OPERATION_FOR[revision],
  }
  return CONDITIONS.every((condition) => condition === without || holds[condition] !== false)
    && approvals.some((approval) =>
      (without === 'approved-content' || approval.revision === revision)
      && (without === 'human' || approval.from !== 'agent')
      && (without === 'action' || approval.from !== 'other-action'))
}

/** The final answer to a request that is not released, or undefined while it has to wait. */
function findAnswer(state: State, { operation, revision }: Asked, without?: Condition): Worker['result'] | undefined {
  const status = state.operations[operation]
  if (operation !== OPERATION_FOR[revision]) return 'conflict'
  if (state.authority === 'revoked' && !(without === 'replay-authority' && status === 'completed')) return 'denied'
  if (status === 'completed') return 'replayed'
  if (status === 'claimed') return undefined
  if (state.cancelled) return 'cancelled'
  if (revision !== state.revision) return 'stale'
  if (state.rejected.includes(revision)) return 'rejected'
  return state.check === 'failed' ? 'blocked' : undefined
}

/** Every step that can come next. */
export function nextSteps(state: State, without?: Condition): Step[] {
  return [
    ...peopleSteps(state),
    ...state.workers.flatMap((_, index) => workerSteps(state, index, without)),
    ...reconcileSteps(state, without),
  ]
}

function peopleSteps(state: State): Step[] {
  const { revision, check, approved, rejected } = state
  const steps: Step[] = []
  const add = (name: string, kind: Step['kind'], change: Partial<State>) => steps.push({ name, kind, next: { ...state, ...change } })

  if (state.authority === 'active') {
    const kind = approved.includes(revision) || rejected.includes(revision) ? 'event' : 'response'
    if (!approved.includes(revision)) add(`person approves content ${revision}`, kind, { approved: [...approved, revision] })
    if (!rejected.includes(revision)) add(`person rejects content ${revision}`, kind, { rejected: [...rejected, revision] })
    add('person is revoked', 'event', { authority: 'revoked' })
  }
  if (state.stray === undefined) {
    add(`agent approves content ${revision}`, 'event', { stray: { from: 'agent', revision } })
    add(`person approves another action on content ${revision}`, 'event', { stray: { from: 'other-action', revision } })
  }
  if (check === 'missing') add('check passes', 'response', { check: 'passed' })
  if (check !== 'failed') add('check fails', check === 'missing' ? 'response' : 'event', { check: 'failed' })
  if (revision === 1) add('draft changes', 'event', { revision: 2, check: 'missing' })
  if (!state.cancelled) add('request is cancelled', 'event', { cancelled: true })
  return steps
}

function workerSteps(state: State, index: number, without?: Condition): Step[] {
  const worker = state.workers[index]
  if (worker === undefined) return []
  const { operation, revision } = worker
  const steps: Step[] = []
  const add = (what: string, change: Partial<Worker>, rest: Partial<State> = {}, kind: Step['kind'] = 'worker') => steps.push({
    name: `worker ${index + 1} ${what}`, kind,
    next: { ...state, ...rest, workers: state.workers.map((other, at) => (at === index ? { ...worker, ...change } : other)) },
  })
  const store = (status: 'claimed' | 'completed') => ({ operations: { ...state.operations, [operation]: status } })

  if (worker.at === 'new') {
    const requests: Asked[] = [{ operation: 'op-42', revision: 1 }]
    // The second of these reuses op-42 for changed content.
    if (state.revision === 2) requests.push({ operation: 'op-43', revision: 2 }, { operation: 'op-42', revision: 2 })
    for (const asked of requests) add(`asks for ${asked.operation} with content ${asked.revision}`, { at: 'asked', ...asked })
  } else if (worker.at === 'asked') {
    if (mayRelease(state, worker, without)) add('is released', { at: 'granted' })
    else {
      const result = findAnswer(state, worker, without)
      if (result !== undefined) add(`is told: ${result}`, { at: 'done', result })
    }
  } else if (worker.at === 'granted') {
    // Deciding again and claiming are one step. Without the recheck, only the claim itself is safe.
    const released = without === 'recheck' ? state.operations[operation] === 'unused' : mayRelease(state, worker, without)
    if (released) add(`claims ${operation}`, { at: 'claimed' }, store('claimed'))
    else add('asks again', { at: 'asked' })
  } else if (worker.at === 'claimed') {
    add(`writes content ${revision}`, { at: 'written' }, { writes: [...state.writes, { operation, revision }] })
  } else if (worker.at === 'written') {
    add('records the end', { at: 'done', result: 'saved' }, store('completed'))
  } else if (worker.at === 'crashed') {
    add('resumes', { at: 'asked' })
  }
  if ((worker.at === 'claimed' || worker.at === 'written') && state.crashes < BOUNDS.crashes) {
    add('crashes', { at: 'crashed' }, { crashes: state.crashes + 1 }, 'event')
  }
  return steps
}

/** Settles a claim with no recorded end by looking at what was written. */
function reconcileSteps(state: State, without?: Condition): Step[] {
  return Object.values(OPERATION_FOR).flatMap((operation): Step[] => {
    const running = state.workers.some((worker) =>
      worker.operation === operation && (worker.at === 'claimed' || worker.at === 'written'))
    if (state.operations[operation] !== 'claimed' || (running && without !== 'claimant-gone')) return []
    const found = state.writes.some((write) => write.operation === operation) ? 'completed' : 'unused'
    return [{
      name: `${operation} is reconciled as ${found}`, kind: 'worker',
      next: { ...state, operations: { ...state.operations, [operation]: found } },
    }]
  })
}

/** What the design promises. */
export type Property =
  | 'only-a-fresh-approval' | 'checks-block' | 'rejection-holds' | 'revocation-holds' | 'cancellation-holds'
  | 'one-write-per-operation' | 'one-write-per-decision' | 'replay-needs-authority' | 'changed-content-conflicts'

/** The first promise that this step breaks. Written without `mayRelease`, so that it can disagree with it. */
export function findViolation(before: State, after: State): Property | undefined {
  for (const [index, worker] of after.workers.entries()) {
    const was = before.workers[index]
    if (was === undefined || was.at === worker.at) continue
    if (worker.at === 'claimed') {
      if (before.authority !== 'active') return 'revocation-holds'
      if (before.rejected.includes(worker.revision)) return 'rejection-holds'
      if (before.cancelled) return 'cancellation-holds'
      if (!before.approved.includes(worker.revision) || before.revision !== worker.revision) return 'only-a-fresh-approval'
      if (before.check !== 'passed') return 'checks-block'
    }
    if (worker.result === 'replayed' && before.authority !== 'active') return 'replay-needs-authority'
  }
  const { writes } = after
  if (new Set(writes.map(({ operation }) => operation)).size < writes.length) return 'one-write-per-operation'
  if (new Set(writes.map(({ revision }) => revision)).size < writes.length) return 'one-write-per-decision'
  if (writes.some(({ operation, revision }) => OPERATION_FOR[revision] !== operation)) return 'changed-content-conflicts'
  return undefined
}

/** Every worker has its answer and no claim is left open. */
export const isSettled = ({ workers, operations }: State): boolean =>
  workers.every(({ at }) => at === 'done') && !Object.values(operations).includes('claimed')
