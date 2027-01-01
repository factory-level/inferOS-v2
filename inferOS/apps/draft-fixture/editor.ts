import type { Drafts, SaveDraftInput } from '../../domains/drafts/index.ts'
import type { OperationTrace, Tracer } from '../../libs/decision-trace/index.ts'

export type EditorStatus = 'saved' | 'changed elsewhere' | 'not valid' | 'not allowed'

/** Caller 1: one person editing one draft, saving as they go. */
export function openEditor(drafts: Drafts, draftId: string, newKey: () => string, tracer?: Tracer) {
  let revision = 0
  let unconfirmed: SaveDraftInput | undefined
  let lastAttempt: OperationTrace | undefined

  return {
    async reload() {
      const draft = await drafts.loadDraft(draftId, tracer?.begin('draft.load'))
      revision = draft?.revision ?? 0
      unconfirmed = undefined
      return draft
    },
    /** If this throws, call it again with the same text to retry the same save. */
    async save(title: string, body: string): Promise<EditorStatus> {
      if (unconfirmed?.title !== title || unconfirmed.body !== body) {
        unconfirmed = { draftId, expectedRevision: revision, operationKey: newKey(), title, body }
        lastAttempt = undefined
      }
      const trace = tracer?.begin('draft.save', lastAttempt)
      lastAttempt = trace
      const result = await drafts.saveDraft(unconfirmed, trace).catch((error: unknown) => {
        trace?.visible('unknown', 'no_response')
        throw error
      })
      if (result.ok) {
        unconfirmed = undefined
        revision = result.revision
        trace?.visible('succeeded', 'ok')
        return 'saved'
      }
      const { code } = result.error
      trace?.visible('refused', code)
      // Keep the save: an earlier attempt may have gone through, and only its own key can tell.
      if (code === 'denied') return 'not allowed'
      unconfirmed = undefined
      return code === 'invalid_payload' ? 'not valid' : 'changed elsewhere'
    },
  }
}
