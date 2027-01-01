/** One made-up filing from the source post to the merged revision. Every service, build, repair and browser run is a stand-in. */
import { join } from 'node:path'
import { commits, postMerge, scenes, at } from '../repair-evidence/examples.ts'
import { openLedger } from '../repair-evidence/ledger.ts'
import type { Receipt as Evidence } from '../repair-evidence/records.ts'
import { dispatchCase } from './dispatch.ts'
import { example, fakeServices, fakeThread, pin, readCalls, type Example } from './examples.ts'
import { followUp, type FollowUpThread } from './followup.ts'
import { openJournal } from './journal.ts'
import type { HostManifest } from './schema.ts'

/** A filing on the day and the builds that the evidence examples are about. */
export function filing(name = 'regression', number = 1): Example {
  const { manifest, replay, ...source } = example(name, number)
  const pins = { baseCommit: commits.healthy, candidateCommit: commits.faulty }
  for (const run of replay.attempts) run.testedCommit = pins.candidateCommit
  replay.base.testedCommit = pins.baseCommit
  return { ...source, replay, manifest: { ...manifest, ...pins, issuedAt: '2026-12-02T08:00:00Z', expiresAt: '2026-12-02T20:00:00Z' } }
}

/** The made-up evidence, restated for the job that the dispatcher queued. */
export function asEvidence(record: Evidence, manifest: HostManifest, jobId: string): Evidence {
  const { caseId, linearId, root, baseCommit, candidateCommit, candidateOwner: owner, scope } = manifest
  const ids = {
    caseId, jobId, baseCommit, candidateCommit,
    testFingerprint: manifest.testFingerprint.replace('sha256:', ''), fixtureFingerprint: manifest.fixtureFingerprint.replace('sha256:', ''),
  }
  if (record.kind === 'case') return { ...record, ...ids, linearId, owner, scope, rootReference: `${root.workspaceId}-${root.channelId}-${root.rootTs}` }
  return record.kind === 'before-test' ? { ...record, ...ids, parentCommit: candidateCommit } : { ...record, ...ids }
}

type Counts = { jobs: number; posts: number }
type Step = { name: string; expected: [outcome: string, jobs: number, posts: number]; run: () => Promise<string> }

/** Every step opens the journal and the ledger again, as after a restart. */
export async function rehearseCase(folder: string) {
  const calls = join(folder, 'services.jsonl')
  const source = filing()
  const thread = fakeThread(calls)
  const corrected = scenes.corrected.records
  const count = (): Counts => {
    const kinds = readCalls(calls).map(({ kind }) => kind)
    return { jobs: kinds.filter((kind) => kind === 'job').length, posts: kinds.filter((kind) => kind === 'status').length }
  }

  async function withJournal<T>(work: (journal: NonNullable<ReturnType<typeof openJournal>>) => Promise<T>) {
    const journal = openJournal(join(folder, 'journal.sqlite'))
    if (!journal) throw new Error('the journal is in use')
    try { return await work(journal) } finally { journal.close() }
  }
  const file = () => withJournal(async (journal) => {
    const result = await dispatchCase(journal, pin(source.manifest), source.event, fakeServices(calls, source), () => new Date(at(0)))
    return result.status === 'complete' ? `${result.delivery} ${result.receipt.outcome}` : result.status
  })
  const record = async (records: readonly Evidence[], minute: number) => {
    const ledger = openLedger(join(folder, 'ledger.sqlite'))
    try {
      const answers = records.map((item) => ledger.append(asEvidence(item, source.manifest, 'job-1'), new Date(at(minute))).status)
      return answers.every((answer) => answer === 'recorded') ? 'recorded' : 'refused'
    } finally { ledger.close() }
  }
  const report = (minute: number, head: string, change: Partial<FollowUpThread> = {}) => withJournal(async (journal) => {
    const ledger = openLedger(join(folder, 'ledger.sqlite'))
    try {
      const result = await followUp({ journal, ledger, pinned: pin(source.manifest), head, thread: { ...thread, ...change }, now: () => new Date(at(minute)) })
      return result.status === 'complete' ? `${result.delivery} ${result.receipt.stage}` : result.status === 'pending' ? `pending ${result.reason}` : result.status
    } finally { ledger.close() }
  })
  const loseAnswer = async (...input: Parameters<FollowUpThread['send']>) => {
    await thread.send(...input)
    throw new Error('connection lost')
  }

  const incomplete = scenes.incomplete.records
  const steps: Step[] = [
    { name: 'the filing reaches the dispatcher', expected: ['first queued', 1, 1], run: file },
    { name: 'the same filing again', expected: ['repeat queued', 0, 0], run: file },
    { name: 'a first repair that saves twice is checked', expected: ['recorded', 0, 0], run: () => record(incomplete, 7) },
    { name: 'a follow-up is asked for too early', expected: ['pending no-result', 0, 0], run: () => report(7, commits.first) },
    { name: 'a second repair passes a separate check', expected: ['recorded', 0, 0], run: () => record(corrected.slice(incomplete.length), 12) },
    { name: 'the pull request has another commit', expected: ['pending no-result', 0, 0], run: () => report(13, commits.third) },
    { name: 'the post arrives, but its answer is lost', expected: ['pending status-uncertain', 0, 1], run: () => report(13, commits.second, { send: loseAnswer }) },
    { name: 'the follow-up again, after a restart', expected: ['resumed verified', 0, 0], run: () => report(15, commits.second) },
    { name: 'the same follow-up once more', expected: ['repeat verified', 0, 0], run: () => report(16, commits.second) },
    { name: 'the merged revision passes the same case', expected: ['recorded', 0, 0], run: () => record([postMerge('merge-1', 30)], 31) },
    { name: 'its own follow-up', expected: ['first closed', 0, 1], run: () => report(32, commits.second) },
    { name: 'the filing once more, after the merge', expected: ['repeat queued', 0, 0], run: file },
  ]
  const results = []
  for (const { name, expected: [expected, jobs, posts], run } of steps) {
    const before = count()
    const outcome = await run()
    const after = count()
    const [newJobs, newPosts] = [after.jobs - before.jobs, after.posts - before.posts]
    results.push({ name, outcome, newJobs, newPosts, matches: outcome === expected && newJobs === jobs && newPosts === posts })
  }
  return results
}
