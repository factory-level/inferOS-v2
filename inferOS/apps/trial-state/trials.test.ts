import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { abandon, createFixture, KEY } from './fixture.ts'
import { fingerprint, fingerprintTree, readTree, type Claim } from './identity.ts'
import { attemptPaths, openTrials, type Trials } from './trials.ts'

let fixture: ReturnType<typeof createFixture>
let trials: Trials
beforeEach(() => {
  fixture = createFixture()
  trials = fixture.open({ limits: { maxConcurrent: 3, maxQueued: 1 } })
})
afterEach(() => {
  trials.shutdown()
  fixture.remove()
})

const stateOf = (held: Claim) => {
  const store = trials.open(held)
  try {
    return store.state()
  } finally {
    store.close()
  }
}
const put = (held: Claim, value: string) => {
  const store = trials.open(held)
  try {
    store.write(KEY, value)
  } finally {
    store.close()
  }
}
const refusal = (code: string) => expect.objectContaining({ code })

it('keeps two attempts of one worktree and one of another apart under the same key', async () => {
  const [one, two] = [fixture.createRun(trials), fixture.createRun(trials, 'two')]
  const [a, b, c] = await Promise.all([trials.start(one), trials.start(one), trials.start(two)])
  put(a.claim, 'from a')
  put(a.claim, 'from a again')
  put(b.claim, 'from b')
  expect([a, b, c].map(({ claim }) => [stateOf(claim).records[KEY], stateOf(claim).writes]))
    .toEqual([['from a again', 2], ['from b', 1], ['baseline', 0]])
  expect(a.claim.worktreeId).toBe(b.claim.worktreeId)
  expect(c.claim.worktreeId).not.toBe(a.claim.worktreeId)
  expect(c.claim.buildFingerprint).not.toBe(a.claim.buildFingerprint)
  expect(c.claim.fixtureFingerprint).toBe(a.claim.fixtureFingerprint)
  expect(readFileSync(join(attemptPaths(c.folder).source, 'app.js'), 'utf8')).toContain("'two'")
})

it('refuses a claim with any field changed, without a write', async () => {
  const [a, b] = await Promise.all([trials.start(fixture.createRun(trials)), trials.start(fixture.createRun(trials, 'two'))])
  const before = stateOf(a.claim)
  for (const key of ['runId', 'worktreeId', 'candidateCommit', 'buildFingerprint', 'sessionId'] as const) {
    expect(() => put({ ...a.claim, [key]: b.claim[key] }, 'wrong')).toThrow(refusal(key === 'sessionId' ? 'stale_session' : 'mismatched_claim'))
  }
  expect(() => put({ ...a.claim, owner: 'ben' }, 'wrong')).toThrow('differs in owner')
  expect(() => put({ ...a.claim, attemptId: b.claim.attemptId }, 'wrong')).toThrow(refusal('mismatched_claim'))
  expect(stateOf(a.claim)).toEqual(before)
  await expect(trials.start({ ...fixture.createRun(trials), owner: 'ben' })).rejects.toThrow(refusal('mismatched_claim'))
})

it('resets one attempt to the baseline and leaves the neighbours, the pinned build and the worktree alone', async () => {
  const run = fixture.createRun(trials)
  const [a, b] = await Promise.all([trials.start(run), trials.start(run)])
  const fresh = stateOf(a.claim)
  put(b.claim, 'from b')
  const neighbour = stateOf(b.claim)
  const worktree = fingerprintTree(readTree(fixture.worktrees.one))
  const stale = trials.open(a.claim)
  stale.write(KEY, 'changed')
  stale.revoke('calendar')
  const paths = attemptPaths(a.folder)
  writeFileSync(join(paths.source, 'app.js'), 'edited')
  writeFileSync(join(paths.browserProfile, 'Cookies'), 'synthetic')

  const next = await trials.reset(a.claim)
  expect(stateOf(next)).toEqual(fresh)
  expect(readFileSync(join(paths.source, 'app.js'), 'utf8')).toContain("'one'")
  expect(readdirSync(paths.browserProfile)).toEqual([])
  // Both a new use of the old claim and a connection left open from before.
  expect(() => trials.open(a.claim)).toThrow(refusal('stale_session'))
  expect(() => stale.write(KEY, 'late')).toThrow(refusal('stale_session'))
  stale.close()
  expect(stateOf(next)).toEqual(fresh)
  expect(stateOf(b.claim)).toEqual(neighbour)
  expect(fingerprintTree(readTree(fixture.worktrees.one))).toBe(worktree)
})

it('restores a snapshot, and refuses one that was changed or belongs to another run', async () => {
  const [a, b] = await Promise.all([trials.start(fixture.createRun(trials)), trials.start(fixture.createRun(trials, 'two'))])
  put(a.claim, 'saved')
  const saved = trials.snapshot(a.claim)
  put(a.claim, 'later')
  trials.restore(a.claim, JSON.parse(JSON.stringify(saved)))
  expect(stateOf(a.claim)).toEqual(saved.state)

  const before = stateOf(b.claim)
  expect(() => trials.restore(b.claim, saved)).toThrow(/incompatible_snapshot: differs in runId, worktreeId, candidateCommit, buildFingerprint/)
  const altered = { ...saved, state: { ...saved.state, writes: 9 } }
  expect(() => trials.restore(a.claim, altered)).toThrow('its content was changed')
  expect(() => trials.restore(a.claim, { ...saved, schemaVersion: 2 })).toThrow('unknown version or shape')
  expect(stateOf(b.claim)).toEqual(before)
  expect(stateOf(a.claim)).toEqual(saved.state)
})

it('pins the build, so a rebuild in the worktree changes nothing and a changed pin is refused', async () => {
  const run = fixture.createRun(trials)
  writeFileSync(join(fixture.worktrees.one, 'dist', 'app.js'), 'rebuilt')
  const a = await trials.start(run)
  expect(readFileSync(join(attemptPaths(a.folder).source, 'app.js'), 'utf8')).toContain("'one'")
  writeFileSync(join(trials.root, 'builds', run.buildFingerprint, 'app.js'), 'tampered')
  await expect(trials.start(run)).rejects.toThrow(refusal('build_mismatch'))
  const fixtureFile = join(trials.root, 'baselines', `${run.fixtureFingerprint}.json`)
  chmodSync(fixtureFile, 0o600)
  writeFileSync(fixtureFile, readFileSync(fixtureFile, 'utf8').replace('"baseline"', '"other"'))
  const second = fixture.createRun(trials, 'two')
  await expect(trials.start(second)).rejects.toThrow(refusal('baseline_mismatch'))
  expect(trials.status()).toMatchObject({ occupied: 1, folders: 1 })
})

it('queues over the limit, refuses over the queue and lets a waiting attempt be cancelled', async () => {
  const run = fixture.createRun(trials)
  const active = await Promise.all([trials.start(run), trials.start(run), trials.start(run)])
  const controller = new AbortController()
  const cancelled = trials.start(run, { signal: controller.signal })
  const outcome = expect(cancelled).rejects.toThrow('aborted')
  expect(trials.status()).toMatchObject({ queued: 1, occupied: 3 })
  await expect(trials.start(run)).rejects.toThrow(refusal('queue_full'))
  controller.abort()
  await outcome
  const next = trials.start(run)
  const [first] = active
  if (first === undefined) throw new Error('three attempts were started')
  await trials.finish(first.claim, 'passed')
  expect((await next).queuedMs).toBeGreaterThan(0)
  expect(trials.status()).toMatchObject({ queued: 0, occupied: 3, folders: 3 })
  expect(trials.status().outcomes).toContain('cancelled')
})

it('stops at the attempt and time budgets of the run, in the queue too', async () => {
  const few = fixture.createRun(trials, 'one', { maxAttempts: 1, maxMs: 60_000 })
  await trials.start(few)
  await expect(trials.start(few)).rejects.toThrow(refusal('budget_exhausted'))
  const long = fixture.createRun(trials)
  await Promise.all([trials.start(long), trials.start(long)])
  let time = Date.now()
  const clocked = fixture.open({ now: () => time, onStep: () => { time += 1_000 } })
  const short = fixture.createRun(clocked, 'two', { maxAttempts: 5, maxMs: 500 })
  await expect(clocked.start(short)).rejects.toThrow('ran out of time in the queue')
  await expect(clocked.start(short)).rejects.toThrow('the run is out of time')
  clocked.shutdown()
  expect(trials.status()).toMatchObject({ queued: 0, occupied: 3 })
})

it('tells a full disk from a broken setup, and cleans up after both and after a cancelled setup', async () => {
  const run = fixture.createRun(trials)
  const failAt = (step: string, error: Error) => fixture.open({ onStep: (name) => { if (name === step) throw error } })
  const full = failAt('seed', Object.assign(new Error('no space left'), { code: 'ENOSPC' }))
  await expect(full.start(run)).rejects.toThrow('no space left')
  const broken = failAt('activate', new Error('broken'))
  await expect(broken.start(run)).rejects.toThrow('broken')
  const controller = new AbortController()
  const cancelling = fixture.open({ onStep: (name) => { if (name === 'seed') controller.abort() } })
  await expect(cancelling.start(run, { signal: controller.signal })).rejects.toThrow('aborted')
  for (const manager of [full, broken, cancelling]) manager.shutdown()
  expect(trials.status()).toMatchObject({ occupied: 0, folders: 0, outcomes: ['resource_failure', 'setup_failed', 'cancelled'] })
})

it('keeps evidence without record values, and only until it expires', async () => {
  const a = await trials.start(fixture.createRun(trials), { scenario: ['x'] })
  put(a.claim, 'PRIVATE-MARKER')
  writeFileSync(join(attemptPaths(a.folder).source, 'app.js'), 'edited')
  writeFileSync(join(attemptPaths(a.folder).logs, 'server.log'), 'PRIVATE-LOG')
  const state = fingerprint(stateOf(a.claim))
  const kept = await trials.finish(a.claim, 'passed')
  expect(kept).toMatchObject({ outcome: 'passed', stateFingerprint: state, sourceEdited: true, writes: 1, scenarioFingerprint: fingerprint(['x']) })
  expect(kept.logs).toEqual([expect.objectContaining({ bytes: 11 })])
  const text = readFileSync(join(trials.root, 'evidence', `${a.claim.attemptId}.json`), 'utf8')
  expect(text).not.toMatch(/PRIVATE|\/tmp|sessionId/)
  expect(trials.pruneEvidence()).toBe(0)
  const later = fixture.open({ now: () => Date.parse(kept.expiresAt) })
  expect(later.pruneEvidence()).toBe(1)
  later.shutdown()
  await expect(trials.finish(a.claim, 'passed')).rejects.toThrow(refusal('not_active'))
})

it('holds, rather than deletes, a folder that is not provably its own', async () => {
  const a = await trials.start(fixture.createRun(trials))
  const elsewhere = join(fixture.folder, 'elsewhere')
  renameSync(a.folder, elsewhere)
  symlinkSync(elsewhere, a.folder)
  await expect(trials.finish(a.claim, 'passed')).rejects.toThrow(refusal('cleanup_held'))
  expect(existsSync(join(elsewhere, 'owner.json'))).toBe(true)
  expect(trials.status()).toMatchObject({ occupied: 1 })
})

it('refuses a folder it did not create, a build with links and a root inside the build', () => {
  expect(() => fixture.open({ limits: { maxConcurrent: 9, maxQueued: 1 } })).toThrow(refusal('limits_mismatch'))
  const before = readdirSync(fixture.worktrees.one)
  expect(() => openTrials(fixture.worktrees.one)).toThrow(refusal('not_a_trial_root'))
  expect(readdirSync(fixture.worktrees.one)).toEqual(before)
  symlinkSync('/etc/hostname', join(fixture.worktrees.one, 'dist', 'link'))
  expect(() => fixture.createRun(trials)).toThrow(refusal('unsafe_build'))
  expect(() => trials.createRun({
    worktree: fixture.worktrees.two, candidateCommit: '2'.repeat(40), buildFolder: fixture.folder, owner: 'ada', workspace: 'garden',
    baseline: fixture.baseline, budget: { maxAttempts: 1, maxMs: 1_000 },
  })).toThrow('the build folder holds the trial root')
})

it.each(['queued', 'own', 'copy', 'seed', 'activate', 'close', 'remove', 'hung-worker'])(
  'recovers from a manager killed at %s, for its owner only', async (point) => {
    const run = fixture.createRun(trials)
    const neighbour = await trials.start(run)
    put(neighbour.claim, 'still here')
    const before = stateOf(neighbour.claim)
    const strangers = join(trials.root, 'attempts', 'not-ours')
    mkdirSync(strangers)
    expect(await abandon(fixture.root, run, point)).toBe('SIGKILL')
    expect(trials.status().runningProcesses).toBe(['close', 'hung-worker'].includes(point) ? 1 : 0)

    expect(await trials.recover({ owner: 'ben', worktreeId: run.worktreeId })).toMatchObject({ reclaimed: [], otherOwners: 2 })
    expect(await trials.recover(run)).toMatchObject({ reclaimed: [expect.any(String)], held: [], live: 1 })
    expect(trials.status()).toMatchObject({ occupied: 1, closed: 1, runningProcesses: 0 })
    expect(readdirSync(join(trials.root, 'attempts')).toSorted()).toEqual([neighbour.claim.attemptId, 'not-ours'].toSorted())
    expect(stateOf(neighbour.claim)).toEqual(before)
  }, 60_000)
