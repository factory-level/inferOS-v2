/**
 * What saving drafts must do, computed a second way: from one list of accepted saves. A draft's
 * revision is how many of them were for that draft. Written from docs/save-draft.md. It may import
 * types only, so it cannot repeat a mistake in the code it checks.
 */
import { isDeepStrictEqual } from 'node:util'
import type { Draft, SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'

export function createDraftModel() {
  const accepted: SaveDraftInput[] = []
  let allowed = true
  const savesOf = (draftId: string, upTo = accepted.length) =>
    accepted.slice(0, upTo).filter((save) => save.draftId === draftId)

  return {
    /** From now on the caller may not save. */
    deny(): void {
      allowed = false
    },
    /** The result a valid save must have. */
    save(input: SaveDraftInput): SaveDraftResult {
      if (!allowed) return { ok: false, error: { code: 'denied' } }
      const position = accepted.findIndex((save) => save.operationKey === input.operationKey)
      if (position >= 0) {
        return isDeepStrictEqual(accepted[position], input)
          ? { ok: true, revision: savesOf(input.draftId, position + 1).length }
          : { ok: false, error: { code: 'operation_conflict' } }
      }
      const currentRevision = savesOf(input.draftId).length
      if (input.expectedRevision !== currentRevision) {
        return { ok: false, error: { code: 'stale_revision', currentRevision } }
      }
      accepted.push(input)
      return { ok: true, revision: currentRevision + 1 }
    },
    load(draftId: string): Draft | undefined {
      const saves = savesOf(draftId)
      const latest = saves.at(-1)
      return latest && { draftId, revision: saves.length, title: latest.title, body: latest.body }
    },
  }
}
