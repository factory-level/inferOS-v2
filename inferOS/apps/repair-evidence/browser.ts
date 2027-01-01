/**
 * Turns finished Workshop journeys into one verification receipt. It reads files and Git, and starts no
 * browser. The results are not signed, so this shows what they say and never who wrote them.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { FIXTURE, JOURNEY_IDS, MAP_VERSION, STEP } from '../workshop-journey/feature-map.ts'
import { digestOf, planOf } from '../workshop-journey/run.ts'
import { receipt, type BeforeTest, type Fix, type Observation, type RepairCase, type Verification } from './records.ts'

/** Why no receipt was made. The message never repeats what was supplied. */
export class NoReceipt extends Error {}

export type Folders = { faulty: string; healthy: string; repair: readonly string[] }
export type Claims = {
  runId: string
  costUsd: number | null
  actor: { id: string; session: string; worktree: string }
  checks: readonly { name: string; result: 'passed' | 'failed' | 'unavailable' }[]
}

const DRIVER = 'inferOS/apps/workshop-journey'
const PROTECTED_FILES = join(import.meta.dirname, '../../tooling/protected-files/cli.ts')

/** Receipts refuse the word password in any text, so the step about it gets other words. */
const REFUSED_SIGN_IN = 'The sign-in was refused'
const saved: Observation = { visible: FIXTURE.after.shown, stored: 'after', revision: 3, writes: FIXTURE.expectedWrites }

/** What a case must pin and expect to be judged by this browser test. Its own failure is not in here. */
export const browserCase = (): Pick<RepairCase, 'testFingerprint' | 'fixtureFingerprint' | 'expected' | 'neighbors'> => ({
  testFingerprint: planOf().digest,
  fixtureFingerprint: digestOf(FIXTURE),
  expected: saved,
  neighbors: [
    { id: 'reconnect', kind: 'adjacent', expected: { ...saved, writes: 0 } },
    { id: 'refused-sign-in', kind: 'denied', expected: { visible: REFUSED_SIGN_IN, stored: 'before', revision: 2, writes: 0 } },
  ],
})

const commit = z.string().regex(/^[0-9a-f]{40}$/)
const stored = z.object({ value: z.enum(['before', 'after', 'other']), head: commit, revisions: z.int().nonnegative() })
const resultFile = z.object({
  status: z.enum(['passed', 'failed', 'incomplete']),
  surface: z.enum(['workshop', 'stand-in']),
  attemptId: z.string(),
  faultNoticed: z.boolean().optional(),
  startedAt: z.iso.datetime(), finishedAt: z.iso.datetime(),
  build: z.enum(['launched', 'claimed']),
  instance: z.object({ workspace: z.string(), candidateCommit: commit }),
  browser: z.string().regex(/^[\d.]{1,20}$/).optional(),
  steps: z.array(z.object({ journey: z.enum(JOURNEY_IDS), step: z.string(), outcome: z.enum(['passed', 'failed', 'incomplete']) })),
  before: stored.optional(), after: stored.optional(), writes: z.int().nonnegative().optional(),
  secondInstance: z.enum(['unchanged', 'changed', 'not checked']),
  blockedOrigins: z.array(z.string()),
})
const planFile = z.object({
  attemptId: z.string(), fault: z.string(), surface: z.string(), digest: z.string(),
  mapVersion: z.unknown(), controls: z.unknown(), journeys: z.unknown(), fixture: z.unknown(),
})
type Result = z.infer<typeof resultFile>
type Run = { name: string; result: Result; sha256: string }

function readRun(name: string, folder: string, expected: string): Run {
  const load = () => {
    const text = readFileSync(join(folder, 'result.json'), 'utf8')
    const { digest, attemptId, fault, surface, ...plan } = planFile.parse(JSON.parse(readFileSync(join(folder, 'plan.json'), 'utf8')))
    const result = resultFile.parse(JSON.parse(text))
    return { digest, attemptId, fault, surface, plan, result, sha256: createHash('sha256').update(text).digest('hex') }
  }
  let files: ReturnType<typeof load>
  try { files = load() } catch { throw new NoReceipt(`The ${name} run's plan.json or result.json is not usable.`) }
  const { digest, attemptId, fault, surface, plan, result, sha256 } = files
  const refuse = (why: string) => { throw new NoReceipt(`The ${name} run ${why}.`) }
  if (attemptId !== result.attemptId) refuse('has a plan and a result from different runs')
  if (digest !== digestOf(plan)) refuse('has a plan that does not match its digest')
  if (digest !== planOf().digest) refuse('used another version of the browser test')
  if (surface !== 'workshop' || result.surface !== 'workshop') refuse('used stand-in pages')
  // A fault that the browser adds says nothing about the build.
  if (fault !== 'none' || result.faultNoticed !== undefined) refuse('has a planted fault')
  if (result.instance.candidateCommit !== expected) refuse('tested another commit')
  return { name, result, sha256 }
}

/** What one run saw, from its steps and the separate reads. Its own `status` alone never counts as a pass. */
function observe({ status, steps, before, after, writes, blockedOrigins, secondInstance }: Result) {
  if (status === 'incomplete' || before === undefined || after === undefined || writes === undefined) return undefined
  const passed = (name: string) => steps.some(({ step, outcome }) => step === name && outcome === 'passed')
  const stopped = steps.find(({ outcome }) => outcome !== 'passed')
  const finished = JOURNEY_IDS.every((id) => steps.some(({ journey }) => journey === id)) && passed(STEP.reloaded) && passed(STEP.noFurtherRevision)
  const visible = stopped ? `Stopped at ${stopped.journey}: ${stopped.step === STEP.wrongPassword ? 'see a sign-in refused' : stopped.step}`
    : blockedOrigins.length > 0 ? 'The page tried to reach another origin'
      : secondInstance === 'changed' ? 'The second instance changed'
        : status === 'passed' && finished ? FIXTURE.after.shown : 'The journey did not finish'
  const now = { stored: after.value, revision: after.revisions }
  // The one new revision follows the old head, or there is none. Either way the refused sign-in wrote nothing.
  const untouched = passed(STEP.oneRevision) || after.head === before.head
  return {
    observed: { visible, ...now, writes },
    neighbors: [
      ...(passed(STEP.noFurtherRevision) ? [{ id: 'reconnect', observed: { visible: FIXTURE.after.shown, ...now, writes: 0 } }] : []),
      ...(passed(STEP.wrongPassword) && untouched
        ? [{ id: 'refused-sign-in', observed: { visible: REFUSED_SIGN_IN, stored: before.value, revision: before.revisions, writes: 0 } }] : []),
    ],
  }
}

/** Checks the commits against Git, so that a receipt cannot name its own list of changed files. */
function readChange(root: string, opened: RepairCase, regression: string, repair: string, repairTree: string) {
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()
    } catch {
      throw new NoReceipt('Git does not know one of the commits, or it does not hold the browser test.')
    }
  }
  const builds = [opened.baseCommit, opened.candidateCommit, repair]
  if (git('rev-parse', `${opened.baseCommit}^{tree}`) !== opened.baseTree || git('rev-parse', `${repair}^{tree}`) !== repairTree) {
    throw new NoReceipt('A recorded tree is not the one that Git has for its commit.')
  }
  if (git('merge-base', regression, repair) !== regression) throw new NoReceipt('The repair is not built on the failing test.')
  // Each build is driven by the test in its own worktree, so a changed test would judge itself.
  if (new Set(builds.map((build) => git('rev-parse', `${build}:${DRIVER}`))).size > 1) {
    throw new NoReceipt('The browser test differs between the faulty, healthy and repaired commits.')
  }
  const changedPaths = git('diff', '--name-only', '--no-renames', '-z', regression, repair).split('\0').filter((path) => path !== '')
  const { status } = spawnSync(process.execPath,
    [PROTECTED_FILES, '--repository', root, '--base', regression, '--head', repair], { stdio: 'ignore' })
  return { changedPaths, boundary: status === 0 ? 'clear' as const : status === 1 ? 'protected' as const : 'unavailable' as const }
}

/** `before` and `fix` are the latest ones in the ledger. Throws `NoReceipt` when the runs cannot be compared at all. */
export function verificationFrom(
  root: string, opened: RepairCase, before: BeforeTest, fix: Fix, folders: Folders, { actor, checks, ...claims }: Claims,
): Verification {
  if (fix.outcome.status !== 'candidate') throw new NoReceipt('The ledger has no repair to verify.')
  const { testFingerprint, fixtureFingerprint } = browserCase()
  if (opened.testFingerprint !== testFingerprint || opened.fixtureFingerprint !== fixtureFingerprint) {
    throw new NoReceipt('The case is about another test or fixture than this browser test.')
  }
  const { repairCommit, repairTree } = fix.outcome
  const { caseId, jobId, baseCommit, candidateCommit } = opened
  if (folders.repair.length < 2) throw new NoReceipt('Run the repaired build at least twice.')

  const faulty = readRun('faulty', folders.faulty, candidateCommit)
  const healthy = readRun('healthy', folders.healthy, baseCommit)
  const repairs = folders.repair.map((folder) => readRun('repaired', folder, repairCommit))
  const runs = [faulty, healthy, ...repairs]
  for (const key of [({ result }: Run) => result.attemptId, ({ result }: Run) => result.instance.workspace]) {
    if (new Set(runs.map(key)).size < runs.length) throw new NoReceipt('Every folder needs its own run in its own workspace.')
  }
  const change = readChange(root, opened, before.regressionCommit, repairCommit, repairTree)

  const seen = (run: Run) => observe(run.result)
  const [candidate, control, ...replays] = [seen(faulty), seen(healthy), ...repairs.map(seen)]
  const observed = replays.filter((replay) => replay !== undefined)
  const silent = runs.find((run) => seen(run) === undefined)
  const browsers = [...new Set(runs.flatMap(({ result }) => result.browser ?? []))]
  const times = (key: 'startedAt' | 'finishedAt') => runs.map(({ result }) => result[key]).toSorted((a, b) => Date.parse(a) - Date.parse(b))

  const value = receipt.parse({
    kind: 'verification', caseId, jobId, baseCommit, candidateCommit, testFingerprint, fixtureFingerprint, repairCommit, ...claims,
    actor: { ...actor, role: 'verifier', access: 'read-only' },
    startedAt: times('startedAt').at(0), finishedAt: times('finishedAt').at(-1),
    evidence: runs.map(({ sha256 }) => `evidence://workshop-journey/${sha256}`),
    outcome: silent || !candidate || !control
      ? { status: 'unavailable', reason: `The ${silent?.name} run reached no verdict` }
      : {
          status: 'observed', clean: runs.every(({ result }) => result.build === 'launched'),
          runner: `Workshop journey ${MAP_VERSION} in Chromium ${browsers.join(', ') || 'of an unknown version'}`,
          candidate: candidate.observed, control: control.observed, repair: observed.map((replay) => replay.observed),
          neighbors: observed.flatMap((replay) => replay.neighbors), checks, ...change,
        },
  })
  if (value.kind !== 'verification') throw new Error('not a verification')
  return value
}
