import type { DraftStore, DraftTransaction } from './adapter.ts'
import {
  saveDraftInput,
  type Drafts,
  type DraftsOptions,
  type SaveDraftInput,
  type SaveDraftResult,
} from './types.ts'

/** The drafts operations over any store. The order of the steps in a save lives only here. */
export function createDrafts(store: DraftStore, { maySave }: DraftsOptions): Drafts {
  return {
    async saveDraft(input) {
      const parsed = saveDraftInput.safeParse(input)
      if (!parsed.success) {
        // Stryker disable next-line StringLiteral: equivalent: every input field is top level, so a path has at most one part and nothing is joined.
        const issues = parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message }))
        return { ok: false, error: { code: 'invalid_payload', issues } }
      }
      // Before the store is opened, so a denied caller cannot replay an earlier success.
      if (!maySave(parsed.data.draftId)) return { ok: false, error: { code: 'denied' } }
      return store.transact((tx) => commitSave(tx, parsed.data))
    },
    async loadDraft(draftId) {
      return store.transact((tx) => tx.findDraft(draftId))
    },
  }
}

function commitSave(tx: DraftTransaction, request: SaveDraftInput): SaveDraftResult {
  // Before the revision check: a retry of a completed save always looks stale.
  const earlier = tx.findOperation(request.operationKey)
  if (earlier) {
    return isSameRequest(earlier.request, request)
      ? { ok: true, revision: earlier.revision }
      : { ok: false, error: { code: 'operation_conflict' } }
  }

  const { draftId, expectedRevision, title, body } = request
  const currentRevision = tx.findDraft(draftId)?.revision ?? 0
  if (currentRevision !== expectedRevision) {
    return { ok: false, error: { code: 'stale_revision', currentRevision } }
  }

  const revision = currentRevision + 1
  tx.putDraft({ draftId, revision, title, body })
  tx.recordOperation({ request, revision })
  return { ok: true, revision }
}

function isSameRequest(a: SaveDraftInput, b: SaveDraftInput): boolean {
  return (
    a.draftId === b.draftId &&
    a.expectedRevision === b.expectedRevision &&
    a.title === b.title &&
    a.body === b.body
  )
}
