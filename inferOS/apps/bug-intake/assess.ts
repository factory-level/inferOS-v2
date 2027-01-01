/** The rules for one case. Nothing here reads the clock, a file or the network. */
import type { CaseRecord, Decision, HostManifest, Run } from './schema.ts'

const WORKFLOW = 'InferOS v2 · Prepare Slack bugs for reproduction'

/** Why a record is not a new report, or null. Our own replies must never come back as cases. */
export function ignoredReason({ post }: CaseRecord): string | null {
  if (post.author === 'bot') return 'posted by a bot'
  if (post.mirrored) return 'a mirrored update'
  if (post.messageReference !== post.rootReference) return 'a reply, not the root post'
  return null
}

/** Every way the records disagree with each other or with the host manifest. */
export function findConflicts(manifest: HostManifest, record: CaseRecord): string[] {
  const { caseId, post, issue, handoff, attempts, base } = record
  const runs = [...attempts, ...(base ? [base] : [])]
  const problems: string[] = []
  const check = (ok: boolean, problem: string) => { if (!ok) problems.push(problem) }

  check([manifest, issue, handoff, ...runs].every((part) => part.caseId === caseId), 'records name different cases')
  check([issue, handoff].every((part) => part.rootReference === post.rootReference), 'records name different root posts')
  check(issue.sourcePermalink === post.permalink, 'the issue links to another post')
  check(handoff.linearId === issue.linearId, 'the handoff names another issue')
  check(handoff.creationEventId === issue.creationEventId, 'the handoff names another creation event')
  check(handoff.trigger === 'issue-created', 'the workflow was not started by the issue creation')
  check(handoff.workflow === WORKFLOW, 'the handoff came from another workflow')
  check(manifest.origins.some(({ source, prefix }) => source === post.source && post.rootReference.startsWith(`${prefix}/`)), 'the origin is not approved')
  check((post.author === 'trial') === (post.source === 'exploratory'), 'the author does not fit the source')
  check(issue.title.startsWith('[DEMO] '), 'the issue is not marked [DEMO]')
  check(issue.project === manifest.project, 'the issue is in another project')
  check(issue.labels.includes(manifest.label), 'the issue does not have the approved label')

  for (const pin of ['baseCommit', 'candidateCommit', 'owner', 'scope', 'testFingerprint', 'fixtureFingerprint'] as const) {
    check(runs.every((run) => JSON.stringify(run[pin]) === JSON.stringify(manifest[pin])), `a run used another ${pin}`)
  }
  check(manifest.baseCommit !== manifest.candidateCommit, 'the base and the candidate are the same commit')
  check(attempts.every((run) => run.testedCommit === manifest.candidateCommit), 'an attempt did not test the candidate')
  check(!base || base.testedCommit === manifest.baseCommit, 'the base run did not test the base')
  check(runs.every((run) => run.workflowRunId === handoff.workflowRunId), 'a run belongs to another workflow run')
  check(runs.every((run) => run.freshProfile), 'a run reused a browser profile')
  for (const values of [runs.map((run) => run.runId), runs.map((run) => run.jobId), runs.flatMap((run) => run.evidence)]) {
    check(new Set(values).size === values.length, 'runs are not independent')
  }
  return problems
}

const QUESTIONS = {
  surface: 'Which screen or feature were you using?',
  expected: 'What did you expect to happen?',
  symptom: 'What happened instead?',
  impact: 'Does this stop your work, slow it down or only look wrong?',
  revision: 'Which version were you using?',
} as const

const shows = (run: Run, symptom: string) => run.observation.kind === 'symptom' && run.observation.symptom === symptom

/** Classifies a case whose records agree. It cannot see other cases, so it never answers `duplicate`. */
export function classify(manifest: HostManifest, record: CaseRecord): Decision {
  const { attempts, base, issue: { details } } = record
  const runs = [...attempts, ...(base ? [base] : [])]
  const settled: Decision = {
    disposition: 'evidence-incomplete', question: null, nextStep: '', duplicateOf: null,
    impact: details.impact, dataLossRisk: null, priority: null, evidence: runs.flatMap((run) => run.evidence),
  }

  const missing = (['surface', 'expected', 'symptom', 'impact', 'revision'] as const).find((field) => details[field] === null)
  if (missing) return { ...settled, disposition: 'missing-details', question: QUESTIONS[missing], nextStep: 'Wait for the answer in the source thread.' }
  const conflicting = details.surface !== manifest.surface ? 'surface'
    : details.symptom !== manifest.symptom ? 'symptom'
    : details.revision !== manifest.baseCommit && details.revision !== manifest.candidateCommit ? 'revision' : undefined
  if (conflicting) return { ...settled, disposition: 'conflicting-details', question: QUESTIONS[conflicting], nextStep: 'Wait for the answer in the source thread.' }

  const [first, second] = attempts
  if (!first || !second || !base) return { ...settled, nextStep: 'Supply two candidate attempts and one base run.' }
  if (runs.some((run) => run.observation.kind === 'setup-failed')) {
    return { ...settled, disposition: 'setup-failure', nextStep: 'Repair the replay setup and run all three again.' }
  }
  const unclear = runs.some((run) => run.observation.kind !== 'no-symptom' && !shows(run, manifest.symptom))
  if (unclear) return { ...settled, disposition: 'unclear-observation', nextStep: 'Review the evidence, then replay with a clear result.' }

  const failures = attempts.filter((run) => shows(run, manifest.symptom)).length
  if (failures === 0) return { ...settled, disposition: 'not-reproduced', nextStep: 'Keep the case open and ask for a fresh example.' }
  if (failures === 1) return { ...settled, disposition: 'intermittent', nextStep: 'Find the condition that separates the two attempts.' }

  const dataLossRisk = runs.some(({ observation }) => observation.kind === 'symptom' && observation.dataLoss)
  const priority = dataLossRisk ? 'urgent' : details.impact === 'blocks-work' ? 'high' : details.impact === 'degrades-work' ? 'normal' : 'low'
  const confirmed: Decision = { ...settled, dataLossRisk, priority }
  switch (manifest.requirement.symptomIs) {
    case 'undecided': return { ...confirmed, disposition: 'unclear-requirement', nextStep: 'Ask the requirement owner whether this is intended.' }
    case 'intended': return { ...confirmed, disposition: 'expected-behavior', priority: null, nextStep: 'Explain the requirement in the source thread.' }
    case 'violation': return shows(base, manifest.symptom)
      ? { ...confirmed, disposition: 'existing-defect', nextStep: 'Hand the receipt to the maintenance owner as a separate repair.' }
      : { ...confirmed, disposition: 'new-regression', nextStep: 'Hand the receipt to the candidate owner.' }
  }
}
