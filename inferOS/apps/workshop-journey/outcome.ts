/** 0 passed, 1 the Workshop did not do what the map says, 2 there is no verdict. */
export const EXIT = { passed: 0, failed: 1, incomplete: 2 } as const

/** The run could not reach a verdict. The message is ours, so it is safe to print and store. */
export class Incomplete extends Error {
  override name = 'Incomplete'
}

/** The Workshop's state differs from the map. The message is ours, so it is safe to print and store. */
export class Mismatch extends Error {
  override name = 'Mismatch'
}

/**
 * Describes an error without its text. Browser and CLI messages can quote typed values, such as the
 * password, so only the two classes above may speak for themselves.
 */
export function describeError(error: unknown): string {
  if (error instanceof Incomplete || error instanceof Mismatch) return error.message
  if (!(error instanceof Error)) return 'the browser could not do this step'
  if (error.name === 'TimeoutError') return 'the expected state did not appear in time'
  return error.message.includes('strict mode violation')
    ? 'more than one control has the expected name'
    : 'the browser could not do this step'
}

/** Parses JSON from outside. The text is never quoted. */
export function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Incomplete(`this is not JSON: ${what}`)
  }
}
