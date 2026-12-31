import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { redact } from '../agent-task/redact.ts'
import { findGitDirectory } from '../agent-task/worktree.ts'
import { git } from '../git.ts'
import { hasCode } from '../shared/files.ts'
import { CRITICAL } from './critical.ts'
import { readEdits } from './diff.ts'
import { findProtectedEdits, type Finding } from './protected.ts'

const MAX_FILES_LISTED = 40

/**
 * Asks for one review of everything in this checkout that a maintainer has to approve before merge.
 * Returns what to tell the person, or undefined if there is nothing or they were already told. Other
 * edits do not ask again. It stops no work, and is not an approval.
 */
export function raiseRequest(root: string, base: string, checks: string): string | undefined {
  const findings = findProtectedEdits(readEdits(root, base, undefined))
  if (findings.length === 0) return undefined
  const branch = git(root, ['branch', '--show-current']) || 'detached HEAD'
  const id = identify(root, [branch, base], findings)
  const summary = `Decision needed before merge: ${findings.length} change(s) on ${branch} need a maintainer's review.`
  const folder = join(findGitDirectory(root), 'inferos', 'change-requests')
  const file = join(folder, `${id}.md`)
  try {
    mkdirSync(folder, { recursive: true })
    writeFileSync(file, redact(render({ id, branch, base, head: git(root, ['rev-parse', 'HEAD']), checks, findings })), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    // `mkdir` reports EEXIST too, when something else is in the folder's place.
    if (hasCode(error, 'EEXIST') && existsSync(file)) return undefined
    return redact(`${summary} The request could not be saved: ${error instanceof Error ? error.message : String(error)}`)
  }
  return redact(`${summary} Read ${file}`)
}

/** Changes only when the files under review do, so that routine edits do not ask again. */
function identify(root: string, change: readonly string[], findings: readonly Finding[]): string {
  const hash = createHash('sha256').update(JSON.stringify(change))
  for (const path of [...new Set(findings.map((finding) => finding.path))].toSorted()) {
    const stats = lstatSync(join(root, path), { throwIfNoEntry: false })
    const content = stats?.isFile() ? createHash('sha256').update(readFileSync(join(root, path))).digest('hex') : ''
    hash.update(JSON.stringify([path, stats?.mode ?? 0, content]))
  }
  return hash.digest('hex').slice(0, 32)
}

interface Details {
  id: string
  branch: string
  base: string
  head: string
  checks: string
  findings: readonly Finding[]
}

function render({ id, branch, base, head, checks, findings }: Details): string {
  const effects = CRITICAL.filter(({ effect }) => findings.some(({ rule }) => rule === `critical-${effect}`))
  const listed = findings.slice(0, MAX_FILES_LISTED).map(({ path, rule, message }) => `- ${JSON.stringify(path)} ${rule}: ${message}`)
  const omitted = findings.length - listed.length
  return `# Decision needed: ${branch}

- Request: ${id}
- Operation: merge
- Base: ${base}
- Head: ${head}, plus any uncommitted changes
- Checks: ${checks}

## What changes, and why a person decides

${listed.join('\n')}${omitted > 0 ? `\n- and ${omitted} more` : ''}

## Who is affected, and what a revert leaves behind

${effects.map(({ effect, affects, rollback }) => `- ${effect}: ${affects}. ${rollback}`).join('\n') || '- Later changes that rely on these files. Reverting the commit restores them.'}

## Read the diff

In the worktree: \`git diff ${base}\`. Files not added yet show in \`git status\`.

## Recommended decision

**Request changes**, unless the diff shows the intended effect and its tests cover a refused case.

Decide on the pull request, for its exact head and base: approve once, request changes or reject.
This file is a notice. It approves nothing, and neither does an agent's answer.
`
}
