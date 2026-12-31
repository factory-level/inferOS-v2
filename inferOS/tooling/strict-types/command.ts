import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, reportVerdict } from '../shared/verdict.ts'
import { applyExceptions, parseExceptions } from './exceptions.ts'
import { findEscapes } from './escapes.ts'
import { loadProject, settingFindings, uncheckedFiles } from './project.ts'
import { changedUpstreamSettings } from './upstream-settings.ts'

export { EXIT }

const LAW = 'inferOS-workflow-10-strict-types'

/** Where the reviewed exceptions are listed, from the repository root. */
export const EXCEPTIONS_FILE = 'inferOS/tooling/strict-types/exceptions.json'

/**
 * Checks every fork-owned source file in the repository at `root` and returns an exit code. A check
 * that cannot reach a verdict is `incomplete`, never clean. Findings name the place, not the code.
 */
export function runCheck(root: string, print: (line: string) => void): number {
  return reportVerdict(LAW, print, () => {
    const exceptions = parseExceptions(readFileSync(join(root, EXCEPTIONS_FILE), 'utf8'))
    const project = loadProject(root)
    const findings = [
      ...settingFindings(project),
      ...uncheckedFiles(project),
      ...changedUpstreamSettings(root),
      ...applyExceptions(findEscapes(project), exceptions, EXCEPTIONS_FILE),
    ]
    return {
      checked: project.files.length,
      violations: findings.map(({ file, line, rule, message }) => `${file}:${line} ${rule}: ${message}`),
    }
  })
}
