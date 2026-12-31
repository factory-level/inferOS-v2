// What CI said about changes that no local hook had seen. FAC-497 and FAC-505 opened these pull
// requests to prove it, and closed them. This reads GitHub's own record of them and changes nothing.

import { z } from 'zod'
import { execute } from './execute.ts'
import type { RunRecord } from './records.ts'

type Say = (line: string) => void

const REPOSITORY = 'factory-level/inferOS-v2'
const PIPELINE = 'inferOS-workflow-11-one-pipeline'
const IMPORTS = 'inferOS-workflow-03-import-fences (imports)'
const PROTECTED_FILES = 'inferOS-workflow-03-import-fences (protected files)'

export interface CiCase {
  id: string
  issue: string
  title: string
  pullRequest: number
  commit: string
  /** The conclusion each check must have reached. */
  checks: Readonly<Record<string, 'success' | 'failure'>>
  /** The run that counts, whose log must hold each of `shows`. Another pull request can check the same commit. */
  log?: { run: number; shows: readonly string[] }
}

export const CI_CASES: readonly CiCase[] = [
  {
    id: 'ci-fences-pass', issue: 'FAC-497', title: 'CI lets an ordinary change through both law 3 jobs',
    pullRequest: 12, commit: 'efdf6ffa03a214194e859e41f44ecfbd7f5c4469',
    checks: { [IMPORTS]: 'success', [PROTECTED_FILES]: 'success' },
  },
  {
    id: 'ci-fences-fail', issue: 'FAC-497', title: 'CI refuses a prohibited import and an unapproved protected edit',
    pullRequest: 12, commit: 'bc48b0c2f78ff1e533b1c7ad9b58596f04882db6',
    checks: { [IMPORTS]: 'failure', [PROTECTED_FILES]: 'failure' },
  },
  {
    id: 'ci-no-hook', issue: 'FAC-505', title: 'CI blocks and names mistakes that no local hook saw',
    pullRequest: 18, commit: 'd86a95a912d986a265cace1d4fab85e162725c4f', checks: { [PIPELINE]: 'failure' },
    log: {
      run: 52900633467,
      shows: ['inferOS/libs/planted-mistake-type.ts:1 TS2322', 'inferOS/libs/planted-mistake-any.ts:1 explicit-any', 'inferOS checks: FAIL'],
    },
  },
  {
    id: 'ci-failing-test', issue: 'FAC-505', title: 'CI blocks and names one failing test',
    pullRequest: 19, commit: '15fdc2c0c3cd18d6f47562d5808fc93ebabe9c2c', checks: { [PIPELINE]: 'failure' },
    log: { run: 52901513770, shows: ['inferOS/libs/planted-mistake.test.ts failed: planted mistake', 'inferOS checks: FAIL'] },
  },
  {
    id: 'ci-clean', issue: 'FAC-505', title: 'The whole pipeline passes in CI on clean code',
    pullRequest: 17, commit: '6084573055039e58f941108120e824259b99009c', checks: { [PIPELINE]: 'success' },
    log: { run: 52905691973, shows: ['inferOS checks: pass. 19 passed, 0 failed, 0 did not run'] },
  },
]

const checkRuns = z.object({
  check_runs: z.array(z.object({ name: z.string(), html_url: z.string(), status: z.string(), conclusion: z.string().nullable() })),
})

async function gh(...args: string[]): Promise<string> {
  const { code, output } = await execute(['gh', ...args], { cwd: process.cwd(), minutes: 3 })
  if (code !== 0) throw new Error(`gh ${args[0] ?? ''} failed: ${output.slice(-300)}`)
  return output
}

export async function readCiCase(item: CiCase, say: Say): Promise<Omit<RunRecord, 'at'>> {
  const started = performance.now()
  const url = `https://github.com/${REPOSITORY}/pull/${item.pullRequest}`
  say(`\n${item.title}\n  ${url}, commit ${item.commit.slice(0, 9)}`)
  const answer: unknown = JSON.parse(await gh('api', `repos/${REPOSITORY}/commits/${item.commit}/check-runs?per_page=100`))
  const runs = checkRuns.parse(answer).check_runs
    .filter(({ html_url }) => item.log === undefined || html_url.includes(`/runs/${item.log.run}/`))
  // Without a cited run, every run of the check has to agree.
  const found = Object.entries(item.checks).map(([name, expected]) => {
    const answers = runs.filter((run) => run.name === name)
      .map(({ status, conclusion }) => (status === 'completed' ? conclusion ?? 'none' : status))
    const seen = [...new Set(answers)].join(' and ') || 'no run'
    say(`  ${name}: ${seen}, expected ${expected}`)
    return { name, expected, seen }
  })
  const log = item.log === undefined ? '' : await gh('run', 'view', String(item.log.run), '-R', REPOSITORY, '--log')
  const missing = (item.log?.shows ?? []).filter((text) => !log.includes(text))
  for (const text of item.log?.shows ?? []) say(`  run ${item.log?.run ?? ''} ${missing.includes(text) ? 'does NOT say' : 'says'}: ${text}`)

  const right = found.every(({ seen, expected }) => seen === expected) && missing.length === 0
  const answered = found.every(({ seen }) => seen === 'success' || seen === 'failure')
  const result = right ? 'passed' : answered ? 'failed' : 'unverified'
  say(`  ${result.toUpperCase()}`)
  return {
    key: item.id, issue: item.issue, client: 'none', commit: item.commit,
    command: 'node inferOS/tooling/m0-proof/cli.ts ci',
    expected: [...found.map(({ name, expected }) => `${name}: ${expected}`), ...(item.log?.shows ?? [])].join('; '),
    observed: [...found.map(({ name, seen }) => `${name}: ${seen}`), ...missing.map((text) => `the log does not say ${text}`)].join('; '),
    seconds: (performance.now() - started) / 1000, attempts: 1, intervention: 'none',
    evidence: item.log === undefined ? url : `https://github.com/${REPOSITORY}/actions/runs/${item.log.run}`, result,
  }
}
