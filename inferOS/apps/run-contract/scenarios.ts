/** The demonstrations. Each step says what has to happen, and a run that goes differently throws. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { secondInput, syntheticManifest } from '../../libs/workshop-run/fixtures.ts'
import type { RunManifest, Verdict } from '../../libs/workshop-run/index.ts'
import { openHost, type Host } from './host.ts'

export const SCENARIOS = ['positive', 'failure', 'corrected', 'unavailable', 'crash', 'refusals'] as const
export type Scenario = (typeof SCENARIOS)[number]

export interface Report {
  result: Verdict['result']
  /** One line for each verdict or conclusion. */
  conclusions: readonly string[]
  log: readonly string[]
}

const first = syntheticManifest()
const second = syntheticManifest(secondInput)
const FINGERPRINT_OF_OTHER_BUILD = `sha256:${'2'.repeat(64)}`

/** Changed code is another candidate, so it gets another build and another run. */
const corrected = syntheticManifest({
  runId: 'run-fixed1', candidateCommit: 'c'.repeat(40), buildFingerprint: FINGERPRINT_OF_OTHER_BUILD,
})

/** Runs one demonstration in a new temporary folder and removes that folder. */
export function runScenario(name: Scenario): Report {
  const root = mkdtempSync(join(tmpdir(), 'run-contract-'))
  try {
    const host = openHost(root)
    const shown = scenarios[name](host)
    host.checkFiles()
    const conclusions = shown.map((runId) => {
      const { result, proof, failed, missing } = host.assess(runId)
      const reasons = [...failed.map((kind) => `${kind} failed`), ...missing.map((kind) => `${kind} missing`)]
      return `${runId}: ${result}, proof: ${proof}${reasons.length > 0 ? ` (${reasons.join(', ')})` : ''}`
    })
    if (name === 'refusals') return { result: 'passed', conclusions: ['every request above was answered as expected'], log: host.log }
    // The last run shown decides, so that a correction counts and the earlier failure stays visible.
    const last = shown.at(-1)
    return { result: last === undefined ? 'unavailable' : host.assess(last).result, conclusions, log: host.log }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** Each returns the runs whose verdicts to show. */
const scenarios: Readonly<Record<Scenario, (host: Host) => readonly string[]>> = {
  positive(host) {
    begin(host, first, 'session-synthetic1')
    begin(host, second, 'session-synthetic2')
    check(host, second, 'passed')
    // The second run keeps its result while the first starts over.
    host.must(first.runId, { by: 'developer', op: 'reset' })
    host.must(first.runId, { by: 'launcher', op: 'report-exited' })
    startSession(host, first, 'session-synthetic3')
    check(host, first, 'passed')
    for (const { runId } of [first, second]) stop(host, runId)
    return [first.runId, second.runId]
  },

  failure(host) {
    begin(host, first, 'session-synthetic1')
    check(host, first, 'failed')
    stop(host, first.runId)
    return [first.runId]
  },

  corrected(host) {
    begin(host, first, 'session-synthetic1')
    check(host, first, 'failed')
    host.refused('worktree_in_use', first.runId, { by: 'repair-worker', op: 'edit-checkout' })
    stop(host, first.runId)
    host.must(first.runId, { by: 'repair-worker', op: 'edit-checkout' })
    begin(host, corrected, 'session-synthetic2')
    check(host, corrected, 'passed')
    stop(host, corrected.runId)
    return [first.runId, corrected.runId]
  },

  unavailable(host) {
    const live = syntheticManifest({ mode: 'live' })
    host.create(live)
    makeReady(host, live)
    host.refused('subscription_absent', live.runId, { by: 'host-bridge', op: 'attach-session', sessionRef: 'session-synthetic1', account: 'absent' })
    host.refused('no_session', live.runId, { by: 'product-session', op: 'call-gatekeeper', sessionRef: 'session-synthetic1' })
    check(host, live, 'unavailable', 'unavailable')
    stop(host, live.runId)
    return [live.runId]
  },

  crash(host) {
    begin(host, first, 'session-synthetic1')
    host.must(first.runId, { by: 'product-session', op: 'call-gatekeeper', sessionRef: 'session-synthetic1' })
    host.must(first.runId, { by: 'launcher', op: 'report-crashed' })
    host.must(first.runId, { by: 'developer', op: 'recover' })
    host.must(first.runId, { by: 'launcher', op: 'report-exited' })
    host.refused('writes_unresolved', first.runId, { by: 'developer', op: 'start' })
    host.must(first.runId, { by: 'host-bridge', op: 'report-writes', unresolved: 0 })
    startSession(host, first, 'session-synthetic2')
    check(host, first, 'passed')
    stop(host, first.runId)
    return [first.runId]
  },

  refusals(host) {
    const { runId } = first
    const call = { by: 'product-session', op: 'call-gatekeeper', sessionRef: 'session-synthetic1' } as const
    begin(host, first, 'session-synthetic1')
    host.cannotCreate('port_in_use', syntheticManifest({ ...secondInput, ports: first.ports }))
    host.create(second)
    host.refused('run_not_found', runId, call, { runId: 'run-other1' })
    host.refused('attempt_mismatch', runId, call, { attemptId: 'attempt-9' })
    host.refused('wrong_state', runId, call, { runId: second.runId })
    host.refused('not_permitted', runId, { by: 'product-session', op: 'edit-checkout' })
    host.refused('not_permitted', runId, { by: 'product-session', op: 'submit-evidence', kind: 'browser-check', status: 'passed', buildFingerprint: first.buildFingerprint })
    host.refused('build_mismatch', runId, { by: 'browser-verifier', op: 'submit-evidence', kind: 'browser-check', status: 'passed', buildFingerprint: FINGERPRINT_OF_OTHER_BUILD })
    host.must(runId, { by: 'host-bridge', op: 'report-usage', usage: { activeMs: 1, tokens: first.limits.tokens, costUsd: null } })
    host.refused('budget_exhausted', runId, call)
    host.must(runId, { by: 'host-bridge', op: 'report-session-ended' })
    host.refused('session_stopped', runId, call)
    for (const run of [first, second]) stop(host, run.runId)
    return []
  },
}

function makeReady(host: Host, { runId, buildFingerprint }: RunManifest): void {
  host.must(runId, { by: 'developer', op: 'start' })
  host.must(runId, { by: 'launcher', op: 'report-ready', buildFingerprint })
}

function startSession(host: Host, run: RunManifest, sessionRef: string): void {
  makeReady(host, run)
  host.must(run.runId, { by: 'host-bridge', op: 'attach-session', sessionRef, account: 'simulated' })
}

function begin(host: Host, run: RunManifest, sessionRef: string): void {
  host.create(run)
  startSession(host, run, sessionRef)
  host.must(run.runId, { by: 'product-session', op: 'call-gatekeeper', sessionRef })
  host.must(run.runId, { by: 'host-bridge', op: 'report-writes', unresolved: 0 })
}

type Status = 'passed' | 'failed' | 'unavailable'

/** Reports on every artifact: the browser check, and everything else. */
function check(host: Host, { runId, buildFingerprint, artifacts }: RunManifest, browserCheck: Status, others: Status = 'passed'): void {
  host.must(runId, { by: 'browser-verifier', op: 'drive-browser' })
  for (const { kind } of artifacts) {
    const status = kind === 'browser-check' ? browserCheck : others
    host.must(runId, { by: 'browser-verifier', op: 'submit-evidence', kind, status, buildFingerprint })
  }
}

function stop(host: Host, runId: string): void {
  host.must(runId, { by: 'developer', op: 'stop' })
  host.must(runId, { by: 'launcher', op: 'report-exited' })
}
