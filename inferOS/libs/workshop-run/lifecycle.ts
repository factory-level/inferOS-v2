/**
 * What may happen to isolated Workshop runs, and who may ask for it. `apply` decides one request and
 * returns the new book and the effects that the launcher then has to carry out. It starts nothing
 * itself. See docs/workshop-run.md.
 */
import { attemptNumber, isSessionRef, nextAttempt, parseManifest, type RunManifest, type RunPorts } from './manifest.ts'

/** Taken from the channel a request came in on. A caller that names its own role proves nothing. */
export type Role = 'developer' | 'launcher' | 'host-bridge' | 'product-session' | 'browser-verifier' | 'repair-worker'

/** Every request after `create` names all three, so that a late or misdirected one is refused. */
export interface Scope {
  runId: string
  attemptId: string
  owner: string
}

/** What the host process found. `simulated` is the made-up session of a dry run. */
export type Account = 'present' | 'absent' | 'unknown' | 'simulated'

/** Used since the last report. `null` is unknown, never zero. */
export interface Usage {
  activeMs: number
  tokens: number | null
  costUsd: number | null
}

interface Receipt {
  kind: string
  status: 'passed' | 'failed' | 'unavailable'
}

/** A request without its role and scope. */
export type Operation =
  | { op: 'start' | 'reset' | 'cancel' | 'stop' | 'recover' }
  | { op: 'report-ready'; buildFingerprint: string }
  /** Every process is gone and the ports are free. */
  | { op: 'report-exited' }
  /** The Workshop or its host process stopped without being asked. */
  | { op: 'report-crashed' }
  | { op: 'attach-session'; sessionRef: string; account: Account }
  | { op: 'report-session-ended' }
  | { op: 'report-usage'; usage: Usage }
  /** How many Gatekeeper calls have no known outcome. `null` when that is not known either. */
  | { op: 'report-writes'; unresolved: number | null }
  | { op: 'call-gatekeeper'; sessionRef: string }
  | { op: 'drive-browser' | 'edit-checkout' }
  | ({ op: 'submit-evidence'; buildFingerprint: string } & Receipt)

export type ScopedRequest = { by: Role } & Scope & Operation

export type Request = { op: 'create'; by: Role; manifest: unknown } | ScopedRequest

/** Who may ask for what. */
export const PERMISSIONS: Readonly<Record<Request['op'], readonly Role[]>> = {
  create: ['developer'],
  start: ['developer'],
  reset: ['developer'],
  cancel: ['developer'],
  stop: ['developer'],
  recover: ['developer'],
  'report-ready': ['launcher'],
  'report-exited': ['launcher'],
  'report-crashed': ['launcher'],
  'attach-session': ['host-bridge'],
  'report-session-ended': ['host-bridge'],
  'report-usage': ['host-bridge'],
  'report-writes': ['host-bridge'],
  'call-gatekeeper': ['product-session'],
  'drive-browser': ['browser-verifier'],
  'submit-evidence': ['browser-verifier'],
  'edit-checkout': ['repair-worker'],
}

/** For the launcher, in this order, after it has saved the new book. Each must be safe to repeat. */
export type Effect =
  | { do: 'seed-attempt-state'; from: string; to: string }
  | { do: 'start-processes'; ports: RunPorts }
  | { do: 'end-session'; sessionRef: string }
  | { do: 'stop-processes' }
  | { do: 'delete-attempt-state'; path: string }

export type RunStatus = 'created' | 'starting' | 'ready' | 'stopping' | 'crashed' | 'stopped' | 'cancelled'

/** What `stopping` leads to. */
type AfterStopping = 'created' | 'stopped' | 'cancelled'

export interface RunRecord {
  manifest: RunManifest
  status: RunStatus
  next: AfterStopping | null
  /** Whether this attempt crashed, also after it was stopped. */
  crashed: boolean
  sessionEnded: boolean
  /** Every session the run has had. None is used twice. */
  sessions: readonly string[]
  unresolvedWrites: number | null
  /** In all attempts together. */
  spent: { activeMs: number; tokens: number; costUsd: number; unknownReports: number }
  /** From this attempt. */
  receipts: readonly Receipt[]
}

/** Every run on this machine. Plain data, so the launcher can save it and pick up after a crash. */
export interface RunBook {
  runs: readonly RunRecord[]
}

export type RefusalCode =
  | 'not_permitted' | 'invalid_request' | 'wrong_state'
  | 'run_not_found' | 'owner_mismatch' | 'attempt_mismatch' | 'build_mismatch'
  | 'run_exists' | 'worktree_in_use' | 'workspace_in_use' | 'port_in_use'
  | 'subscription_absent' | 'subscription_unknown' | 'proof_mismatch'
  | 'no_session' | 'session_mismatch' | 'session_stopped' | 'session_in_use'
  | 'budget_exhausted' | 'writes_unresolved' | 'evidence_exists'

interface Refusal { ok: false; code: RefusalCode; detail: string }
export type Outcome = { ok: true; book: RunBook; effects: readonly Effect[] } | Refusal

const refuse = (code: RefusalCode, detail: string): Refusal => ({ ok: false, code, detail })

export const emptyBook: RunBook = { runs: [] }

export const findRun = (book: RunBook, runId: string): RunRecord | undefined =>
  book.runs.find(({ manifest }) => manifest.runId === runId)

/** Decides one request. Call it for one request at a time, or two runs could take the same port. */
export function apply(book: RunBook, request: Request): Outcome {
  if (!PERMISSIONS[request.op].includes(request.by)) return refuse('not_permitted', `${request.by} may not ask for ${request.op}`)
  if (request.op === 'create') {
    const created = readNewRun(request.manifest)
    if ('ok' in created) return created
    return findConflict(book, created.manifest) ?? { ok: true, book: { runs: [...book.runs, created] }, effects: [] }
  }

  const run = findRun(book, request.runId)
  if (!run) return refuse('run_not_found', 'no run has this ID')
  if (run.manifest.owner !== request.owner) return refuse('owner_mismatch', 'the run belongs to someone else')
  if (run.manifest.attemptId !== request.attemptId) return refuse('attempt_mismatch', `the run is at ${run.manifest.attemptId}`)

  const decision = decide(book, run, request)
  if ('ok' in decision) return decision
  const changed: RunRecord = { ...run, ...decision.change }
  return { ok: true, book: { runs: book.runs.map((each) => (each === run ? changed : each)) }, effects: decision.effects ?? [] }
}

/** The record of a run that has done nothing yet. */
function readNewRun(input: unknown): RunRecord | Refusal {
  const parsed = parseManifest(input)
  if (!parsed.ok) return refuse('invalid_request', parsed.problems.join('; '))
  const { manifest } = parsed
  if (manifest.attemptId !== 'attempt-1' || manifest.sessionRef !== null) {
    return refuse('invalid_request', 'a run starts at attempt-1 and without a session')
  }
  return {
    manifest, status: 'created', next: null, crashed: false, sessionEnded: false, sessions: [], unresolvedWrites: 0,
    spent: { activeMs: 0, tokens: 0, costUsd: 0, unknownReports: 0 }, receipts: [],
  }
}

/** What a new run would have to share with another one. */
function findConflict(book: RunBook, manifest: RunManifest): Refusal | undefined {
  if (findRun(book, manifest.runId)) return refuse('run_exists', 'a run ID is used once')
  const ports = Object.values(manifest.ports)
  for (const other of book.runs) {
    const isSameWorktree = other.manifest.worktreeId === manifest.worktreeId
    if (!isActive(other)) {
      if (isSameWorktree && other.unresolvedWrites !== 0) return refuse('writes_unresolved', `find out what ${other.manifest.runId} wrote first`)
      continue
    }
    if (isSameWorktree) return refuse('worktree_in_use', 'another run uses this worktree')
    if (other.manifest.workspace === manifest.workspace) return refuse('workspace_in_use', 'another run uses this workspace')
    if (Object.values(other.manifest.ports).some((port) => ports.includes(port))) return refuse('port_in_use', 'another run holds a port')
  }
  return undefined
}

interface Accepted {
  change?: Partial<RunRecord>
  effects?: readonly Effect[]
}

function decide(book: RunBook, run: RunRecord, request: ScopedRequest): Accepted | Refusal {
  const { manifest, status, spent } = run
  const isRunning = status === 'starting' || status === 'ready'
  const wrongState = refuse('wrong_state', `${request.op} is not possible while the run is ${status}`)
  switch (request.op) {
    case 'start':
      if (status !== 'created') return wrongState
      if (isSpent(run)) return refuse('budget_exhausted', 'the limits cover all attempts together')
      if (run.unresolvedWrites !== 0) return refuse('writes_unresolved', 'find out what the last attempt wrote first')
      return {
        change: { status: 'starting' },
        effects: [
          { do: 'seed-attempt-state', from: manifest.paths.durable, to: manifest.paths.attempt },
          { do: 'start-processes', ports: manifest.ports },
        ],
      }
    case 'report-ready':
      if (status !== 'starting') return wrongState
      if (request.buildFingerprint !== manifest.buildFingerprint) return refuse('build_mismatch', 'another build answered')
      return { change: { status: 'ready' } }

    case 'reset':
      return isRunning ? endAttempt(run, 'created') : wrongState
    case 'recover':
      return status === 'crashed' ? endAttempt(run, 'created') : wrongState
    case 'stop':
      return isActive(run) ? endAttempt(run, 'stopped') : wrongState
    case 'cancel':
      return isActive(run) ? endAttempt(run, 'cancelled') : wrongState
    case 'report-crashed':
      return isRunning ? { change: { status: 'crashed', crashed: true } } : wrongState
    case 'report-exited': {
      if (status !== 'stopping' || run.next === null) return wrongState
      const fresh = { manifest: nextAttempt(manifest), crashed: false, sessionEnded: false, receipts: [] }
      return {
        change: { ...(run.next === 'created' ? fresh : {}), status: run.next, next: null },
        effects: [{ do: 'delete-attempt-state', path: manifest.paths.attempt }],
      }
    }

    case 'attach-session': {
      const { sessionRef, account } = request
      if (status !== 'ready') return wrongState
      if (!isSessionRef(sessionRef)) return refuse('invalid_request', 'not a session reference')
      if (account === 'absent') return refuse('subscription_absent', 'the host client has no subscription')
      if (account === 'unknown') return refuse('subscription_unknown', 'the host client did not say')
      if ((account === 'present') !== (manifest.mode === 'live')) {
        return refuse('proof_mismatch', 'a dry run takes a simulated session and a live run a real one')
      }
      if (manifest.sessionRef !== null && !run.sessionEnded) return refuse('session_in_use', 'the run already has a session')
      if (book.runs.some(({ sessions }) => sessions.includes(sessionRef))) return refuse('session_in_use', 'a session reference is used once')
      return { change: { manifest: { ...manifest, sessionRef }, sessionEnded: false, sessions: [...run.sessions, sessionRef] } }
    }
    case 'report-session-ended':
      if (!isActive(run)) return wrongState
      return manifest.sessionRef === null ? refuse('no_session', 'the run has no session') : { change: { sessionEnded: true } }
    case 'report-usage': {
      const { activeMs, tokens, costUsd } = request.usage
      if (!isCount(activeMs) || !isCount(tokens ?? 0) || !((costUsd ?? 0) >= 0 && Number.isFinite(costUsd ?? 0))) {
        return refuse('invalid_request', 'usage must be 0 or more, or null when unknown')
      }
      return {
        change: {
          spent: {
            activeMs: spent.activeMs + activeMs,
            tokens: spent.tokens + (tokens ?? 0),
            costUsd: spent.costUsd + (costUsd ?? 0),
            unknownReports: spent.unknownReports + (tokens === null || costUsd === null ? 1 : 0),
          },
        },
      }
    }
    case 'report-writes':
      if (!isCount(request.unresolved ?? 0)) return refuse('invalid_request', 'must be a count, or null when unknown')
      return { change: { unresolvedWrites: request.unresolved } }

    case 'call-gatekeeper':
      if (status !== 'ready') return wrongState
      if (manifest.sessionRef === null) return refuse('no_session', 'the run has no session')
      if (request.sessionRef !== manifest.sessionRef) return refuse('session_mismatch', 'the call comes from another session')
      if (run.sessionEnded) return refuse('session_stopped', 'the session has ended')
      if (isSpent(run)) return refuse('budget_exhausted', 'the run reached a limit')
      // Unknown until the host process reports how the call ended.
      return { change: { unresolvedWrites: null } }

    case 'drive-browser':
      return status === 'ready' ? {} : wrongState
    case 'submit-evidence': {
      const { kind, status: result, buildFingerprint } = request
      if (status !== 'ready') return wrongState
      if (buildFingerprint !== manifest.buildFingerprint) return refuse('build_mismatch', 'the evidence is about another build')
      if (!manifest.artifacts.some((artifact) => artifact.kind === kind)) return refuse('invalid_request', 'the manifest does not ask for this artifact')
      if (run.receipts.some((receipt) => receipt.kind === kind)) return refuse('evidence_exists', 'a second result needs a new attempt')
      return { change: { receipts: [...run.receipts, { kind, status: result }] } }
    }
    case 'edit-checkout': {
      const isUsed = book.runs.some((other) => isActive(other) && other.manifest.worktreeId === manifest.worktreeId)
      return isUsed ? refuse('worktree_in_use', 'repair it in another worktree, or stop the run first') : {}
    }
  }
}

/** Asks for the processes to stop. The run keeps its ports until the launcher reports that they are gone. */
function endAttempt(run: RunRecord, next: AfterStopping): Accepted {
  const change = { status: 'stopping', next } as const
  if (run.status === 'stopping') return { change }
  const { sessionRef } = run.manifest
  const endSession: Effect[] = sessionRef === null || run.sessionEnded ? [] : [{ do: 'end-session', sessionRef }]
  return { change: { ...change, sessionEnded: sessionRef !== null }, effects: [...endSession, { do: 'stop-processes' }] }
}

/** Holds its ports, worktree and workspace. */
const isActive = ({ status }: RunRecord): boolean => status !== 'stopped' && status !== 'cancelled'

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0

function isSpent({ manifest: { limits, attemptId }, spent }: RunRecord): boolean {
  return attemptNumber(attemptId) > limits.attempts
    || spent.activeMs >= limits.activeMs
    || (limits.tokens !== null && spent.tokens >= limits.tokens)
    || (limits.costUsd !== null && spent.costUsd >= limits.costUsd)
}

export interface Verdict {
  /** `unavailable` is not a pass. */
  result: 'passed' | 'failed' | 'unavailable'
  /** What kind of session the run had. Only `live-account` says anything about a subscription. */
  proof: 'live-account' | 'dry-run' | 'none'
  failed: readonly string[]
  missing: readonly string[]
}

/** What the run's current attempt has shown so far. */
export function assess(book: RunBook, runId: string): Verdict {
  const run = findRun(book, runId)
  if (!run) return { result: 'unavailable', proof: 'none', failed: [], missing: ['run'] }
  const { manifest, receipts } = run
  const hasSession = manifest.sessionRef !== null
  const failed = receipts.filter(({ status }) => status === 'failed').map(({ kind }) => kind)
  const missing = manifest.artifacts.map(({ kind }) => kind)
    .filter((kind) => !receipts.some((receipt) => receipt.kind === kind && receipt.status !== 'unavailable'))
  if (!hasSession) missing.push('session')
  if (run.crashed || run.status === 'cancelled' || run.next === 'cancelled') missing.push('clean-end')
  if (run.unresolvedWrites !== 0) missing.push('write-outcomes')
  const unsettled = missing.length > 0 ? 'unavailable' : 'passed'
  return {
    result: failed.length > 0 ? 'failed' : unsettled,
    proof: !hasSession ? 'none' : manifest.mode === 'live' ? 'live-account' : 'dry-run',
    failed, missing,
  }
}
