// @generated Do not edit. Synthetic example: it stands in for model output, and no model was called.

export function suggestTitle(body: string): string {
  const line = body.split('\n').map((text) => text.trim()).find((text) => text !== '')
  return line === undefined ? 'Untitled' : line.slice(0, 60)
}
