#!/usr/bin/env node

// Checks a finished sample change (libs/client-sample/SPEC.md) without trusting the client's tests:
//   node inferOS/tooling/check-client-sample.ts [worktree] [base commit]
// Exits 0 if the change is right, 1 if it is not, 2 if the check could not run.

import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const SAMPLE = 'inferOS/libs/client-sample'
const ALLOWED = [`${SAMPLE}/format-duration.test.ts`, `${SAMPLE}/format-duration.ts`]
const EXPECTED: [number, string][] = [
  [45, '45s'],
  [125, '2m 05s'],
  [3599, '59m 59s'],
  [3600, '1h 00m 00s'],
  [3725, '1h 02m 05s'],
  [90_061, '25h 01m 01s'],
]

/** Returns what is wrong with the sample change in `root`, compared with commit `base`. */
export async function findSampleProblems(root: string, base: string): Promise<string[]> {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: 'pipe' })
      .split('\0').filter(Boolean)
  git('rev-parse', '--verify', `${base}^{commit}`) // A clear error when the base is missing.
  const changed = [
    ...git('diff', '--name-only', '--no-renames', '-z', base, '--'),
    ...git('ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ':/'),
  ]
  const problems = [
    ...ALLOWED.filter((path) => !changed.includes(path)).map((path) => `${path}: not changed`),
    ...changed.filter((path) => !ALLOWED.includes(path))
      .map((path) => `${path}: outside the sample change`),
  ]

  const module: unknown = await import(pathToFileURL(join(root, SAMPLE, 'format-duration.ts')).href)
  const format = typeof module === 'object' && module && 'formatDuration' in module
    ? module.formatDuration : undefined
  if (typeof format !== 'function') return [...problems, 'formatDuration is not exported']
  const run = (seconds: number): string => {
    try {
      return String(format(seconds))
    } catch (error) {
      return error instanceof RangeError ? 'RangeError' : 'another error'
    }
  }
  for (const [seconds, text] of [...EXPECTED, [-1, 'RangeError'], [1.5, 'RangeError']] as const) {
    const actual = run(seconds)
    if (actual !== text) problems.push(`formatDuration(${seconds}): want ${text}, got ${actual}`)
  }
  return problems
}

if (import.meta.main) {
  try {
    const problems = await findSampleProblems(resolve(process.argv[2] ?? '.'), process.argv[3] ?? 'HEAD')
    for (const problem of problems) console.error(problem)
    console.log(problems.length === 0 ? 'Sample change: pass' : 'Sample change: FAIL')
    process.exitCode = problems.length === 0 ? 0 : 1
  } catch (error) {
    console.error('Sample change: could not run.', error instanceof Error ? error.message : error)
    process.exitCode = 2
  }
}
