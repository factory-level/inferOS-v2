import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyExceptions, parseExceptions } from './exceptions.ts'
import { findEscapes, type Finding } from './escapes.ts'
import { loadProject, settingFindings, uncheckedFiles } from './project.ts'
import { changedUpstreamSettings } from './upstream-settings.ts'

/** What the exit code says. Anything but `clean` must block. */
export const EXIT = { clean: 0, violation: 1, incomplete: 2 } as const

const LAW = 'inferOS-workflow-10-strict-types'

/** Where the reviewed exceptions are listed, from the repository root. */
export const EXCEPTIONS_FILE = 'inferOS/tooling/strict-types/exceptions.json'

/**
 * Checks every fork-owned source file in the repository at `root` and returns an exit code. A check
 * that cannot reach a verdict is `incomplete`, never clean. Findings name the place, not the code.
 */
export function runCheck(root: string, print: (line: string) => void): number {
  let findings: Finding[]
  let checked: number
  try {
    const exceptions = parseExceptions(readFileSync(join(root, EXCEPTIONS_FILE), 'utf8'))
    const project = loadProject(root)
    checked = project.files.length
    findings = [
      ...settingFindings(project),
      ...uncheckedFiles(project),
      ...changedUpstreamSettings(root),
      ...applyExceptions(findEscapes(project), exceptions, EXCEPTIONS_FILE),
    ]
  } catch (error) {
    print(`${LAW}: incomplete, ${error instanceof Error ? error.message : String(error)}`)
    return EXIT.incomplete
  }
  for (const { file, line, rule, message } of findings) print(`${file}:${line} ${rule}: ${message}`)
  print(findings.length === 0
    ? `${LAW}: passed, ${checked} files checked`
    : `${LAW}: failed, ${findings.length} violation(s) in ${checked} files`)
  return findings.length === 0 ? EXIT.clean : EXIT.violation
}
