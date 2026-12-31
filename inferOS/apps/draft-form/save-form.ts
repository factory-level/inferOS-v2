import type { Drafts, SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'
import { checkDraftForm, type DraftFormValues } from './generated/form-fields.ts'
import { suggestTitle } from './generated/suggest-title.ts'

export type SaveFormResult = SaveDraftResult | { ok: false; problems: ReturnType<typeof checkDraftForm> }

/** Handwritten: joins the generated form to the drafts operation. Suggests a title if it is blank. */
export async function saveForm(
  drafts: Drafts,
  target: Pick<SaveDraftInput, 'draftId' | 'expectedRevision' | 'operationKey'>,
  { title, body }: DraftFormValues,
): Promise<SaveFormResult> {
  const values = { title: title.trim() === '' ? suggestTitle(body) : title, body }
  const problems = checkDraftForm(values)
  return problems.length > 0 ? { ok: false, problems } : drafts.saveDraft({ ...target, ...values })
}
