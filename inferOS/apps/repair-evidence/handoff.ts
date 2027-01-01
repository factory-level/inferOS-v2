/** Text for a person to post. It sends nothing. Every value already passed the plain-text rules in records.ts. */
import { isDeepStrictEqual } from 'node:util'
import { assess, candidateOf, view, type Assessment } from './judge.ts'
import type { Observation, Receipt } from './records.ts'

const list = (items: readonly string[], none: string) => items.length > 0 ? items.map((item) => `- ${item}`).join('\n') : none
const show = (value: Observation) => `${value.visible} | ${value.stored} | ${value.revision} | ${value.writes}`
const minutes = (ms: number) => Number((ms / 60_000).toFixed(1))

function headline({ status, headChecked }: Assessment): string {
  if (status === 'closed') return 'The merged revision passed the same case.'
  if (status !== 'verified') return `Not ready (${status}).`
  return `Verified candidate, waiting for review.${headChecked ? '' : ' The pull request commit was not compared.'}`
}

function describeBudget({ budget }: Assessment): string {
  const unknown = budget.unknownCosts > 0 ? `, ${budget.unknownCosts} runs did not report a cost` : ''
  const cap = budget.maxCostUsd === null ? 'no cap' : `cap ${budget.maxCostUsd}`
  return `${budget.attempts} of ${budget.maxAttempts} attempts, ${minutes(budget.activeMs)} of ${minutes(budget.maxActiveMs)} minutes, ` +
    `${budget.costUsd} USD known (${cap}${unknown})${budget.stop === null ? '' : `. Stopped by: ${budget.stop}`}`
}

export function renderHandoff(records: readonly Receipt[], when: Parameters<typeof assess>[1], target: 'pr' | 'thread'): string {
  const report = assess(records, when)
  const { opened, before, attempts } = view(records)
  const attempt = attempts.at(-1)
  const candidate = candidateOf(attempt)
  const check = attempt?.checks.at(-1)
  const merged = attempt?.merged.findLast(({ outcome }) => outcome.status === 'observed')?.outcome
  const seen = merged?.status === 'observed' ? merged : check?.outcome.status === 'observed' ? check.outcome : undefined
  const replays = seen === undefined ? [] : 'merged' in seen ? seen.merged : seen.repair
  // One bad replay is the result, whatever the others showed.
  const after = replays.find((replay) => !isDeepStrictEqual(replay, opened.expected)) ?? replays.at(-1)
  const revision = report.mergedCommit ?? report.repairCommit ?? opened.candidateCommit

  const summary = `**${headline(report)}**

- Source: ${opened.source === 'synthetic' ? 'Synthetic example. No real build, browser or repair ran.' : 'Supplied receipts, not authenticated.'}
- Case: ${opened.caseId}, ${opened.linearId}, job ${opened.jobId}, owner ${opened.owner}
- Faulty build: ${opened.candidateCommit}
- Repair: ${report.repairCommit ?? 'No repair yet'}${report.mergedCommit === null ? '' : `\n- Merged: ${report.mergedCommit}`}
- Verification: ${report.verification}. After merge: ${report.postMerge}.
- Budget: ${describeBudget(report)}
- Next: ${report.next}
- Assessed: ${when.now.toISOString()}
- Key: ${opened.caseId}:${report.status}:${revision}`

  const observed = `| | Shown | Stored | Revision | Writes |
| --- | --- | --- | --- | --- |
| Expected | ${show(opened.expected)} |
| Before | ${show(opened.observed)} |
| After${seen === undefined ? '' : 'merged' in seen ? ', merged' : ', repair'} | ${after === undefined ? 'Not observed | Not observed | - | -' : show(after)} |`
  const evidence = list([...new Set(records.flatMap((record) => record.evidence))], '')
  const cause = candidate === undefined ? 'No repair yet.' : `${candidate.cause.explanation}. First wrong step: ${candidate.cause.transition}.`

  if (target === 'thread') {
    return `Root: ${opened.rootReference}

${summary}

Cause: ${cause}${candidate === undefined ? '' : `\nFix: ${candidate.summary}.`}

${observed}
${report.reasons.length > 0 ? `\n${list(report.reasons, '')}\n` : ''}`
  }

  const checks = (seen?.checks ?? []).map(({ name, result }) =>
    `${name}: ${result}${opened.requiredChecks.includes(name) ? ' (required)' : ' (advisory)'}`)
  const missing = opened.requiredChecks.filter((name) => !seen?.checks.some((row) => row.name === name))
  const neighbors = opened.neighbors.map(({ id, kind, expected }) => {
    const row = seen?.neighbors.find((item) => item.id === id)
    return `${id} (${kind}): expected ${show(expected)}, saw ${row ? show(row.observed) : 'nothing'}`
  })
  return `# Repair evidence: ${opened.caseId}

${summary}

## Problem

${opened.symptom}.

${opened.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}

## Cause and fix

${cause}${candidate === undefined ? '' : `

Ruled out:

${list(candidate.cause.ruledOut, '')}

Fix: ${candidate.summary}. Files:

${list(candidate.changedPaths, '')}`}

## Before and after

${observed}

Failing checkpoint: ${before.at(-1)?.regressionCommit ?? 'none'}
Runner: ${seen?.runner ?? 'none'}

Neighbors:

${list(neighbors, '')}

Checks:

${list([...checks, ...missing.map((name) => `${name}: missing (required)`)], '')}

## For the reviewer

${list(report.reasons, 'No open findings.')}

No approval is recorded here. Scope: ${opened.scope.join(', ')}.
Rollback: ${candidate?.rollback ?? 'Nothing to roll back'}.

Evidence:

${evidence}
`
}
