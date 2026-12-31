import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXCEPTIONS, type Exception } from './exceptions.ts'
import { judge, LAW, placeOf, type Violation, type Workspace } from './fences.ts'
import { findReferences } from './references.ts'
import { aliasProblems, loadWorkspace } from './workspace.ts'

/** What the exit code says. Anything but `clean` must block. */
export const EXIT = { clean: 0, violation: 1, incomplete: 2 } as const

export interface Finding extends Violation {
  file: string
  line: number
  /** The module as the import spells it, when the finding is about an import. */
  specifier?: string
}

const SOURCE = /\.[cm]?[jt]sx?$/
const EXCEPTIONS_FILE = 'inferOS/tooling/import-fences/exceptions.ts'

/** Checks the imports of one file. `file` is its path from the repository root. */
export function checkSource(file: string, text: string, workspace: Workspace): Finding[] {
  const from = placeOf(file)
  if (from === 'unplaced') {
    return [{ file, line: 1, rule: 'unplaced-file', message: 'code goes in apps/, infra/, domains/, libs/ or tooling/' }]
  }
  return findReferences(file, text).flatMap(({ specifier, line }): Finding[] => {
    if (specifier === undefined) {
      return from === 'upstream' || from === 'tooling'
        ? []
        : [{ file, line, rule: 'hidden-import', message: 'name the module in a plain string so it can be checked' }]
    }
    const violation = judge(file, specifier, workspace)
    return violation ? [{ file, line, specifier, ...violation }] : []
  })
}

/** Whether a reviewed exception covers a finding. */
export function isExcepted(finding: Finding, exceptions: readonly Exception[]): boolean {
  return exceptions.some(({ file, specifier }) => file === finding.file && specifier === finding.specifier)
}

/** Checks the whole repository at `root` and returns an exit code. */
export function runCheck(
  root: string, print: (line: string) => void, exceptions: readonly Exception[] = EXCEPTIONS,
): number {
  try {
    const { checked, findings } = checkRepository(root)
    if (checked === 0) throw new Error('no source files found under inferOS/')
    const stale = exceptions
      .filter((exception) => !findings.some((finding) => isExcepted(finding, [exception])))
      .map(({ file, specifier }): Finding => ({
        file: EXCEPTIONS_FILE, line: 1, rule: 'stale-exception', message: `remove the entry for ${specifier} in ${file}: it matches nothing`,
      }))
    const broken = [...findings.filter((finding) => !isExcepted(finding, exceptions)), ...stale]
    for (const { file, line, rule, specifier, message } of broken) {
      print(`${file}:${line} ${rule}: ${specifier === undefined ? '' : `'${specifier}': `}${message}`)
    }
    print(broken.length === 0
      ? `${LAW}: passed, ${checked} files checked`
      : `${LAW}: failed, ${broken.length} violation(s) in ${checked} files`)
    return broken.length === 0 ? EXIT.clean : EXIT.violation
  } catch (error) {
    print(`${LAW}: incomplete, ${error instanceof Error ? error.message : String(error)}`)
    return EXIT.incomplete
  }
}

function checkRepository(root: string): { checked: number; findings: Finding[] } {
  const workspace = loadWorkspace(root)
  const findings: Finding[] = []
  let checked = 0
  for (const file of listFiles(root)) {
    const entry = lstatSync(join(root, file), { throwIfNoEntry: false })
    if (!entry) continue // Deleted, but not yet staged.
    const isOurs = placeOf(file) !== 'upstream'
    if (isOurs && entry.isSymbolicLink()) {
      findings.push({ file, line: 1, rule: 'hidden-alias', message: 'a symbolic link gives a file a second path; import the real one' })
    }
    if (!entry.isFile()) continue
    // Tooling may import anything in the fork, and keeps whole sample projects as fixtures.
    if (isOurs && placeOf(file) !== 'tooling') findings.push(...aliasProblems(root, file).map((problem) => ({ file, line: 1, ...problem })))
    if (!SOURCE.test(file)) continue
    const text = readFileSync(join(root, file), 'utf8')
    if (isOurs) checked++
    // An upstream file cannot reach the fork without naming it, so the others need no parsing.
    else if (!/inferos/i.test(text)) continue
    findings.push(...checkSource(file, text, workspace))
  }
  return { checked, findings }
}

/** Every file that is tracked, or that `git add` would add. */
function listFiles(root: string): string[] {
  const output = execFileSync(
    'git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 })
  return [...new Set(output.split('\0').filter(Boolean))]
}
