/**
 * For storage adapters in infra/ only. Callers use index.ts.
 */
import { guardDrafts } from './guard.ts'
import { createDrafts as createUnguardedDrafts } from './save.ts'
import type { Draft, DraftsOptions, GuardedDrafts, SaveDraftInput } from './types.ts'

export { guardDrafts } from './guard.ts'
export { draft, saveDraftInput } from './types.ts'
export type { Draft, Drafts, DraftsOptions, GuardedDrafts, SaveDraftInput } from './types.ts'

/** A completed save, kept so that a retry returns the first result. */
export interface SavedOperation {
  request: SaveDraftInput
  revision: number
}

export interface DraftTransaction {
  findDraft(draftId: string): Draft | undefined
  findOperation(operationKey: string): SavedOperation | undefined
  putDraft(draft: Draft): void
  recordOperation(operation: SavedOperation): void
}

export interface DraftStore {
  /**
   * Runs `work` with no other transaction in between. Keeps all of its writes, or none if it
   * throws. `work` is synchronous so that nothing can interleave with it.
   */
  transact<T>(work: (tx: DraftTransaction) => T): T
  /** How many statements the database has run for this store so far. Left out if it cannot say. */
  countQueries?(): number
}

/** The drafts operations over any store, with their rules checked as they run. */
export function createDrafts(store: DraftStore, options: DraftsOptions): GuardedDrafts {
  return guardDrafts(createUnguardedDrafts, store, options)
}
