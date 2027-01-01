/** Takes one authorized handoff to one replay, at most one repair request and one status in its thread. */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { DEFAULT_LIMITS } from '../../domains/agent-budget/index.ts'
import { classify, findConflicts, isReport, isValidReplay, rootKey } from './assess.ts'
import type { Journal } from './journal.ts'
import {
  caseState, dispatchEvent, found, hostManifest, intent, LABEL, MAX_WINDOW_MS, origin, PROJECT, replay, sent,
  type CaseState, type DispatchEvent, type Disposition, type Handoff, type HostManifest, type Operation, type Origin, type Receipt, type RepairRequest,
  type Replay, type ReplayRequest, type ThreadStatus,
} from './schema.ts'

/** A write that happens once per key. An error or an unexpected answer means that the result is unknown. */
export interface Outbox<Request> {
  /** Must return `{ status: 'absent' }` only if nothing with this key was accepted. */
  find(key: string): Promise<unknown>
  /** Returns `{ reference }`. A repeated key must not create a second item. */
  send(key: string, request: Request): Promise<unknown>
}

/** Everything outside this process, for one case. Answers are checked. Each call must bound its own time. */
export interface Effects {
  /** Reads Slack and Linear again and returns the `Origin` they show, not the expected one. */
  verifyOrigin(expected: Origin): Promise<unknown>
  /** Runs two fresh attempts on the candidate and one on the base, and returns a `Replay`. */
  reproduce(request: ReplayRequest): Promise<unknown>
  repairQueue: Outbox<RepairRequest>
  sourceThread: Outbox<ThreadStatus>
}

/** `pinnedDigest` must come from another trusted place than `text`, and neither may come from the event. */
export type PinnedManifest = { text: string; pinnedDigest: string }

const NEXT = {
  'no-handoff': 'Deliver the event again once the Linear workflow has posted its handoff.',
  'manifest-expired': 'Pin a fresh host manifest, then deliver the event again.',
  'not-permitted': 'The host manifest does not allow the next operation. A person decides whether it should.',
  'origin-unavailable': 'Restore access to Slack and Linear, then deliver the event again.',
  'replay-unavailable': 'Repair the replay setup, then deliver the event again.',
  'replay-limit': 'Three replays started without a usable result. A person decides what happens next.',
  'job-uncertain': 'Check the repair queue, then deliver the event again. The same key is used.',
  'status-uncertain': 'Check the source thread, then deliver the event again. The same key is used.',
  'status-mismatch': 'The thread does not show the saved text under the source post. A person corrects it. Nothing is sent again.',
  'no-result': 'Record the repair or verification that is still missing, for the current commit. Then try again.',
} as const

export type Pending = { status: 'pending'; reason: keyof typeof NEXT; next: string }
export type DispatchResult =
  /** Nothing new ran for these. Reasons never repeat a rejected value. */
  | { status: 'refused' | 'ignored'; reasons: string[] }
  /** Another dispatch is using the journal. */
  | { status: 'busy' }
  /** Nothing tries again by itself. */
  | Pending
  | { status: 'complete'; delivery: 'first' | 'resumed' | 'repeat'; receipt: Receipt }

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
export const manifestDigest = (text: string) => `sha256:${sha256(text)}`
export const caseKey = (caseId: string) => `case/${caseId}`
export const pending = (reason: Pending['reason']): Pending => ({ status: 'pending', reason, next: NEXT[reason] })
export const refused = (...reasons: string[]): { status: 'refused'; reasons: string[] } => ({ status: 'refused', reasons })

/** Calls an effect and checks the answer. Null means unknown. The error is dropped, as it can quote private data. */
export async function ask<Schema extends z.ZodType>(schema: Schema, call: () => Promise<unknown>): Promise<z.output<Schema> | null> {
  try {
    return schema.safeParse(await call()).data ?? null
  } catch {
    return null
  }
}

function parseManifest({ text, pinnedDigest }: PinnedManifest): HostManifest | null {
  if (manifestDigest(text) !== pinnedDigest) return null
  try {
    return hostManifest.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

/** The pinned manifest if it can be used now, or else the refusal. */
export function admit(pinned: PinnedManifest, now: Date): HostManifest | ReturnType<typeof refused> {
  const manifest = parseManifest(pinned)
  if (!manifest) return refused('the host manifest is malformed or does not match its pin')
  return isFresh(manifest, now) ? manifest : refused('the host manifest is not valid now')
}

/** Renewing the window or the operations keeps the work done so far. Changing anything else does not. */
export function digestPins({ issuedAt: _issued, expiresAt: _expires, operations: _operations, ...pins }: HostManifest): string {
  return sha256(JSON.stringify(pins))
}

function isFresh({ issuedAt, expiresAt }: HostManifest, now: Date): boolean {
  const [from, to] = [Date.parse(issuedAt), Date.parse(expiresAt)]
  return to - from <= MAX_WINDOW_MS && from <= now.getTime() && now.getTime() < to
}

/** Delivering the same event again is always safe. It continues where the last delivery stopped. */
export async function dispatchCase(
  journal: Journal, pinned: PinnedManifest, eventInput: unknown, effects: Effects, now: () => Date,
): Promise<DispatchResult> {
  const manifest = admit(pinned, now())
  if ('status' in manifest) return manifest
  const parsed = dispatchEvent.safeParse(eventInput)
  if (!parsed.success) return refused(...parsed.error.issues.map(({ path, code }) => `${['event', ...path].join('.')}: ${code}`))
  const event = parsed.data
  if (!isReport(event)) return { status: 'ignored', reasons: ['not an original post by a person'] }
  const conflicts = findConflicts(manifest, event)
  if (conflicts.length > 0) return refused(...conflicts)
  if (!event.handoff) return pending('no-handoff')

  if (!journal.claim()) return { status: 'busy' }
  try {
    return await advance({ journal, manifest, manifestDigest: pinned.pinnedDigest, effects, now }, event, event.handoff)
  } finally {
    journal.release()
  }
}

type Authority = { journal: Journal; manifest: HostManifest; now: () => Date }
type Context = Authority & { manifestDigest: string; effects: Effects }

async function advance(context: Context, { issue }: DispatchEvent, handoff: Handoff): Promise<DispatchResult> {
  const { journal, manifest, effects } = context
  const { caseId, linearId, root } = manifest
  const ids = { linearId, root: rootKey(root), workflowRunId: handoff.workflowRunId }
  const links = Object.entries(ids).map(([kind, value]) => `link/${kind}/${value}`)
  const pinsDigest = digestPins(manifest)

  const stored = journal.get(caseKey(caseId), caseState)
  const owners = links.map((link) => journal.get(link, intent.shape.caseId))
  if (owners.some((owner) => owner !== (stored ? caseId : null))) return refused('the journal links these IDs to another case')
  const samePins = stored?.pinsDigest === pinsDigest
  if (stored && !samePins && (stored.jobKey || (stored.receipt && stored.receipt.outcome !== 'open'))) {
    return refused('the case was already decided under other pins')
  }
  if (stored?.receipt && samePins) return { status: 'complete', delivery: 'repeat', receipt: stored.receipt }

  const expected: Origin = {
    root, linearId, project: PROJECT, label: LABEL,
    creationEventId: issue.creationEventId, workflow: handoff.workflow, trigger: handoff.trigger,
    workflowRunId: handoff.workflowRunId, commentId: handoff.commentId,
  }
  const actual = await ask(origin, () => effects.verifyOrigin(structuredClone(expected)))
  if (!actual) return pending('origin-unavailable')
  if (!isDeepStrictEqual(actual, expected)) return refused('Slack and Linear do not show this origin')
  const state: CaseState = stored && samePins ? stored
    : { ...ids, pinsDigest, replayStarts: stored?.replayStarts ?? 0, replay: null, jobKey: null, receipt: null }
  journal.put({ [caseKey(caseId)]: state, ...Object.fromEntries(links.map((link) => [link, caseId])) })

  const observed = state.replay ?? await reproduce(context, state)
  if ('status' in observed) return observed
  const disposition = classify(manifest, observed)
  const evidence = [...observed.attempts, observed.base].flatMap((run) => run.evidence)

  let job: Receipt['job'] = null
  let duplicateOf: string | null = null
  if (disposition === 'new-regression' || disposition === 'existing-defect') {
    const isNew = disposition === 'new-regression'
    const targetCommit = isNew ? manifest.candidateCommit : manifest.baseCommit
    const key = `case-dispatch/job/${sha256(JSON.stringify([disposition, manifest.surface, manifest.symptom, targetCommit]))}`
    const earlier = journal.get(key, intent)
    if (earlier && earlier.caseId !== caseId) duplicateOf = earlier.caseId
    else {
      const { surface, symptom, scope, budget, testFingerprint, fixtureFingerprint } = manifest
      const request: RepairRequest = {
        caseId, linearId, surface, symptom, scope, budget, testFingerprint, fixtureFingerprint,
        ownerDecision: 'not-recorded', disposition, targetCommit, evidence, manifestDigest: context.manifestDigest,
        owner: isNew ? manifest.candidateOwner : manifest.maintenanceOwner,
      }
      const reference = await writeOnce(context, 'enqueue-repair', effects.repairQueue, key, request, () => {
        state.jobKey = key
        return { [caseKey(caseId)]: state }
      })
      if (typeof reference !== 'string') return reference
      job = { key, reference }
    }
  }

  const outcome = job ? 'queued' : duplicateOf ? 'duplicate' : disposition === 'expected-behavior' ? 'closed' : 'open'
  const text = `${caseId} (${linearId}): ${describe(disposition, job?.reference ?? null, duplicateOf)}`
  const statusKey = `case-dispatch/status/${caseId}/${outcome === 'duplicate' ? outcome : disposition}`
  const statusReference = await writeOnce(context, 'post-status', effects.sourceThread, statusKey, { root, text })
  if (typeof statusReference !== 'string') return statusReference

  const [first, second] = observed.attempts
  const receipt: Receipt = {
    schema: 'case-dispatch.receipt/1', liveProof: 'not-claimed', ownerDecision: 'not-recorded', outcome, disposition,
    caseId, linearId, root, creationEventId: issue.creationEventId, workflowRunId: handoff.workflowRunId,
    manifestDigest: context.manifestDigest, job, duplicateOf,
    attemptRunIds: [first.runId, second.runId], baseRunId: observed.base.runId, evidence, statusReference,
  }
  journal.put({ [caseKey(caseId)]: { ...state, receipt } satisfies CaseState })
  return { status: 'complete', delivery: stored ? 'resumed' : 'first', receipt }
}

/** Checked right before every operation, because the one before it may have taken long. */
function blocked({ manifest, now }: Authority, operation: Operation): Pending | null {
  if (!isFresh(manifest, now())) return pending('manifest-expired')
  return manifest.operations.includes(operation) ? null : pending('not-permitted')
}

async function reproduce(context: Context, state: CaseState): Promise<Replay | Pending> {
  const { journal, manifest, effects } = context
  const stop = blocked(context, 'reproduce')
  if (stop) return stop
  if (state.replayStarts >= DEFAULT_LIMITS.attempts) return pending('replay-limit')
  // Counted before it runs, so a crash cannot give the start back.
  state.replayStarts++
  journal.put({ [caseKey(manifest.caseId)]: state })
  const { caseId, baseCommit, candidateCommit, testFingerprint, fixtureFingerprint, surface, symptom } = manifest
  const result = await ask(replay, () =>
    effects.reproduce({ caseId, baseCommit, candidateCommit, testFingerprint, fixtureFingerprint, surface, symptom }))
  if (!result || !isValidReplay(manifest, result)) return pending('replay-unavailable')
  state.replay = result
  journal.put({ [caseKey(caseId)]: state })
  return result
}

/**
 * Records the intent, looks for an earlier result, and only then sends. After a crash the lookup finds
 * what was already accepted. If the lookup has no clear answer, nothing is sent.
 */
export async function writeOnce<Request>(
  context: Authority, operation: 'enqueue-repair' | 'post-status', outbox: Outbox<Request>, key: string, request: Request,
  /** Saved together with the intent. */
  alongside: () => Record<string, unknown> = () => ({}),
): Promise<string | Pending> {
  const { journal, manifest: { caseId } } = context
  const settle = (reference: string) => {
    journal.put({ [key]: { caseId, reference } })
    return reference
  }
  const stored = journal.get(key, intent)
  if (stored?.reference) return stored.reference
  const stop = blocked(context, operation)
  if (stop) return stop
  if (!stored) journal.put({ ...alongside(), [key]: { caseId, reference: null } })

  const uncertain = pending(operation === 'enqueue-repair' ? 'job-uncertain' : 'status-uncertain')
  const earlier = await ask(found, () => outbox.find(key))
  if (!earlier) return uncertain
  if (earlier.status === 'found') return settle(earlier.reference)
  const late = blocked(context, operation)
  if (late) return late
  const result = await ask(sent, () => outbox.send(key, request))
  return result ? settle(result.reference) : uncertain
}

/** Fixed sentences and checked IDs only. Nothing from the report can reach the thread. */
function describe(disposition: Disposition, job: string | null, duplicateOf: string | null): string {
  if (duplicateOf) return `Reproduced twice. Same failure as ${duplicateOf}, so no new repair was requested.`
  switch (disposition) {
    case 'new-regression': return `Reproduced twice, and not in the base build. Repair request ${job} is queued. No approval is recorded.`
    case 'existing-defect': return `Reproduced twice, and also in the base build. Separate repair request ${job} is queued. No approval is recorded.`
    case 'expected-behavior': return 'Reproduced twice. The requirement describes this behavior, so no repair was requested.'
    case 'unclear-requirement': return 'Reproduced twice. The requirement does not say whether this is intended. No repair was requested.'
    case 'intermittent': return 'Seen in one of two attempts. The case stays open and no repair was requested.'
    case 'not-reproduced': return 'Not seen in two attempts. The case stays open and no repair was requested.'
    case 'unclear-observation': return 'The attempts gave no clear result. The case stays open and no repair was requested.'
  }
}
