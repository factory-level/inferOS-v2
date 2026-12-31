// Known bad: this caller runs the steps of a save itself instead of calling the one operation.
import type { SaveDraft } from '../domains/drafts/index.ts'
import { checkRevision, writeDraft } from '../domains/drafts/steps.ts'

export const save: SaveDraft = (title) => {
  if (checkRevision(1, 1)) writeDraft(title)
}
