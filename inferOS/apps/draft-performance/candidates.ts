/** Versions of the drafts service to measure: the real one, and ones with a planted mistake. */
import type { Drafts, SaveDraftResult } from '../../domains/drafts/index.ts'
import type { Meter } from '../../infra/performance/meter.ts'

export const CANDIDATES = [
  'current',
  /** Loads the draft after each successful save and does nothing with it. */
  'extra-read',
  /** Each call takes 60 ms longer. Only a simulated clock can be slowed down. */
  'slow-service',
  /** Faster: it answers a retry from memory and never asks whether the caller may still save. */
  'skips-permission',
  /** Saves again under a key of its own. */
  'writes-twice',
  /** Hides a reused key by saving the changed content under another one. */
  'hides-conflict',
] as const

export type CandidateName = (typeof CANDIDATES)[number]

export function plantMistake(name: CandidateName, drafts: Drafts, { spend }: Meter): Drafts {
  if (name === 'current') return drafts
  const answers = new Map<string, SaveDraftResult>()
  const delay = () => {
    if (name === 'slow-service') spend(60)
  }
  return {
    async saveDraft(input, trace) {
      delay()
      const known = answers.get(input.operationKey)
      if (known) return known
      const result = await drafts.saveDraft(input, trace)
      if (name === 'extra-read' && result.ok) await drafts.loadDraft(input.draftId)
      if (name === 'skips-permission' && result.ok) answers.set(input.operationKey, result)
      const again = (expectedRevision: number) =>
        drafts.saveDraft({ ...input, expectedRevision, operationKey: `${input.operationKey}-again` })
      if (name === 'writes-twice' && result.ok) await again(result.revision)
      if (name === 'hides-conflict' && !result.ok && result.error.code === 'operation_conflict') {
        return again((await drafts.loadDraft(input.draftId))?.revision ?? 0)
      }
      return result
    },
    async loadDraft(draftId, trace) {
      delay()
      return drafts.loadDraft(draftId, trace)
    },
  }
}
