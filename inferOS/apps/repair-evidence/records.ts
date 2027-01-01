/** What may enter the ledger. Receipts are claims by whoever wrote them. Nothing here authenticates one. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { DEFAULT_LIMITS } from '../../domains/agent-budget/index.ts'

const gitId = z.string().regex(/^[a-f0-9]{40}$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const id = z.string().regex(/^[A-Za-z0-9][\w.-]{0,63}$/)
const time = z.iso.datetime()
/**
 * Text that reaches a pull request or a thread. Only plain sentences are allowed, so an address, link,
 * path, mention, markup or long token is refused here and never has to be removed later.
 */
const plain = z.string().max(300)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} .,;:?!'()+%-]*$/u, 'use one plain sentence')
  .refine((text) => !/\S{25,}|\b(?:password|passwd|secret|token|bearer|api key)\b/iu.test(text), 'looks like a secret')
const path = z.string().max(300).regex(/^(?!.*(?:^|\/)\.\.?(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/)
const evidence = z.array(z.string().regex(/^(?:fixture|evidence):\/\/[\w-]+(?:[./][\w-]+)*$/).max(200)).min(1)
const cost = z.number().nonnegative().nullable()

/** What a person sees and what an independent read of the store returns, after a reload. */
const observation = z.strictObject({
  visible: plain, stored: plain, revision: z.int().nonnegative(), writes: z.int().nonnegative(),
})
const neighbor = z.strictObject({ id, kind: z.enum(['adjacent', 'denied']), expected: observation })
const neighbors = z.array(z.strictObject({ id, observed: observation }))
const checks = z.array(z.strictObject({ name: id, result: z.enum(['passed', 'failed', 'unavailable']) }))
/** The answer of the protected files check for this exact diff. */
const boundary = z.enum(['clear', 'protected', 'unavailable'])
const unavailable = z.strictObject({ status: z.literal('unavailable'), reason: plain })

const repairCase = z.strictObject({
  kind: z.literal('case'),
  source: z.enum(['synthetic', 'observed']),
  confirmation: z.literal('confirmed'),
  caseId: id, runId: id, jobId: id, linearId: z.string().regex(/^[A-Z]+-\d+$/), rootReference: id,
  baseCommit: gitId, baseTree: gitId, candidateCommit: gitId,
  testFingerprint: digest, fixtureFingerprint: digest,
  owner: id,
  scope: z.array(path).min(1),
  symptom: plain, steps: z.array(plain).min(1),
  expected: observation, observed: observation,
  neighbors: z.array(neighbor),
  requiredChecks: z.array(id).min(1),
  limits: z.strictObject({
    attempts: z.int().positive().max(DEFAULT_LIMITS.attempts),
    activeMs: z.int().positive().max(DEFAULT_LIMITS.activeMs),
    costUsd: z.number().positive().nullable(),
  }),
  confirmedAt: time, evidence,
})
  .refine((value) => !isDeepStrictEqual(value.expected, value.observed), { path: ['observed'], message: 'matches the expected result' })
  .refine((value) => value.baseCommit !== value.candidateCommit, { path: ['candidateCommit'], message: 'matches the healthy build' })
  .refine((value) => ['adjacent', 'denied'].every((kind) => value.neighbors.some((row) => row.kind === kind)) &&
    new Set(value.neighbors.map((row) => row.id)).size === value.neighbors.length,
  { path: ['neighbors'], message: 'needs distinct adjacent and denied cases' })

const begun = z.strictObject({
  caseId: id, runId: id, jobId: id, baseCommit: gitId, candidateCommit: gitId,
  testFingerprint: digest, fixtureFingerprint: digest,
  actor: z.strictObject({ id, session: id, worktree: id, role: z.enum(['repairer', 'verifier']), access: z.enum(['edit', 'read-only']) }),
  startedAt: time, evidence,
})
/** A missing cost is null, which means unknown and never zero. */
const ended = begun.extend({ finishedAt: time, costUsd: cost })

const beforeTest = ended.extend({
  kind: z.literal('before-test'),
  /** The checkpoint that adds only the failing regression to the faulty build. */
  regressionCommit: gitId, parentCommit: gitId, testPaths: z.array(path).min(1),
  outcome: z.discriminatedUnion('status', [z.strictObject({ status: z.literal('observed'), observed: observation }), unavailable]),
})

/** Recorded before the client starts, so a crash cannot give the attempt back. */
const fixStart = begun.extend({ kind: z.literal('fix-start') })

const fix = ended.extend({
  kind: z.literal('fix'),
  outcome: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('candidate'),
      repairCommit: gitId, repairTree: gitId, parentCommit: gitId,
      /** Everything that differs from the regression checkpoint. */
      changedPaths: z.array(path).min(1), boundary,
      summary: plain,
      cause: z.strictObject({ transition: plain, explanation: plain, ruledOut: z.array(plain).min(1) }),
      rollback: plain,
    }),
    z.strictObject({ status: z.literal('failed'), failure: plain }),
    z.strictObject({ status: z.literal('interrupted') }),
  ]),
})

const verification = ended.extend({
  kind: z.literal('verification'),
  repairCommit: gitId,
  outcome: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('observed'), clean: z.boolean(), runner: plain,
      /** The same replay on the faulty build, the healthy build and, at least twice, the repair. */
      candidate: observation, control: observation, repair: z.array(observation).min(2),
      neighbors, checks, changedPaths: z.array(path).min(1), boundary,
    }),
    unavailable,
  ]),
})

const postMerge = ended.extend({
  kind: z.literal('post-merge'),
  repairCommit: gitId, mergedCommit: gitId, mergedAt: time, mergeReference: id,
  outcome: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('observed'), clean: z.boolean(), runner: plain,
      merged: z.array(observation).min(2), neighbors, checks,
    }),
    unavailable,
  ]),
})

export const receipt = z.discriminatedUnion('kind', [repairCase, beforeTest, fixStart, fix, verification, postMerge])
export type Receipt = z.infer<typeof receipt>
export type RepairCase = z.infer<typeof repairCase>
export type BeforeTest = z.infer<typeof beforeTest>
export type FixStart = z.infer<typeof fixStart>
export type Fix = z.infer<typeof fix>
export type Verification = z.infer<typeof verification>
export type PostMerge = z.infer<typeof postMerge>
export type Observation = z.infer<typeof observation>

export type Status =
  | 'awaiting-before-test' | 'triage' | 'awaiting-fix' | 'repairing' | 'awaiting-verification'
  | 'needs-review' | 'verified' | 'merged-unproven' | 'closed' | 'reopened' | 'paused'
