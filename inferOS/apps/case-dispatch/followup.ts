/** Takes the proof about one queued repair back to its source post, once per stage and revision. */
import { isDeepStrictEqual } from 'node:util'
import { renderHandoff } from '../repair-evidence/handoff.ts'
import { assess, view } from '../repair-evidence/judge.ts'
import type { openLedger } from '../repair-evidence/ledger.ts'
import type { RepairCase } from '../repair-evidence/records.ts'
import { admit, ask, caseKey, digestPins, pending, refused, writeOnce, type Outbox, type Pending, type PinnedManifest } from './dispatch.ts'
import type { Journal } from './journal.ts'
import { caseState, followUpReceipt, isPostable, posted, type FollowUpReceipt, type HostManifest, type Receipt, type ThreadStatus } from './schema.ts'

/** The source thread. `read` returns the `{ root, text }` that the thread shows now, not what was sent. */
export interface FollowUpThread extends Outbox<ThreadStatus> {
  read(reference: string): Promise<unknown>
}

export type FollowUpInput = {
  journal: Journal
  /** The ledger and not its records, because only the ledger has checked each record against the ones before it. */
  ledger: Pick<ReturnType<typeof openLedger>, 'read'>
  pinned: PinnedManifest
  /** The commit that the pull request has now. */
  head: string
  thread: FollowUpThread
  now: () => Date
}
export type FollowUpResult =
  | { status: 'refused'; reasons: string[] }
  | { status: 'busy' }
  | Pending
  | { status: 'complete'; delivery: 'first' | 'resumed' | 'repeat'; receipt: FollowUpReceipt }

/** Asking again is always safe. It starts no repair and no check. */
export async function followUp(input: FollowUpInput): Promise<FollowUpResult> {
  const manifest = admit(input.pinned, input.now())
  if ('status' in manifest) return manifest
  if (!input.journal.claim()) return { status: 'busy' }
  try {
    return await report(input, manifest)
  } finally {
    input.journal.release()
  }
}

async function report({ journal, ledger, head, thread, now }: FollowUpInput, manifest: HostManifest): Promise<FollowUpResult> {
  const { caseId, linearId, root } = manifest
  const state = journal.get(caseKey(caseId), caseState)
  if (!state?.receipt || state.pinsDigest !== digestPins(manifest)) return refused('the journal has no such case under these pins')
  const { job, disposition } = state.receipt
  if (!job) return refused('this case has no repair job')
  // The base is the faulty build here, so nothing says which build was healthy.
  if (disposition !== 'new-regression') return refused('the host manifest pins no healthy build for this defect')

  const records = ledger.read(caseId)
  if (records.length === 0) return pending('no-result')
  const { opened } = view(records)
  if (!isSameJob(opened, manifest, job)) return refused('the repair evidence is about another job')

  const when = { now: now(), head }
  const { status, mergedCommit, repairCommit } = assess(records, when)
  const stage = followUpReceipt.shape.stage.safeParse(status).data
  const last = records.findLast(({ kind }) => kind !== 'case')
  if (!stage || !last) return pending('no-result')

  const revision = mergedCommit ?? repairCommit ?? opened.candidateCommit
  const key = `case-dispatch/follow-up/${caseId}/${stage}/${revision}`
  const [postKey, receiptKey] = [`${key}/post`, `${key}/receipt`]
  const earlier = journal.get(receiptKey, followUpReceipt)
  if (earlier) return { status: 'complete', delivery: 'repeat', receipt: earlier }

  // The text names the time of the assessment, so a retry has to use the text that may already be there.
  const saved = journal.get(postKey, posted)
  const post = { root, text: saved?.text ?? renderHandoff(records, when, 'thread') }
  if (!isPostable(post.text)) return refused('the follow-up holds text that may be private')
  const statusReference = await writeOnce({ journal, manifest, now }, 'post-status', thread, key, post, () => ({ [postKey]: post }))
  if (typeof statusReference !== 'string') return statusReference

  const shown = await ask(posted, () => thread.read(statusReference))
  if (!shown) return pending('status-uncertain')
  if (!isDeepStrictEqual(shown, post)) return pending('status-mismatch')
  const receipt: FollowUpReceipt = {
    schema: 'case-dispatch.follow-up/1', liveProof: 'not-claimed', ownerDecision: 'not-recorded',
    caseId, linearId, root, job: job.reference, stage, candidateCommit: opened.candidateCommit, revision, runId: last.runId, statusReference,
  }
  journal.put({ [receiptKey]: receipt })
  return { status: 'complete', delivery: saved ? 'resumed' : 'first', receipt }
}

/** Whether the evidence is about the builds, test, owner, scope and budget that the host pinned for this job. */
function isSameJob(opened: RepairCase, manifest: HostManifest, job: NonNullable<Receipt['job']>): boolean {
  const { root, budget } = manifest
  const expected = {
    caseId: manifest.caseId, linearId: manifest.linearId, jobId: job.reference, owner: manifest.candidateOwner,
    rootReference: `${root.workspaceId}-${root.channelId}-${root.rootTs}`,
    baseCommit: manifest.baseCommit, candidateCommit: manifest.candidateCommit,
    testFingerprint: manifest.testFingerprint.slice('sha256:'.length), fixtureFingerprint: manifest.fixtureFingerprint.slice('sha256:'.length),
  }
  return isDeepStrictEqual({ ...opened, ...expected }, opened) && opened.scope.every((path) => manifest.scope.includes(path)) &&
    opened.limits.attempts <= budget.attempts && opened.limits.activeMs <= budget.minutes * 60_000
}
