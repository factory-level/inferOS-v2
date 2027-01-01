/** Invented receipts for one made-up draft bug. No repair, verifier, browser or client ran to produce them. */
import type { Observation, Receipt, RepairCase, Status } from './records.ts'

const hex = (digit: string, length = 40) => digit.repeat(length)
export const commits = {
  healthy: hex('a'), faulty: hex('b'), regression: hex('c'), first: hex('1'), second: hex('2'), third: hex('3'), merged: hex('d'),
}

/** Minutes after the synthetic case was confirmed. */
export const at = (minutes: number) => new Date(Date.UTC(2026, 11, 2, 9, minutes)).toISOString()

const saved: Observation = { visible: 'Site notes, second version', stored: 'Site notes, second version', revision: 2, writes: 1 }
const lost: Observation = { ...saved, stored: 'Site notes, first version' }
/** The page and the stored text look right. Only the revision and write count show that the repair saves twice. */
export const savedTwice: Observation = { ...saved, revision: 3, writes: 2 }
const retried: Observation = { visible: 'Saved', stored: 'Site notes, second version', revision: 2, writes: 0 }
const denied: Observation = { visible: 'You may not save this draft', stored: 'Site notes, first version', revision: 1, writes: 0 }

export const opened: RepairCase = {
  kind: 'case', source: 'synthetic', confirmation: 'confirmed',
  caseId: 'case-draft-1', runId: 'reproduce-1', jobId: 'job-1', linearId: 'FAC-572', rootReference: 'fixture-thread-1',
  baseCommit: commits.healthy, baseTree: hex('e'), candidateCommit: commits.faulty,
  testFingerprint: hex('7', 64), fixtureFingerprint: hex('8', 64),
  owner: 'draft-owner', scope: ['inferOS/apps/draft-screen'],
  symptom: 'The page shows the new text but a reload brings back the old text',
  steps: ['Open the site notes draft', 'Change the body and save', 'Reload and read the stored draft'],
  expected: saved, observed: lost,
  neighbors: [
    { id: 'retry-unchanged-save', kind: 'adjacent', expected: retried },
    { id: 'save-without-permission', kind: 'denied', expected: denied },
  ],
  requiredChecks: ['m0', 'm01'],
  limits: { attempts: 3, activeMs: 30 * 60_000, costUsd: 5 },
  confirmedAt: at(0), evidence: ['fixture://case-draft-1/reproduction'],
}

const repairer = { id: 'repair-agent', session: 'repair-session', worktree: 'repair-tree', role: 'repairer', access: 'edit' } as const
const verifier = { id: 'verify-agent', session: 'verify-session', worktree: 'verify-tree', role: 'verifier', access: 'read-only' } as const

const shared = (runId: string, start: number) => ({
  caseId: opened.caseId, runId, jobId: opened.jobId, baseCommit: opened.baseCommit, candidateCommit: opened.candidateCommit,
  testFingerprint: opened.testFingerprint, fixtureFingerprint: opened.fixtureFingerprint,
  startedAt: at(start), evidence: [`fixture://case-draft-1/${runId}`],
})

type Of<Kind extends Receipt['kind']> = Extract<Receipt, { kind: Kind }>
type Observed = Extract<Of<'verification'>['outcome'], { status: 'observed' }>
type Candidate = Extract<Of<'fix'>['outcome'], { status: 'candidate' }>

export const before: Of<'before-test'> = {
  kind: 'before-test', ...shared('before-1', 1), finishedAt: at(2), costUsd: 0.1, actor: repairer,
  regressionCommit: commits.regression, parentCommit: commits.faulty, testPaths: ['inferOS/apps/draft-screen/reload.test.ts'],
  outcome: { status: 'observed', observed: lost },
}

export const start = (runId: string, minute: number): Of<'fix-start'> =>
  ({ kind: 'fix-start', ...shared(runId, minute), actor: repairer })

export const fix = (runId: string, minute: number, repairCommit: string, parentCommit: string, change: Partial<Candidate> = {}): Of<'fix'> => ({
  kind: 'fix', ...shared(runId, minute), finishedAt: at(minute + 2), costUsd: 0.5, actor: repairer,
  outcome: {
    status: 'candidate', repairCommit, repairTree: hex('f'), parentCommit,
    changedPaths: ['inferOS/apps/draft-screen/server.ts'], boundary: 'clear',
    summary: 'Store the submitted body once',
    cause: {
      transition: 'Saving moved to saved while the store still held the previous body',
      explanation: 'The save handler wrote the body it had loaded and not the body it was given',
      ruledOut: ['The reload did not read a cached page. An independent read returned the old text'],
    },
    rollback: 'Revert the repair commit. Drafts already stored with old text stay as they are',
    ...change,
  },
})

export const verified: Observed = {
  status: 'observed', clean: true, runner: 'Synthetic runner, no browser', candidate: lost, control: saved, repair: [saved, saved],
  neighbors: [{ id: 'retry-unchanged-save', observed: retried }, { id: 'save-without-permission', observed: denied }],
  checks: [{ name: 'm0', result: 'passed' }, { name: 'm01', result: 'passed' }, { name: 'timing', result: 'unavailable' }],
  changedPaths: ['inferOS/apps/draft-screen/server.ts'], boundary: 'clear',
}

export const verify = (runId: string, minute: number, repairCommit: string, outcome: Of<'verification'>['outcome'] = verified): Of<'verification'> => ({
  kind: 'verification', ...shared(runId, minute), finishedAt: at(minute + 1), costUsd: 0.2, actor: verifier, repairCommit, outcome,
})

export const postMerge = (runId: string, minute: number, observed: Observation = saved): Of<'post-merge'> => ({
  kind: 'post-merge', ...shared(runId, minute), finishedAt: at(minute + 1), costUsd: null,
  actor: { ...verifier, session: 'merge-session', worktree: 'merge-tree' },
  repairCommit: commits.second, mergedCommit: commits.merged, mergedAt: at(minute), mergeReference: 'fixture-merge-1',
  outcome: {
    status: 'observed', clean: true, runner: verified.runner, merged: [observed, observed],
    neighbors: verified.neighbors, checks: verified.checks,
  },
})

const firstTry = [opened, before, start('fix-1', 3), fix('fix-1', 3, commits.first, commits.regression)]
const incomplete = [...firstTry, verify('verify-1', 6, commits.first, { ...verified, repair: [savedTwice, savedTwice] })]
const secondTry = [...incomplete, start('fix-2', 8), fix('fix-2', 8, commits.second, commits.first)]
const corrected = [...secondTry, verify('verify-2', 11, commits.second)]

/** Three repairs that each leave a different failure, then a request for a fourth. */
const exhausted = [
  ...secondTry, verify('verify-2', 11, commits.second, { ...verified, repair: [lost, lost] }),
  start('fix-3', 13), fix('fix-3', 13, commits.third, commits.second),
  verify('verify-3', 16, commits.third, { ...verified, repair: [{ ...saved, visible: 'No answer' }, saved] }),
  start('fix-4', 18),
]

const requirement = { changedPaths: ['inferOS/docs/requirements/save-draft.json'], boundary: 'protected' } as const

export type Scene = {
  shows: string
  records: readonly Receipt[]
  now: string
  head?: string
  /** Written by hand, never derived from the judge. */
  status: Status
  /** The refusal of the last record, if the ledger must refuse it. */
  refused?: string
}

export const sceneNames = ['incomplete', 'corrected', 'merged', 'recurrence', 'exhausted', 'protected', 'stale', 'unavailable'] as const
export type SceneName = (typeof sceneNames)[number]

export const scenes: Record<SceneName, Scene> = {
  incomplete: { shows: 'The verifier catches a repair that saves twice', records: incomplete, now: at(20), status: 'awaiting-fix' },
  corrected: { shows: 'A second repair passes on the same budget', records: corrected, now: at(20), head: commits.second, status: 'verified' },
  merged: { shows: 'The merged revision passes the same case', records: [...corrected, postMerge('merge-1', 30)], now: at(40), status: 'closed' },
  recurrence: {
    shows: 'The failure returns after the merge and reopens the case', now: at(60), status: 'reopened',
    records: [...corrected, postMerge('merge-1', 30), postMerge('merge-2', 50, lost)],
  },
  exhausted: { shows: 'A fourth attempt is refused', records: exhausted, now: at(20), status: 'paused', refused: 'budget-attempts' },
  protected: {
    shows: 'A repair that edits a requirement waits for the maintainer', now: at(20), status: 'needs-review',
    records: [opened, before, start('fix-1', 3),
      fix('fix-1', 3, commits.first, commits.regression, { ...requirement, changedPaths: [...requirement.changedPaths] }),
      verify('verify-1', 6, commits.first, { ...verified, ...requirement, changedPaths: [...requirement.changedPaths] })],
  },
  stale: { shows: 'A new commit makes the proof stale', records: corrected, now: at(20), head: commits.third, status: 'awaiting-verification' },
  unavailable: {
    shows: 'A verifier that could not run is not a pass', now: at(20), status: 'awaiting-verification',
    records: [...secondTry, verify('verify-2', 11, commits.second, { status: 'unavailable', reason: 'The browser did not start' })],
  },
}
