import { isObject, textOf } from './json.ts'

/** One file change a client proposes. */
export interface ProposedEdit {
  /** As the client wrote it: absolute, or relative to the session's folder. */
  path: string
  /** The text being replaced, or undefined if the call does not show it. */
  before: string | undefined
  /** The text replacing it, or undefined if the file is deleted or moved away. */
  after: string | undefined
}

const FILE = /^\*\*\* (Add|Update|Delete) File: (.+)$/
const MOVE = /^\*\*\* Move to: (.+)$/

/**
 * Reads the file changes from an edit tool call: `Edit`, `Write` or `NotebookEdit` in Claude Code,
 * `apply_patch` in Codex. Texts are the changed parts, not whole files, except for `Write` and
 * added files. Other tools give an empty list. An edit call that names no file is an error.
 */
export function proposedEdits(tool: string, input: Record<string, unknown>): ProposedEdit[] {
  const text = (key: string) => (typeof input[key] === 'string' ? input[key] : undefined)
  if (tool === 'apply_patch') {
    const edits = readPatch(text('command') ?? '')
    if (edits.length === 0) throw new Error('patch names no files')
    return edits
  }
  if (!/^(?:Edit|MultiEdit|NotebookEdit|Write)$/.test(tool)) return []
  const path = text('file_path') ?? text('notebook_path')
  if (!path) throw new Error('edit names no file')
  if (tool === 'MultiEdit' && Array.isArray(input['edits'])) {
    return input['edits'].filter(isObject).map((edit) =>
      ({ path, before: textOf(edit['old_string']), after: textOf(edit['new_string']) }))
  }
  return [{
    path,
    before: text('old_string'),
    after: text('new_string') ?? text('content') ?? text('new_source'),
  }]
}

/** Reads the changes in an `apply_patch` body, wherever in `text` it starts. */
export function readPatch(text: string): ProposedEdit[] {
  const start = text.indexOf('*** Begin Patch')
  if (start < 0) return []
  const edits: ProposedEdit[] = []
  let current: { path: string; before: string[]; after: string[]; kind: string; to?: string } | undefined
  const finish = () => {
    if (current === undefined) return
    const { path, kind, to } = current
    const before = kind === 'Add' ? '' : kind === 'Delete' ? undefined : current.before.join('\n')
    const after = kind === 'Delete' ? undefined : current.after.join('\n')
    if (to === undefined) edits.push({ path, before, after })
    else edits.push({ path, before, after: undefined }, { path: to, before: '', after })
    current = undefined
  }
  for (const line of text.slice(start).split(/\r?\n/)) {
    const file = FILE.exec(line)
    const move = MOVE.exec(line)
    if (file) {
      finish()
      current = { kind: file[1] ?? '', path: (file[2] ?? '').trim(), before: [], after: [] }
    } else if (move && current) {
      current.to = (move[1] ?? '').trim()
    } else if (current && !line.startsWith('***') && !line.startsWith('@@')) {
      if (!line.startsWith('+')) current.before.push(line.slice(1))
      if (!line.startsWith('-')) current.after.push(line.slice(1))
    }
  }
  finish()
  return edits
}
