import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Release } from '../../domains/change-approval/index.ts'
import { EXIT } from '../shared/verdict.ts'
import { findProtectedEdits, isSource, type Edit } from './protected.ts'

export { EXIT }

const LAW = 'inferOS-workflow-03-import-fences'
export const APPROVAL_LABEL = 'protected-change-approved'

export interface Range {
  base: string
  /** Leave out to check the working tree, including files not yet added. */
  head?: string | undefined
  /** A maintainer has approved this exact change. Findings are still listed. */
  approved?: boolean
}

/**
 * Checks everything that changed since `head` left `base`, and returns an exit code. With `decide`,
 * only its answer can release a protected change.
 */
export function runDiffCheck(
  root: string, { base, head, approved = false }: Range, print: (line: string) => void, decide?: () => Release,
): number {
  try {
    const edits = readEdits(root, base, head)
    const findings = findProtectedEdits(edits)
    for (const { path, rule, message } of findings) print(`${path} ${rule}: ${message}`)
    if (findings.length === 0) {
      print(`${LAW}: passed, no protected change in ${edits.length} files`)
      return EXIT.clean
    }
    if (decide !== undefined) {
      const answer = decide()
      if (answer.release) {
        print(`${LAW}: passed, a signed decision approved ${findings.length} protected change(s), operation ${answer.operationId}`)
        return EXIT.clean
      }
      if (answer.reason === 'state-unavailable') throw new Error('the state of the pull request is not known')
      print(`${LAW}: failed, ${findings.length} protected change(s) without a valid approval: ${answer.reason}. See inferOS/docs/change-approval.md`)
      return EXIT.violation
    }
    if (approved) {
      print(`${LAW}: passed, a maintainer approved ${findings.length} protected change(s)`)
      return EXIT.clean
    }
    print(`${LAW}: failed, ${findings.length} protected change(s). A maintainer can review them and add the label ${APPROVAL_LABEL}.`)
    return EXIT.violation
  } catch (error) {
    print(`${LAW}: incomplete, ${error instanceof Error ? error.message : String(error)}`)
    return EXIT.incomplete
  }
}

/** Reads what changed since `head`, or the working tree, left `base`. */
export function readEdits(root: string, base: string, head: string | undefined): Edit[] {
  const git = (...args: string[]) => execFileSync(
    'git', ['-C', root, ...args], { encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 })
  const commit = (name: string) => git('rev-parse', '--verify', '--end-of-options', `${name}^{commit}`).trim()

  const tip = head === undefined ? undefined : commit(head)
  const start = git('merge-base', commit(base), tip ?? 'HEAD').trim()
  // Without rename detection a move is a deletion and an addition, so both paths are checked.
  const fields = git('diff', '--name-status', '--no-renames', '-z', start, ...(tip === undefined ? [] : [tip]), '--').split('\0')
  const edits: Edit[] = []
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const status = fields[index]
    const path = fields[index + 1]
    if (status === undefined || path === undefined) continue
    edits.push({
      path,
      before: status === 'A' || !isSource(path) ? '' : git('show', `${start}:${path}`),
      after: status === 'D' || !isSource(path) ? '' : readAfter(path),
    })
  }
  if (tip === undefined) {
    for (const path of git('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean)) {
      edits.push({ path, before: '', after: isSource(path) ? readAfter(path) : '' })
    }
  }
  return edits

  function readAfter(path: string): string {
    if (tip !== undefined) return git('show', `${tip}:${path}`)
    return lstatSync(join(root, path)).isFile() ? readFileSync(join(root, path), 'utf8') : ''
  }
}
