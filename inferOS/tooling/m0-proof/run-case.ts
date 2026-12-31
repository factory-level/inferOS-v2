import { fingerprint } from '../verify/repository.ts'
import { execute, type Outcome } from './execute.ts'
import type { Law, Case } from './matrix.ts'
import type { RunRecord } from './records.ts'
import { publishable, type Workspace } from './workspace.ts'

type Say = (line: string) => void
export type Result = RunRecord['result']

/** Compares a run with what was expected. A tool that could not run gives no verdict either way. */
export function judge(
  expected: Pick<Case, 'exit' | 'shows'>, { code, output }: Pick<Outcome, 'code' | 'output'>,
): { result: Result; problems: string[] } {
  const problems = expected.shows.filter((text) => !output.includes(text)).map((text) => `it did not print "${text}"`)
  if (code !== expected.exit) problems.unshift(`exit ${code ?? 'by signal'}, expected ${expected.exit}`)
  if (problems.length === 0) return { result: 'passed', problems }
  return { result: code === null || (code === 2 && expected.exit !== 2) ? 'unverified' : 'failed', problems }
}

/** Runs one case in the clone, then its corrected version, and leaves the clone as it was. */
export async function runCase(law: Law, item: Case, workspace: Workspace, say: Say): Promise<Omit<RunRecord, 'at'>> {
  const { root, commit, restore } = workspace
  say(`\n${item.kind === 'good' ? 'GOOD' : 'BAD '}  ${item.title}`)

  const show = async (command: readonly string[], options: { env?: Record<string, string>; input?: string } = {}) => {
    say(`$ ${command.join(' ')}`)
    return execute(command, { cwd: root, ...options, onLine: (line) => say(`  | ${publishable(line)}`) })
  }

  let outcome: Outcome
  let treeChanged = false
  try {
    item.plant?.(root)
    const before = item.keepsTree ? fingerprint(root) : ''
    outcome = await show(item.command, {
      ...(item.env && { env: item.env(root) }),
      ...(item.input !== undefined && { input: item.input }),
    })
    treeChanged = item.keepsTree === true && fingerprint(root) !== before
  } finally {
    restore()
  }
  let { result, problems } = judge(item, outcome)
  if (treeChanged) {
    result = 'failed'
    problems = [...problems, 'it changed the checkout']
  }

  let corrected: string | undefined
  let seconds = outcome.seconds
  const again = item.corrected ?? (item.kind === 'bad' && (item.plant || item.env) ? item.command : undefined)
  if (again !== undefined) {
    say('      Corrected:')
    const rerun = await show(again)
    restore()
    seconds += rerun.seconds
    corrected = `exit ${rerun.code ?? 'by signal'}`
    if (rerun.code !== 0) {
      if (result === 'passed') result = rerun.code === 1 ? 'failed' : 'unverified'
      problems = [...problems, `the corrected version gave ${corrected}`]
    }
  }

  const meaning = item.kind === 'good' ? 'accepted' : `caught by ${law.rule}`
  say(result === 'passed' ? `OK    ${meaning}` : `${result === 'failed' ? 'WRONG' : 'NO VERDICT'}  ${problems.join('; ')}`)
  return {
    key: item.id, issue: law.issue, client: 'none', commit, command: item.command.join(' '),
    expected: [`exit ${item.exit}`, ...item.shows].join('; '),
    observed: problems.length === 0 ? 'as expected' : problems.join('; '),
    ...(corrected !== undefined && { corrected }),
    seconds, attempts: 1, intervention: 'none', result,
  }
}
