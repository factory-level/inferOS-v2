/** Made-up cases and stand-ins for the outside services. The identifiers have real shapes, but name nothing real. */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { manifestDigest, type Effects, type Outbox, type PinnedManifest } from './dispatch.ts'
import type { FollowUpThread } from './followup.ts'
import { CHANNEL, LABEL, PROJECT, WORKFLOW, type DispatchEvent, type Handoff, type HostManifest, type Replay } from './schema.ts'

export const NOW = new Date('2026-12-31T12:00:00Z')

export type Example = { manifest: HostManifest; event: DispatchEvent; handoff: Handoff; replay: Replay }

/** One filing with its own post, issue, workflow run and replay. All filings share the builds and the symptom. */
export function example(name: string, number: number): Example {
  const caseId = `case-${name}`
  const linearId = `FAC-${999_000 + number}`
  const root = { workspaceId: 'T0SYNTHETIC', channelId: CHANNEL, rootTs: `${1798700000 + number}.000100` } as const
  const creationEventId = `event-${name}`
  const handoff: Handoff = {
    workflow: WORKFLOW, workflowRunId: `workflow-${name}`, trigger: 'issue-created', creationEventId, linearId, caseId,
    sourceRoot: root, commentId: `comment-${name}`,
  }
  const pins = {
    baseCommit: '1'.repeat(40), candidateCommit: '2'.repeat(40),
    testFingerprint: `sha256:${'a'.repeat(64)}`, fixtureFingerprint: `sha256:${'b'.repeat(64)}`,
  }
  const run = (part: string, testedCommit: string, observation: Replay['base']['observation']): Replay['base'] => ({
    runId: `run-${name}-${part}`, profileId: `profile-${name}-${part}`, browser: 'chromium', testedCommit,
    testFingerprint: pins.testFingerprint, fixtureFingerprint: pins.fixtureFingerprint, observation,
    evidence: [`evidence://${name}/${part}.json`],
  })
  const symptom = 'body-lost-after-retry'
  return {
    manifest: {
      schema: 'case-dispatch.host/1', issuedAt: '2026-12-31T08:00:00Z', expiresAt: '2026-12-31T20:00:00Z',
      operations: ['reproduce', 'enqueue-repair', 'post-status'],
      caseId, linearId, root, ...pins, surface: 'draft-editor', symptom, symptomIs: 'violation',
      candidateOwner: 'candidate-owner', maintenanceOwner: 'maintenance-owner', scope: ['inferOS/apps/draft-screen'],
      budget: { attempts: 3, minutes: 30 },
    },
    event: {
      schema: 'case-dispatch.event/1', deliveryId: `delivery-${name}`, caseId,
      post: {
        ...root, messageTs: root.rootTs, author: 'person', mirrored: false,
        permalink: `https://synthetic.slack.com/archives/${CHANNEL}/p${root.rootTs.replace('.', '')}`,
      },
      issue: { linearId, project: PROJECT, labels: [LABEL], creationEventId, sourceRoot: root },
      handoff,
      report: { title: '[DEMO] Draft body disappears', text: '[DEMO] I retried a save and the body was gone.' },
    },
    handoff,
    replay: {
      attempts: [run('a', pins.candidateCommit, { kind: 'symptom', symptom }), run('b', pins.candidateCommit, { kind: 'symptom', symptom })],
      base: run('base', pins.baseCommit, { kind: 'no-symptom' }),
    },
  }
}

/** Pins the manifest as the host would. A real pin must be stored apart from the manifest. */
export function pin(manifest: unknown): PinnedManifest {
  const text = JSON.stringify(manifest)
  return { text, pinnedDigest: manifestDigest(text) }
}

const call = z.object({ kind: z.enum(['origin', 'replay', 'job', 'status']), key: z.string(), reference: z.string(), request: z.unknown() })
type Call = z.infer<typeof call>

/** Every effect so far, in order. */
export const readCalls = (path: string): Call[] => !existsSync(path) ? []
  : readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => call.parse(JSON.parse(line)))

const recorder = (path: string) => (kind: Call['kind'], key: string, request: unknown) => {
  const reference = `${kind}-${readCalls(path).filter((entry) => entry.kind === kind).length + 1}`
  appendFileSync(path, `${JSON.stringify({ kind, key, reference, request })}\n`)
  return { reference }
}

const fakeOutbox = (path: string, kind: 'job' | 'status'): Outbox<unknown> => ({
  async find(key) {
    const earlier = readCalls(path).find((entry) => entry.kind === kind && entry.key === key)
    return earlier ? { status: 'found', reference: earlier.reference } : { status: 'absent' }
  },
  async send(key, request) { return recorder(path)(kind, key, request) },
})

/** The source thread, which can also read back what it holds. */
export const fakeThread = (path: string): FollowUpThread => ({
  ...fakeOutbox(path, 'status'),
  async read(reference) { return readCalls(path).find((entry) => entry.kind === 'status' && entry.reference === reference)?.request },
})

/** Stand-ins that keep their state in a file, so they outlive a dispatcher that stops or is killed. */
export function fakeServices(path: string, { replay, event, handoff }: Example): Effects {
  const record = recorder(path)
  return {
    async verifyOrigin(expected) {
      record('origin', '', expected)
      const { sourceRoot: root, linearId, creationEventId, workflow, trigger, workflowRunId, commentId } = handoff
      const label = event.issue.labels.includes(LABEL) ? LABEL : 'none'
      return { root, linearId, project: event.issue.project, label, creationEventId, workflow, trigger, workflowRunId, commentId }
    },
    async reproduce(request) {
      record('replay', '', request)
      return replay
    },
    repairQueue: fakeOutbox(path, 'job'),
    sourceThread: fakeThread(path),
  }
}
