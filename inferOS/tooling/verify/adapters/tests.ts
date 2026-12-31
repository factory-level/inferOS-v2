import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { z } from 'zod'
import { excerpt, runInstalled } from './tool.ts'

const testReport = z.object({
  success: z.boolean(),
  numTotalTests: z.number(),
  testResults: z.array(z.object({
    name: z.string(),
    status: z.string(),
    assertionResults: z.array(z.object({ fullName: z.string(), status: z.string() })),
  })),
})

/** Reads Vitest's JSON report. Failure messages stay out of it, because they can quote source. */
export function readTestReport(root: string, text: string): string[] {
  const json: unknown = JSON.parse(text)
  const { success, numTotalTests, testResults } = testReport.parse(json)
  const cases = testResults.flatMap(({ name, assertionResults }) =>
    assertionResults.map(({ fullName, status }) => ({ place: relative(root, name), fullName, status })))
  const failed = cases.filter(({ status }) => status === 'failed')
    .map(({ place, fullName }) => `${place} failed: ${fullName}`)
  const brokenFiles = testResults
    .filter(({ status, assertionResults }) =>
      status === 'failed' && !assertionResults.some((each) => each.status === 'failed'))
    .map(({ name }) => `${relative(root, name)} failed outside its tests`)
  if (failed.length + brokenFiles.length > 0) return [...failed, ...brokenFiles]

  // Everything else that is not a pass means part of the suite reached no verdict.
  const unrun = cases.filter(({ status }) => status !== 'passed')
  if (unrun[0] !== undefined) {
    throw new Error(`${unrun.length} skipped test(s), such as ${unrun[0].place}: ${unrun[0].fullName}`)
  }
  if (numTotalTests === 0) throw new Error('no tests were found')
  if (!success) throw new Error('Vitest reported an error outside the tests')
  return []
}

export async function check(root: string): Promise<string[]> {
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-tests-'))
  try {
    const file = join(scratch, 'report.json')
    const result = runInstalled(
      root, 'inferOS', { name: 'vitest', bin: 'vitest' },
      ['run', '--reporter=json', `--outputFile=${file}`], join(root, 'inferOS'))
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      throw new Error(`Vitest wrote no report, ${excerpt(result)}`)
    }
    const violations = readTestReport(root, text)
    if (violations.length === 0 && result.code !== 0) throw new Error(`Vitest, ${excerpt(result)}`)
    return violations
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
