// The hook runs in worktrees that have no node_modules yet, so it cannot use zod.

export type JsonObject = Record<string, unknown>

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parses text that must hold a JSON object. The error does not quote the text. */
export function parseObject(text: string): JsonObject {
  const value: unknown = JSON.parse(text)
  if (!isObject(value)) throw new Error('expected a JSON object')
  return value
}

/** The value if it is text, or an empty string. */
export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
