import {
  createDrafts,
  type Draft,
  type Drafts,
  type DraftsOptions,
  type DraftStore,
  type SavedOperation,
} from '../../domains/drafts/adapter.ts'

export interface MemoryDraftState {
  drafts: Map<string, Draft>
  operations: Map<string, SavedOperation>
}

export function createMemoryDrafts(options?: DraftsOptions): Drafts {
  return createDrafts(createMemoryDraftStore({ drafts: new Map(), operations: new Map() }), options)
}

/** Works on copies and keeps them only if the whole transaction succeeds. */
export function createMemoryDraftStore(state: MemoryDraftState): DraftStore {
  return {
    transact(work) {
      const drafts = new Map(state.drafts)
      const operations = new Map(state.operations)
      const result = work({
        findDraft: (draftId) => drafts.get(draftId),
        findOperation: (operationKey) => operations.get(operationKey),
        putDraft: (draft) => void drafts.set(draft.draftId, draft),
        recordOperation: (operation) => void operations.set(operation.request.operationKey, operation),
      })
      state.drafts = drafts
      state.operations = operations
      return result
    },
  }
}
