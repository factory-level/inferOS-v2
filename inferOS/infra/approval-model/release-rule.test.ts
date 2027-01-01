// FAC-547: the specification of a release, compared with the real rule on every row of a finite table.
// The specification is meant for a proof tool too, so it is one condition and not a list of refusals.
import { expect, it } from 'vitest'
import { decideRelease, type CheckStatus, type Current, type Decision, type Scope } from '../../domains/change-approval/index.ts'

interface Row {
  authority: Current['authority']
  actor: Decision['actor']
  verdict: Decision['verdict']
  consumption: Current['consumption']
  checks: readonly (CheckStatus | 'not-listed')[]
  /** Where one part of the scope is another one. */
  differs: { part: keyof Scope; where: 'request' | 'decision' | 'current' } | undefined
}

const grants = ({ authority, actor, verdict, consumption, checks, differs }: Row): boolean => {
  const listed = checks.filter((status) => status !== 'not-listed')
  return actor === 'human' && authority === 'active' && verdict === 'approve-once' && differs === undefined
    && listed.length > 0 && listed.every((status) => status === 'passed') && consumption === 'unused'
}

const SCOPE: Scope = {
  repository: 'synthetic/drafts', pullRequest: 17, action: 'save-draft', baseBranch: 'main',
  base: 'base-1', head: 'D-17@1', diffDigest: 'content-1', policyDigest: 'policy-1',
}
const OTHER: Scope = {
  repository: 'synthetic/other', pullRequest: 18, action: 'publish', baseBranch: 'release',
  base: 'base-2', head: 'D-17@2', diffDigest: 'content-2', policyDigest: 'policy-2',
}
const PARTS = ['repository', 'pullRequest', 'action', 'baseBranch', 'base', 'head', 'diffDigest', 'policyDigest'] as const satisfies (keyof Scope)[]
const STATUSES = ['passed', 'failed', 'pending', 'missing', 'not-listed'] as const

function* rows(): Generator<Row> {
  const differences = [undefined, ...PARTS.flatMap((part) => (['request', 'decision', 'current'] as const).map((where) => ({ part, where })))]
  const checks = STATUSES.flatMap((first) => STATUSES.map((second) => [first, second]))
  for (const authority of ['active', 'revoked', 'unregistered', 'unknown'] as const)
    for (const actor of ['human', 'agent', 'unknown'] as const)
      for (const verdict of ['approve-once', 'request-changes', 'reject'] as const)
        for (const consumption of ['unused', 'claimed', 'completed', 'unknown'] as const)
          for (const statuses of checks)
            for (const differs of differences) yield { authority, actor, verdict, consumption, checks: statuses, differs }
}

function askRule({ authority, actor, verdict, consumption, checks, differs }: Row): boolean {
  const at = (where: string): Scope => (differs?.where === where ? { ...SCOPE, [differs.part]: OTHER[differs.part] } : SCOPE)
  return decideRelease(
    { id: 'op-42', scope: at('request') },
    { verdict, scope: at('decision'), signer: 'person', actor, decidedAt: '2026-12-31T21:00:00Z', reason: 'synthetic' },
    {
      scope: at('current'), authority, consumption,
      requiredChecks: Object.fromEntries(checks.flatMap((status, index) => (status === 'not-listed' ? [] : [[`check-${index}`, status]]))),
    },
  ).release
}

/** The rows on which the two differ, and how many there were. */
function compare(specification: (row: Row) => boolean) {
  const counted = { rows: 0, granted: 0, differ: 0 }
  for (const row of rows()) {
    const granted = askRule(row)
    counted.rows++
    if (granted) counted.granted++
    if (granted !== specification(row)) counted.differ++
  }
  return counted
}

it('releases exactly when a person with authority approved this scope, its checks passed and it did not run', () => {
  // Both checks passed, or only one of them is listed.
  expect(compare(grants)).toEqual({ rows: 90_000, granted: 3, differ: 0 })
})

it('tells a weakened specification from the rule', () => {
  expect(compare((row) => grants({ ...row, actor: 'human' })).differ).toBe(6)
  expect(compare((row) => grants({ ...row, differs: undefined })).differ).toBe(72)
  expect(compare((row) => grants({ ...row, checks: ['passed'] })).differ).toBe(22)
})
