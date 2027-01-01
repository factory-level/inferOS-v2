/** The made-up case of the walkthrough and the tests. */
import type { Action, Manifest, Trial } from './contract.ts'
import { ROLES } from './contract.ts'
import { BUILDS } from './simulated.ts'

const budget = { maxActions: 30, maxMs: 30_000 }

const lostReply: Action[] = [
  { kind: 'fill', field: 'title', value: 'Gate notes' }, { kind: 'drop-next-reply' },
  { kind: 'save', via: 'click' }, { kind: 'retry', via: 'click' }, { kind: 'reload' },
]

export const exampleManifest: Manifest = {
  schema: 'trial-manifest/v1',
  caseId: 'CASE-17',
  linearId: 'FAC-569',
  slackThread: 'C0SYNTHETIC:1700000000.000100',
  reportedSymptom: 'saved-value-survives-reload:visible=body:persisted=body',
  candidate: BUILDS.candidate,
  base: BUILDS.base,
  agentUnderTest: null,
  fixture: {
    name: 'two-drafts',
    openDraft: 'D-17',
    drafts: [
      { draftId: 'D-17', saved: { title: 'Site notes', body: 'Bring a ladder.' } },
      { draftId: 'D-18', saved: null },
    ],
    inputs: {
      title: ['Gate notes', 'Roof notes', 'Yard notes'],
      body: ['Bring a torch.', 'Bring gloves.', 'Bring two ropes.'],
    },
  },
  trials: ROLES.map((role, index): Trial => ({ role, seed: index + 1, planner: { kind: 'scripted' }, budget })),
  limits: { workers: 3, totalActions: 150, modelCalls: 0, cleanupMs: 5_000 },
  pastFailures: [lostReply],
}
