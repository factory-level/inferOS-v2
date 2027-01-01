import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { abandon, createFixture, KEY } from './fixture.ts'
import { fingerprint, fingerprintTree, readTree, Refusal, type Claim } from './identity.ts'
import { startInstance } from './instance.ts'
import { runTrial } from './run-trial.ts'
import type { TrialState } from './store.ts'
import { attemptPaths } from './trials.ts'

/** Shows the whole life of a few attempts. Returns whether everything was as expected. */
export async function runDemo(print: (line: string) => void): Promise<boolean> {
  const fixture = createFixture()
  let good = true
  const check = (claim: string, holds: boolean) => {
    good &&= holds
    print(`  ${holds ? 'ok  ' : 'FAIL'} ${claim}`)
  }
  const refused = async (claim: string, code: string, work: () => unknown) => {
    try {
      await work()
      check(claim, false)
    } catch (error) {
      check(`${claim}: ${error instanceof Error ? error.message : 'unknown'}`, error instanceof Refusal && error.code === code)
    }
  }
  const trials = fixture.open({ limits: { maxConcurrent: 4, maxQueued: 1 } })
  const persisted = (held: Claim): TrialState => {
    const store = trials.open(held)
    try {
      return store.state()
    } finally {
      store.close()
    }
  }
  const show = (name: string, { records, writes, grants, calls }: TrialState) =>
    print(`  ${name}  ${KEY}=${JSON.stringify(records[KEY])} writes=${writes} calendar=${grants['calendar']} fake calls=${calls.length}`)

  try {
    const developer = fingerprintTree(readTree(fixture.worktrees.one))
    const [one, two] = [fixture.createRun(trials, 'one'), fixture.createRun(trials, 'two')]

    print('1. Two attempts from one worktree and one from another revision, at the same time')
    const [a, b, c] = await Promise.all([trials.start(one), trials.start(one), trials.start(two)])
    const [ia, ib, ic] = await Promise.all([a, b, c].map((attempt) => startInstance(trials, attempt)))
    if (!ia || !ib || !ic) throw new Error('three instances were started')
    for (const [name, { claim, setupMs }] of Object.entries({ A: a, B: b, C: c })) {
      print(`  ${name}  worktree=${claim.worktreeId.slice(0, 8)} commit=${claim.candidateCommit.slice(0, 8)} build=${claim.buildFingerprint.slice(0, 8)} fixture=${claim.fixtureFingerprint.slice(0, 8)} setup=${setupMs} ms`)
    }
    await Promise.all([ia, ib, ic].map((instance, index) => instance.perform({ do: 'write', key: KEY, value: `marker ${'ABC'[index]}` })))
    const neighbours = () => fingerprint([persisted(b.claim), persisted(c.claim)])
    await Promise.all([ib, ic].map((instance) => instance.perform({ do: 'call', service: 'calendar', operation: 'book' })))
    for (const [name, { claim }] of Object.entries({ A: a, B: b, C: c })) show(name, persisted(claim))
    check('the same key holds three different markers', new Set([a, b, c].map(({ claim }) => persisted(claim).records[KEY])).size === 3)
    const untouched = neighbours()

    print('\n2. Revoke a grant in A and restart it')
    await ia.perform({ do: 'revoke', grant: 'calendar' })
    await trials.stopProcesses(a.claim)
    const restarted = await startInstance(trials, a)
    const call = await restarted.perform({ do: 'call', service: 'calendar', operation: 'book' })
    show('A', call.state)
    check('A kept its marker and its revoked grant, and the fake service refused it', call.answer === null && call.state.records[KEY] === 'marker A')
    check('what the instance shows is what is stored', fingerprint(call.state) === fingerprint(persisted(a.claim)))
    check('B and C did not change', neighbours() === untouched)

    print('\n3. Claims that do not match')
    const writes = persisted(a.claim).writes
    await refused('A with the build of C', 'mismatched_claim', () => trials.open({ ...a.claim, buildFingerprint: c.claim.buildFingerprint }))
    check('no write happened', persisted(a.claim).writes === writes)

    print('\n4. Snapshot, restore and reset A')
    const saved = trials.snapshot(a.claim)
    await restarted.perform({ do: 'write', key: KEY, value: 'after the snapshot' })
    trials.restore(a.claim, saved)
    check('restored to the snapshot', fingerprint(persisted(a.claim)) === fingerprint(saved.state))
    await refused('the snapshot of A in C', 'incompatible_snapshot', () => trials.restore(c.claim, saved))
    writeFileSync(join(attemptPaths(a.folder).source, 'app.js'), 'edited in the trial')
    const resetStarted = performance.now()
    const fresh = await trials.reset(a.claim)
    print(`  reset took ${Math.round(performance.now() - resetStarted)} ms`)
    show('A', persisted(fresh))
    check('A is back at the baseline, with the pinned source', persisted(fresh).records[KEY] === 'baseline'
      && fingerprintTree(readTree(attemptPaths(a.folder).source)) === one.buildFingerprint)
    await refused('the claim from before the reset', 'stale_session', () => trials.open(a.claim))
    check('B and C did not change', neighbours() === untouched)

    print('\n5. A manager killed while its worker hangs')
    check('the manager was killed', await abandon(trials.root, one, 'hung-worker') === 'SIGKILL')
    print(`  left behind: ${JSON.stringify(trials.status())}`)
    const stranger = await trials.recover({ owner: 'ben', worktreeId: one.worktreeId })
    check(`another owner reclaims nothing: ${JSON.stringify(stranger)}`, stranger.reclaimed.length === 0)
    const report = await trials.recover(one)
    check(`the owner reclaims 1 and leaves 2 live: reclaimed=${report.reclaimed.length} live=${report.live} other owners or worktrees=${report.otherOwners}`, report.reclaimed.length === 1 && report.live === 2)
    check('B and C did not change', neighbours() === untouched)

    print('\n6. Queue')
    const d = await trials.start(one)
    const controller = new AbortController()
    const waiting = trials.start(one, { signal: controller.signal }).then(() => 'started', () => 'cancelled')
    await refused('a sixth attempt', 'queue_full', () => trials.start(one))
    controller.abort()
    check('the waiting attempt was cancelled', await waiting === 'cancelled')
    await Promise.all([fresh, b.claim, c.claim, d.claim].map((held) => trials.finish(held, 'passed')))

    print('\n7. What went wrong, told apart')
    const results = await Promise.all([
      runTrial(trials, one, [{ do: 'expect', key: KEY, value: 'not the baseline' }]),
      runTrial(trials, one, [{ do: 'fill-memory' }], { heapMiB: 32, timeoutMs: 30_000 }),
      runTrial(trials, one, [{ do: 'hang' }], { timeoutMs: 1_500 }),
      runTrial(trials, one, [{ do: 'exit' }]),
    ])
    for (const { evidence } of results) print(`  ${evidence.outcome.padEnd(17)} ${evidence.detail ?? ''}`)
    check('four different outcomes', new Set(results.map(({ evidence }) => evidence.outcome)).size === 4)

    print('\n8. Afterwards')
    const end = trials.status()
    print(`  ${JSON.stringify(end)}`)
    check('no attempt, folder or process is left', end.occupied === 0 && end.folders === 0 && end.runningProcesses === 0)
    check('the developer\'s worktree is unchanged, uncommitted work included', fingerprintTree(readTree(fixture.worktrees.one)) === developer)
    print(`  evidence kept: ${readdirSync(join(trials.root, 'evidence')).length} records, until ${results[0].evidence.expiresAt}`)
  } finally {
    await trials.dispose()
    fixture.remove()
  }
  return good
}
