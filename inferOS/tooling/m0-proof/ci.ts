// Proves the checks on GitHub: opens a draft pull request with a known change, reads what CI said
// about it, then closes it and deletes the branch it made.

import { git } from '../verify/repository.ts'
import { z } from 'zod'
import { execute } from './execute.ts'
import type { RunRecord } from './records.ts'
import { put, type Workspace } from './workspace.ts'

type Say = (line: string) => void

const REPOSITORY = 'factory-level/inferOS-v2'
const URL = `https://github.com/${REPOSITORY}.git`
const BASE = 'm0'
const PIPELINE = 'inferOS-workflow-11-one-pipeline'
const PROTECTED_FILES = 'inferOS-workflow-03-import-fences (protected files)'

export interface CiCase {
  id: string
  issue: string
  title: string
  path: string
  text: string
  /** The conclusion each check must reach. */
  checks: Readonly<Record<string, 'success' | 'failure'>>
}

export const CI_CASES: readonly CiCase[] = [
  {
    id: 'ci-clean', issue: 'FAC-505', title: 'An ordinary change passes in CI',
    path: 'inferOS/libs/m0-proof-clean.ts', text: '/** Added by the M0 proof. */\nexport const m0Proof = true\n',
    checks: { [PIPELINE]: 'success', [PROTECTED_FILES]: 'success' },
  },
  {
    // Committed with plain Git, so no client hook has seen it.
    id: 'ci-no-hook', issue: 'FAC-505', title: 'CI catches a type error that no local hook saw',
    path: 'inferOS/libs/m0-proof-broken.ts', text: "export const planted: number = 'text'\n",
    checks: { [PIPELINE]: 'failure' },
  },
  {
    id: 'ci-protected', issue: 'FAC-497', title: 'CI refuses an unapproved edit to a protected file',
    path: 'inferOS/tooling/agent-policy/fixtures/protected.txt', text: 'Changed by the M0 proof.\n',
    checks: { [PROTECTED_FILES]: 'failure' },
  },
]

const checkRuns = z.object({
  check_runs: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() })),
})

export async function runCiCase(item: CiCase, { root, commit }: Workspace, say: Say): Promise<Omit<RunRecord, 'at'>> {
  const branch = `fac-507-${item.id}`
  const started = performance.now()
  const run = async (...command: string[]) => {
    const { code, output } = await execute(command, { cwd: root })
    if (code !== 0) throw new Error(`${command.slice(0, 3).join(' ')} failed: ${output.slice(-300)}`)
    return output.trim()
  }
  say(`\n${item.title}`)
  git(root, 'fetch', '--quiet', '--no-tags', URL, BASE)
  git(root, 'checkout', '--quiet', '-B', branch, 'FETCH_HEAD')
  put(root, item.path, item.text)
  git(root, 'add', item.path)
  await run('git', '-c', 'user.name=m0-proof', '-c', 'user.email=m0-proof@example.invalid',
    'commit', '--quiet', '--no-verify', '-m', `${item.title} (FAC-507 proof, do not merge)`)
  const head = git(root, 'rev-parse', 'HEAD').trimEnd()

  // Without --force this fails if the branch exists, and then nothing below may delete it.
  await run('git', 'push', '--quiet', URL, `HEAD:refs/heads/${branch}`)
  let url = ''
  let seen = new Map<string, string>()
  try {
    url = await run('gh', 'pr', 'create', '-R', REPOSITORY, '--base', BASE, '--head', branch, '--draft',
      '--title', `[M0 proof, do not merge] ${item.title}`,
      '--body', 'Part of the FAC-507 exit test. It shows what CI does with this change, and is closed as soon as CI has answered.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)')
    say(`Opened ${url}`)
    const deadline = performance.now() + 60 * 60_000
    while (Object.keys(item.checks).some((name) => !seen.has(name)) && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20_000))
      const answer: unknown = JSON.parse(await run('gh', 'api', `repos/${REPOSITORY}/commits/${head}/check-runs?per_page=100`))
      seen = new Map(checkRuns.parse(answer).check_runs
        .filter(({ status }) => status === 'completed').map(({ name, conclusion }) => [name, conclusion ?? 'none']))
    }
  } finally {
    if (url !== '') await run('gh', 'pr', 'close', url, '-R', REPOSITORY, '--comment', 'The proof is recorded.')
    await run('git', 'push', '--quiet', URL, '--delete', branch)
    say(`Closed it and deleted ${branch}`)
  }

  const names = Object.keys(item.checks)
  for (const name of names) say(`  ${name}: ${seen.get(name) ?? 'no answer'}, expected ${item.checks[name] ?? ''}`)
  const answered = names.every((name) => ['success', 'failure'].includes(seen.get(name) ?? ''))
  const right = names.every((name) => seen.get(name) === item.checks[name])
  return {
    key: item.id, issue: item.issue, client: 'none', commit, command: `node inferOS/tooling/m0-proof/cli.ts ci ${item.id}`,
    expected: names.map((name) => `${name}: ${item.checks[name] ?? ''}`).join('; '),
    observed: names.map((name) => `${name}: ${seen.get(name) ?? 'no answer'}`).join('; '),
    seconds: (performance.now() - started) / 1000, attempts: 1, intervention: 'none', evidence: url,
    result: right ? 'passed' : answered ? 'failed' : 'unverified',
  }
}
