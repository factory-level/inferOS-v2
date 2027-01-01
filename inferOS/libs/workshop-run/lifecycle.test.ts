import { describe, expect, it } from 'vitest'
import { secondInput, syntheticManifest } from './fixtures.ts'
import {
  apply, assess, emptyBook, findRun, PERMISSIONS,
  type RefusalCode, type Request, type Role, type RunBook, type Scope,
} from './lifecycle.ts'
import type { RunManifest } from './manifest.ts'

const SESSION = 'session-synthetic1'
const OTHER_BUILD = `sha256:${'2'.repeat(64)}`
const first = syntheticManifest()
const second = syntheticManifest(secondInput)
const scopeOf = ({ runId, attemptId, owner }: RunManifest): Scope => ({ runId, attemptId, owner })
const scope = scopeOf(first)
const other = scopeOf(second)
const retry: Scope = { ...scope, attemptId: 'attempt-2' }
const usage = { activeMs: 10, tokens: 10, costUsd: null }

function accept(book: RunBook, ...requests: readonly Request[]): RunBook {
  return requests.reduce((current, request) => {
    const outcome = apply(current, request)
    if (!outcome.ok) throw new Error(`${request.op}: ${outcome.code}`)
    return outcome.book
  }, book)
}

function refusal(book: RunBook, request: Request): RefusalCode | 'accepted' {
  const outcome = apply(book, request)
  return outcome.ok ? 'accepted' : outcome.code
}

const create = (manifest: unknown): Request => ({ op: 'create', by: 'developer', manifest })
const start = (at = scope): Request => ({ op: 'start', by: 'developer', ...at })
const ready = (at = scope, buildFingerprint = first.buildFingerprint): Request => ({ op: 'report-ready', by: 'launcher', ...at, buildFingerprint })
const attach = (at = scope, sessionRef = SESSION, account: 'present' | 'absent' | 'unknown' | 'simulated' = 'simulated'): Request =>
  ({ op: 'attach-session', by: 'host-bridge', ...at, sessionRef, account })
const call = (at = scope, sessionRef = SESSION, by: Role = 'product-session'): Request => ({ op: 'call-gatekeeper', by, ...at, sessionRef })
const writes = (unresolved: number | null, at = scope): Request => ({ op: 'report-writes', by: 'host-bridge', ...at, unresolved })
const spend = (tokens: number | null): Request => ({ op: 'report-usage', by: 'host-bridge', ...scope, usage: { ...usage, tokens } })
const evidence = (
  kind: string, status: 'passed' | 'failed' | 'unavailable', at = scope, buildFingerprint = first.buildFingerprint, by: Role = 'browser-verifier',
): Request => ({ op: 'submit-evidence', by, ...at, kind, status, buildFingerprint })
const end = (op: 'reset' | 'cancel' | 'stop' | 'recover', at = scope): Request => ({ op, by: 'developer', ...at })
const exited = (at = scope): Request => ({ op: 'report-exited', by: 'launcher', ...at })
const crashed = (at = scope): Request => ({ op: 'report-crashed', by: 'launcher', ...at })

// Functions, so that a mistake fails the tests that need the state and not the whole file.
const created = () => accept(emptyBook, create(first))
const isReady = () => accept(created(), start(), ready())
const isReadyLive = () => accept(emptyBook, create(syntheticManifest({ mode: 'live' })), start(), ready())
const attached = () => accept(isReady(), attach())
const secondReady = () => accept(attached(), create(second), start(other), ready(other))
const passed = () => accept(attached(), evidence('browser-check', 'passed'), evidence('server-log', 'passed'))

describe('two concurrent runs', () => {
  it('do not affect each other', () => {
    const both = accept(secondReady(), attach(other, 'session-synthetic2'))
    const after = accept(both, end('cancel'), exited())
    expect(findRun(after, first.runId)?.status).toBe('cancelled')
    expect(findRun(after, second.runId)).toEqual(findRun(both, second.runId))
    expect(refusal(after, call(other, 'session-synthetic2'))).toBe('accepted')
  })

  it.each([
    ['port_in_use', { ports: { workshop: 8801, bridge: 8790 } }],
    ['worktree_in_use', { worktreeId: first.worktreeId }],
    ['workspace_in_use', { workspace: first.workspace }],
    ['run_exists', { runId: first.runId }],
  ] as const)('are refused with %s when they would share something', (code, change) => {
    expect(refusal(created(), create(syntheticManifest({ ...secondInput, ...change })))).toBe(code)
  })

  it('may reuse ports and the worktree only once the processes are gone', () => {
    const next = create(syntheticManifest({ runId: 'run-demo03' }))
    const stopping = accept(attached(), end('stop'))
    expect(refusal(stopping, next)).toBe('worktree_in_use')
    expect(refusal(accept(stopping, exited()), next)).toBe('accepted')
  })

  it('never reuse the ID of a finished run', () => {
    expect(refusal(accept(created(), end('stop'), exited()), create(first))).toBe('run_exists')
  })

  it('cannot use each other’s session', () => {
    expect(refusal(secondReady(), attach(other))).toBe('session_in_use')
    const both = accept(secondReady(), attach(other, 'session-synthetic2'))
    expect(refusal(both, call(other))).toBe('session_mismatch')
  })
})

describe('the scope of a request', () => {
  it.each([
    ['run_not_found', { runId: 'run-other1' }], ['attempt_mismatch', { attemptId: 'attempt-2' }], ['owner_mismatch', { owner: 'dev-other' }],
  ] as const)('is refused with %s when it does not match', (code, change) => {
    expect(refusal(attached(), call({ ...scope, ...change }))).toBe(code)
    expect(refusal(attached(), end('stop', { ...scope, ...change }))).toBe(code)
  })

  it('leaves the book as it was when refused', () => {
    const book = attached()
    const before = JSON.stringify(book)
    expect(refusal(book, end('reset', retry))).toBe('attempt_mismatch')
    expect(JSON.stringify(book)).toBe(before)
  })
})

describe('roles', () => {
  it('let a product session do nothing but call its Gatekeepers', () => {
    const allowed = Object.entries(PERMISSIONS).filter(([, roles]) => roles.includes('product-session')).map(([op]) => op)
    expect(allowed).toEqual(['call-gatekeeper'])
  })

  it.each(['product-session', 'browser-verifier', 'host-bridge', 'launcher', 'developer'] satisfies Role[])(
    'refuse an edit of the checkout by %s', (by) => {
      const ended = accept(created(), end('stop'), exited())
      expect(refusal(ended, { op: 'edit-checkout', by, ...scope })).toBe('not_permitted')
    })

  it('let the repair worker edit the checkout only while no run uses it', () => {
    const edit: Request = { op: 'edit-checkout', by: 'repair-worker', ...scope }
    expect(refusal(attached(), edit)).toBe('worktree_in_use')
    const ended = accept(attached(), end('stop'), exited())
    expect(refusal(ended, edit)).toBe('accepted')
    expect(refusal(accept(ended, create(syntheticManifest({ runId: 'run-demo03' }))), edit)).toBe('worktree_in_use')
  })

  it('keep the product agent, the verifier and the repair worker apart', () => {
    expect(refusal(attached(), evidence('browser-check', 'passed', scope, first.buildFingerprint, 'product-session'))).toBe('not_permitted')
    expect(refusal(attached(), { op: 'drive-browser', by: 'product-session', ...scope })).toBe('not_permitted')
    expect(refusal(attached(), { op: 'drive-browser', by: 'browser-verifier', ...scope })).toBe('accepted')
    expect(refusal(attached(), call(scope, SESSION, 'repair-worker'))).toBe('not_permitted')
    expect(refusal(attached(), call(scope, SESSION, 'browser-verifier'))).toBe('not_permitted')
  })
})

describe('creating and starting', () => {
  it('needs a valid first attempt without a session', () => {
    expect(apply(emptyBook, create({ ...first, token: 'synthetic' })))
      .toMatchObject({ ok: false, code: 'invalid_request', detail: 'token: unknown field' })
    expect(refusal(emptyBook, create({ ...first, sessionRef: SESSION }))).toBe('invalid_request')
    const later = findRun(accept(isReady(), end('reset'), exited()), first.runId)?.manifest
    expect(later?.attemptId).toBe('attempt-2')
    expect(refusal(emptyBook, create(later))).toBe('invalid_request')
  })

  it('copies developer state for the attempt before any process starts', () => {
    expect(apply(created(), start())).toMatchObject({ effects: [
      { do: 'seed-attempt-state', from: first.paths.durable, to: first.paths.attempt },
      { do: 'start-processes', ports: first.ports },
    ] })
  })

  it('is ready only when the build that answers is the one in the manifest', () => {
    const starting = accept(created(), start())
    expect(refusal(starting, ready(scope, OTHER_BUILD))).toBe('build_mismatch')
    expect(refusal(starting, attach())).toBe('wrong_state')
    expect(refusal(starting, ready())).toBe('accepted')
  })

  it.each([start(), ready(), exited(), end('recover')])('refuses $op when ready', (request) => {
    expect(refusal(isReady(), request)).toBe('wrong_state')
  })
})

describe('a session', () => {
  it.each(['absent', 'unknown'] as const)('is not attached when the subscription is %s', (account) => {
    expect(refusal(isReadyLive(), attach(scope, SESSION, account))).toBe(`subscription_${account}`)
    expect(assess(isReadyLive(), first.runId)).toMatchObject({ result: 'unavailable', proof: 'none' })
  })

  it('is simulated in a dry run and a real account in a live run, never mixed', () => {
    expect(refusal(isReadyLive(), attach())).toBe('proof_mismatch')
    expect(refusal(isReady(), attach(scope, SESSION, 'present'))).toBe('proof_mismatch')
  })

  it('can do nothing once stopped, and needs a new reference', () => {
    const stopped = accept(attached(), { op: 'report-session-ended', by: 'host-bridge', ...scope })
    expect(refusal(stopped, call())).toBe('session_stopped')
    expect(refusal(stopped, attach())).toBe('session_in_use')
    const again = accept(stopped, attach(scope, 'session-synthetic2'))
    expect(refusal(again, call())).toBe('session_mismatch')
    expect(refusal(again, call(scope, 'session-synthetic2'))).toBe('accepted')
  })

  it('cannot call before it is attached, or be attached twice or with a bad reference', () => {
    expect(refusal(isReady(), call())).toBe('no_session')
    expect(refusal(attached(), attach(scope, 'session-synthetic2'))).toBe('session_in_use')
    expect(refusal(isReady(), attach(scope, 'person@example.test'))).toBe('invalid_request')
  })
})

describe('the budget', () => {
  const spent = () => accept(attached(), spend(1000))

  it('stops calls at the limit, and a new attempt does not reset it', () => {
    expect(refusal(accept(attached(), spend(999)), call())).toBe('accepted')
    expect(refusal(spent(), call())).toBe('budget_exhausted')
    expect(refusal(accept(spent(), end('reset'), exited()), start(retry))).toBe('budget_exhausted')
  })

  it.each(['stop', 'cancel', 'reset'] as const)('never stops a %s', (op) => {
    expect(refusal(spent(), end(op))).toBe('accepted')
  })

  it('counts unknown usage as unknown, not as zero', () => {
    expect(findRun(accept(attached(), spend(null)), first.runId)?.spent)
      .toEqual({ activeMs: 10, tokens: 0, costUsd: 0, unknownReports: 1 })
  })

  it.each([-1, Number.NaN, 0.5])('refuses a report of %s tokens', (tokens) => {
    expect(refusal(attached(), spend(tokens))).toBe('invalid_request')
  })

  it('still counts what a stopping session spent', () => {
    expect(refusal(accept(attached(), end('reset')), spend(1000))).toBe('accepted')
  })

  it('caps the attempts', () => {
    const single = syntheticManifest({ limits: { ...first.limits, attempts: 1 } })
    const again = accept(emptyBook, create(single), start(), ready(), end('reset'), exited())
    expect(refusal(again, start(retry))).toBe('budget_exhausted')
  })
})

describe('reset, cancel and stop', () => {
  it('delete only the attempt’s own state, after the processes are gone', () => {
    expect(apply(attached(), end('reset'))).toMatchObject({ effects: [{ do: 'end-session', sessionRef: SESSION }, { do: 'stop-processes' }] })
    expect(apply(accept(attached(), end('reset')), exited()))
      .toMatchObject({ ok: true, effects: [{ do: 'delete-attempt-state', path: first.paths.attempt }] })
  })

  it('give a reset run a new attempt that refuses late messages from the old one', () => {
    const reset = accept(attached(), end('reset'), exited())
    expect(findRun(reset, first.runId)).toMatchObject({ status: 'created', manifest: { attemptId: 'attempt-2', sessionRef: null } })
    expect(refusal(reset, call())).toBe('attempt_mismatch')
    expect(refusal(reset, evidence('browser-check', 'passed'))).toBe('attempt_mismatch')
  })

  it('turn a reset into a cancel without stopping the processes twice', () => {
    const resetting = accept(attached(), end('reset'))
    expect(apply(resetting, end('cancel'))).toMatchObject({ ok: true, effects: [] })
    expect(findRun(accept(resetting, end('cancel'), exited()), first.runId)?.status).toBe('cancelled')
  })

  it('do not let a reset undo a cancel', () => {
    expect(refusal(accept(attached(), end('cancel')), end('reset'))).toBe('wrong_state')
  })

  it('are final', () => {
    const ended = accept(attached(), end('stop'), exited())
    for (const request of [start(), call(), end('reset'), end('cancel'), end('recover'), crashed()]) {
      expect(refusal(ended, request)).toBe('wrong_state')
    }
  })
})

describe('a crash', () => {
  const broken = () => accept(attached(), call(), crashed())

  it('keeps the ports, so that nothing else takes them before recovery', () => {
    expect(refusal(broken(), create(syntheticManifest({ ...secondInput, ports: first.ports })))).toBe('port_in_use')
  })

  it('does not start again until every write is accounted for', () => {
    const recovered = accept(broken(), end('recover'), exited())
    expect(findRun(recovered, first.runId)).toMatchObject({ status: 'created', manifest: { attemptId: 'attempt-2' } })
    expect(refusal(recovered, start(retry))).toBe('writes_unresolved')
    expect(refusal(accept(recovered, writes(1, retry)), start(retry))).toBe('writes_unresolved')
    expect(refusal(accept(recovered, writes(0, retry)), start(retry))).toBe('accepted')
  })

  it('recovers only once leftover processes are gone', () => {
    expect(apply(broken(), end('recover'))).toMatchObject({ ok: true, effects: [{ do: 'end-session' }, { do: 'stop-processes' }] })
    expect(refusal(accept(broken(), end('recover')), start())).toBe('wrong_state')
  })

  it('cannot be escaped by stopping and making a new run', () => {
    const next = create(syntheticManifest({ runId: 'run-demo03' }))
    const stopped = accept(broken(), end('stop'), exited())
    expect(refusal(stopped, next)).toBe('writes_unresolved')
    expect(refusal(accept(stopped, writes(0)), next)).toBe('accepted')
  })

  it('can be stopped instead', () => {
    expect(findRun(accept(broken(), end('stop'), exited()), first.runId)?.status).toBe('stopped')
  })

  it('while stopping changes nothing that was asked for', () => {
    expect(refusal(accept(attached(), end('cancel')), crashed())).toBe('wrong_state')
  })
})

describe('the verdict', () => {
  it('passes with every artifact, and says it was a dry run', () => {
    expect(assess(passed(), first.runId)).toEqual({ result: 'passed', proof: 'dry-run', failed: [], missing: [] })
    expect(assess(accept(passed(), end('stop'), exited()), first.runId).result).toBe('passed')
  })

  it('names a real account only for a live run', () => {
    const live = accept(isReadyLive(), attach(scope, SESSION, 'present'), evidence('browser-check', 'passed'), evidence('server-log', 'passed'))
    expect(assess(live, first.runId)).toMatchObject({ result: 'passed', proof: 'live-account' })
  })

  it('is unavailable, not passed, when evidence is missing or could not be taken', () => {
    const partial = accept(attached(), evidence('browser-check', 'passed'))
    const expected = { result: 'unavailable', missing: ['server-log'] }
    expect(assess(partial, first.runId)).toMatchObject(expected)
    expect(assess(accept(partial, evidence('server-log', 'unavailable')), first.runId)).toMatchObject(expected)
    expect(assess(passed(), 'run-other1')).toMatchObject({ result: 'unavailable', missing: ['run'] })
  })

  it('is a failure when one artifact failed, whatever else is missing', () => {
    expect(assess(accept(attached(), evidence('browser-check', 'failed')), first.runId))
      .toMatchObject({ result: 'failed', failed: ['browser-check'], missing: ['server-log'] })
  })

  it('cannot replace a failure within the attempt', () => {
    expect(refusal(accept(attached(), evidence('browser-check', 'failed')), evidence('browser-check', 'passed'))).toBe('evidence_exists')
  })

  it('takes evidence only for this build and the artifacts in the manifest', () => {
    expect(refusal(attached(), evidence('server-log', 'passed', scope, OTHER_BUILD))).toBe('build_mismatch')
    expect(refusal(attached(), evidence('screenshot', 'passed'))).toBe('invalid_request')
  })

  it.each([
    ['without a session', () => accept(isReady(), evidence('browser-check', 'passed'), evidence('server-log', 'passed')), 'session'],
    ['while a write is unaccounted for', () => accept(passed(), call()), 'write-outcomes'],
    ['after a crash', () => accept(passed(), crashed()), 'clean-end'],
    ['after a crash and a stop', () => accept(passed(), crashed(), end('stop'), exited()), 'clean-end'],
    ['while cancelling', () => accept(passed(), end('cancel')), 'clean-end'],
    ['after a cancel', () => accept(passed(), end('cancel'), exited()), 'clean-end'],
  ] as const)('is unavailable %s', (_name, book, missing) => {
    expect(assess(book(), first.runId)).toMatchObject({ result: 'unavailable', missing: [missing] })
  })
})
