/** The rules for one case. Nothing here reads the clock, a file or the network. */
import { LABEL, type Disposition, type DispatchEvent, type HostManifest, type Replay, type Root } from './schema.ts'

export const rootKey = ({ workspaceId, channelId, rootTs }: Root) => `${workspaceId}/${channelId}/${rootTs}`

/** Replies, mirrored updates and bot posts are not reports. That includes the status we post ourselves. */
export const isReport = ({ post }: DispatchEvent) => post.author === 'person' && !post.mirrored && post.messageTs === post.rootTs

/** Every way the event disagrees with itself or with the host manifest. */
export function findConflicts(manifest: HostManifest, { caseId, post, issue, handoff }: DispatchEvent): string[] {
  const problems: string[] = []
  const check = (ok: boolean, problem: string) => { if (!ok) problems.push(problem) }
  check(manifest.caseId === caseId && (!handoff || handoff.caseId === caseId), 'records name different cases')
  check(manifest.linearId === issue.linearId && (!handoff || handoff.linearId === issue.linearId), 'records name different issues')
  check([manifest.root, issue.sourceRoot, ...(handoff ? [handoff.sourceRoot] : [])].every((root) => rootKey(root) === rootKey(post)),
    'records name different root posts')
  check(post.permalink.endsWith(`/archives/${post.channelId}/p${post.rootTs.replace('.', '')}`), 'the permalink names another post')
  check(issue.labels.includes(LABEL), 'the issue does not have the Bug label')
  check(!handoff || handoff.creationEventId === issue.creationEventId, 'the handoff names another creation event')
  return problems
}

/** Whether the three runs used the pinned builds and test, and were independent. */
export function isValidReplay(manifest: HostManifest, { attempts, base }: Replay): boolean {
  const runs = [...attempts, base]
  return attempts.every((run) => run.testedCommit === manifest.candidateCommit) && base.testedCommit === manifest.baseCommit &&
    runs.every((run) => run.testFingerprint === manifest.testFingerprint && run.fixtureFingerprint === manifest.fixtureFingerprint) &&
    [runs.map((run) => run.runId), runs.map((run) => run.profileId), runs.flatMap((run) => run.evidence)]
      .every((values) => new Set(values).size === values.length)
}

export function classify(manifest: HostManifest, { attempts, base }: Replay): Disposition {
  const shows = ({ observation }: Replay['base']) => observation.kind === 'symptom' && observation.symptom === manifest.symptom
  // Another symptom is not this case, so it counts as unclear.
  if ([...attempts, base].some((run) => run.observation.kind !== 'no-symptom' && !shows(run))) return 'unclear-observation'
  const failures = attempts.filter(shows).length
  if (failures === 0) return 'not-reproduced'
  if (failures === 1) return 'intermittent'
  if (manifest.symptomIs === 'undecided') return 'unclear-requirement'
  if (manifest.symptomIs === 'intended') return 'expected-behavior'
  return shows(base) ? 'existing-defect' : 'new-regression'
}
