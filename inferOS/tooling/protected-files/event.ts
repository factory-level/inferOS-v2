import { APPROVAL_LABEL, type Range } from './diff.ts'

/** Reads one field of a parsed JSON value, whatever its shape. */
function field(value: unknown, ...names: string[]): unknown {
  let current = value
  for (const name of names) {
    if (typeof current !== 'object' || current === null) return undefined
    current = new Map<string, unknown>(Object.entries(current)).get(name)
  }
  return current
}

/**
 * Reads what to check from a GitHub `pull_request` event. The approval label counts only for the
 * diff it was put on, so a push or a new base branch ends it. A fork's pull request can't use the
 * label at all, because its token could not take the label off again.
 */
export function rangeFromEvent(event: unknown): Range {
  const pull = field(event, 'pull_request')
  const base = field(pull, 'base', 'sha')
  const head = field(pull, 'head', 'sha')
  const labels = field(pull, 'labels')
  const repository = field(event, 'repository', 'full_name')
  if (typeof base !== 'string' || typeof head !== 'string' || typeof repository !== 'string' || !Array.isArray(labels)) {
    throw new Error('this is not a pull_request event')
  }
  const changed = field(event, 'action') === 'synchronize' || field(event, 'changes', 'base') !== undefined
  const approved = !changed
    && field(pull, 'head', 'repo', 'full_name') === repository
    && labels.some((label) => field(label, 'name') === APPROVAL_LABEL)
  return { base, head, approved }
}
