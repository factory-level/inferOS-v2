/** The record of one check that may leave this machine: for the FAC-549 matrix and the FAC-550 walkthrough. */
import { z } from 'zod'
import type { ChangeKind } from '../../libs/dependency-evidence/delta.ts'
import { readDecision, type Candidate, type Check, type Decision, type LibraryUse } from './gate.ts'

/** Who started the check, why and how. The caller writes these, so they are published as they are. */
export interface Run {
  owner: string
  trigger: string
  command: string
  elapsedMs: number
}

export interface Evidence extends Run {
  issue: 'FAC-556'
  operationId: string
  base: string
  revision: string
  catalogRevision: string
  artifactSha256: string
  changesSha256: string
  scopeSha256: string
  /** How many changes there are of each kind. */
  changes: Partial<Record<ChangeKind, number>>
  /** The exact library uses under review. */
  scope: string[]
  result: Check['result']
  rules: string[]
  decision: Pick<Decision, 'id' | 'verdict'> | null
  resumeAt: Check['resumeAt']
}

const word = z.string().regex(/^[\w@./-]{1,100}$/)
const use = z.object({
  name: word, version: word, entry: word, target: word, runtime: word, purpose: word, capabilities: z.array(word),
})

/** Keeps IDs, digests and rule names. Reviewer, reasons, messages and all other outside text stay behind. */
export function toEvidence(candidate: Candidate, check: Check, run: Run): Evidence {
  const decision = readDecision(candidate.decision)
  const changes: Evidence['changes'] = {}
  for (const { kind } of check.changes) changes[kind] = (changes[kind] ?? 0) + 1
  return {
    issue: 'FAC-556',
    operationId: candidate.operationId,
    base: candidate.base,
    revision: candidate.revision,
    catalogRevision: check.catalogRevision,
    artifactSha256: check.artifactSha256,
    changesSha256: check.changesSha256,
    scopeSha256: check.scopeSha256,
    changes,
    scope: candidate.uses.map(describeUse),
    result: check.result,
    rules: [...new Set(check.findings.map(({ rule }) => rule))],
    decision: decision === undefined ? null : { id: decision.id, verdict: decision.verdict },
    resumeAt: check.resumeAt,
    ...run,
    elapsedMs: Math.round(run.elapsedMs),
  }
}

function describeUse({ request, workspace, development }: LibraryUse): string {
  const parsed = use.safeParse(request)
  if (!parsed.success || !word.safeParse(workspace).success) return 'unreadable request'
  const { name, version, entry, target, runtime, purpose, capabilities } = parsed.data
  const effects = capabilities.length === 0 ? '' : ` with ${capabilities.join(', ')}`
  return `${workspace} (${development ? 'development' : 'production'}): ${name}@${version} ${entry} in ${target} on ${runtime} for ${purpose}${effects}`
}
