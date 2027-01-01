/** Takes one delivery of one case to a recorded decision and, at most, one repair receipt. */
import { createHash } from 'node:crypto'
import type { z } from 'zod'
import { classify, findConflicts, ignoredReason } from './assess.ts'
import type { Ledger } from './ledger.ts'
import { caseRecord, hostManifest, type Decision, type Receipt } from './schema.ts'

export type TriageResult =
  /** Nothing is recorded for these two. Reasons never repeat a rejected value. */
  | { status: 'refused'; reasons: string[] }
  | { status: 'ignored'; reasons: string[] }
  | {
      /** An open case may be delivered again with more evidence. A decided one keeps its decision. */
      status: 'open' | 'decided'
      delivery: 'first' | 'updated' | 'repeat' | 'repeat-with-new-evidence'
      decision: Decision
      receipt: Receipt | null
    }

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const describeIssues = (part: string, error: z.ZodError | undefined) =>
  (error?.issues ?? []).map(({ path, code }) => `${[part, ...path].join('.')}: ${code}`)

/** `manifestInput` must come from the host's own configuration, never from the report or the handoff. */
export function triage(ledger: Ledger, manifestInput: unknown, recordInput: unknown): TriageResult {
  const parsedManifest = hostManifest.safeParse(manifestInput)
  const parsedRecord = caseRecord.safeParse(recordInput)
  if (!parsedManifest.success || !parsedRecord.success) {
    return { status: 'refused', reasons: [...describeIssues('manifest', parsedManifest.error), ...describeIssues('case', parsedRecord.error)] }
  }
  const manifest = parsedManifest.data
  const record = parsedRecord.data
  const ignored = ignoredReason(record)
  if (ignored) return { status: 'ignored', reasons: [ignored] }
  const conflicts = findConflicts(manifest, record)
  if (conflicts.length > 0) return { status: 'refused', reasons: conflicts }

  const { runId, ...delivered } = record
  const ids = {
    caseId: record.caseId, rootReference: record.post.rootReference,
    linearId: record.issue.linearId, workflowRunId: record.handoff.workflowRunId,
  }
  const manifestDigest = digest(manifest)
  const evidenceDigest = digest(delivered)

  return ledger.transact((): TriageResult => {
    const matches = ledger.findCases(ids)
    const [stored] = matches
    if (matches.length > 1 || (stored && (stored.caseId !== ids.caseId || stored.rootReference !== ids.rootReference ||
      stored.linearId !== ids.linearId || stored.workflowRunId !== ids.workflowRunId))) {
      return { status: 'refused', reasons: ['the ledger links these IDs to another case'] }
    }
    const sameEvidence = stored?.evidenceDigest === evidenceDigest
    if (stored?.status === 'decided') {
      if (stored.manifestDigest !== manifestDigest) return { status: 'refused', reasons: ['the case was decided under another manifest'] }
      return {
        status: 'decided', delivery: sameEvidence ? 'repeat' : 'repeat-with-new-evidence',
        decision: stored.decision, receipt: ledger.findJobByCase(ids.caseId),
      }
    }
    if (stored && sameEvidence && stored.manifestDigest === manifestDigest) {
      return { status: 'open', delivery: 'repeat', decision: stored.decision, receipt: null }
    }

    const delivery = stored ? 'updated' : 'first'
    const save = (status: 'open' | 'decided', decision: Decision, receipt: Receipt | null): TriageResult => {
      ledger.putCase({ ...ids, status, manifestDigest, evidenceDigest, decision })
      return { status, delivery, decision, receipt }
    }

    const decision = classify(manifest, record)
    const { disposition } = decision
    if (disposition === 'expected-behavior') return save('decided', decision, null)
    const [first, second] = record.attempts
    if ((disposition !== 'new-regression' && disposition !== 'existing-defect') || !first || !second || !record.base) {
      return save('open', decision, null)
    }

    const isNew = disposition === 'new-regression'
    const targetCommit = isNew ? manifest.candidateCommit : manifest.baseCommit
    const symptomKey = digest([disposition, manifest.surface, manifest.symptom, targetCommit])
    const existing = ledger.findJobBySymptom(symptomKey)
    if (existing) {
      const nextStep = 'Link this report to the confirmed case.'
      return save('decided', { ...decision, disposition: 'duplicate', duplicateOf: existing.caseId, nextStep }, null)
    }
    const receipt: Receipt = {
      schema: 'bug-intake.repair-receipt/1', synthetic: true, dispatched: false, ownerDecision: 'not-recorded', disposition,
      ...ids, runId, jobId: `demo-repair-${symptomKey.slice(0, 16)}`,
      baseCommit: manifest.baseCommit, candidateCommit: manifest.candidateCommit, targetCommit,
      owner: isNew ? manifest.owner : manifest.existingDefectOwner, scope: manifest.scope,
      testFingerprint: manifest.testFingerprint, fixtureFingerprint: manifest.fixtureFingerprint,
      evidence: decision.evidence, attemptRunIds: [first.runId, second.runId], baseRunId: record.base.runId,
      surface: manifest.surface, symptom: manifest.symptom, budget: manifest.budget,
    }
    const result = save('decided', decision, receipt)
    ledger.addJob(symptomKey, receipt)
    return result
  })
}
