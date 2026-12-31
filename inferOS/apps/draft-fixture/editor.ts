import type { Drafts, SaveDraftInput } from '../../domains/drafts/index.ts'

export type EditorStatus = 'saved' | 'changed elsewhere' | 'not valid' | 'not allowed'

/** Caller 1: one person editing one draft, saving as they go. */
export function openEditor(drafts: Drafts, draftId: string, newKey: () => string) {
  let revision = 0
  let unconfirmed: SaveDraftInput | undefined

  return {
    async reload() {
      const draft = await drafts.loadDraft(draftId)
      revision = draft?.revision ?? 0
      unconfirmed = undefined
      return draft
    },
    /** If this throws, call it again with the same text to retry the same save. */
    async save(title: string, body: string): Promise<EditorStatus> {
      if (unconfirmed?.title !== title || unconfirmed.body !== body) {
        unconfirmed = { draftId, expectedRevision: revision, operationKey: newKey(), title, body }
      }
      const result = await drafts.saveDraft(unconfirmed)
      unconfirmed = undefined
      if (result.ok) {
        revision = result.revision
        return 'saved'
      }
      if (result.error.code === 'denied') return 'not allowed'
      return result.error.code === 'invalid_payload' ? 'not valid' : 'changed elsewhere'
    },
  }
}
