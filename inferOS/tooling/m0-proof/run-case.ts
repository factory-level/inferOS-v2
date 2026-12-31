import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fingerprint } from '../verify/repository.ts'
import { execute, type Outcome } from './execute.ts'
import type { Law, Case } from './matrix.ts'
import type { RunRecord } from './records.ts'
import { cut, evidence, wrapCommand } from './show.ts'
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

/** Runs one case in the clone, then again without its mistake, and leaves the clone as it was. */
export async function runCase(
  law: Law, item: Case, workspace: Workspace, say: Say, showAll: boolean,
): Promise<Omit<RunRecord, 'at'>> {
  const { root, commit, restore } = workspace
  const started = performance.now()
  say(`${item.kind === 'good' ? 'GOOD' : 'BAD '}  ${item.title}`)
  for (const line of wrapCommand(item.command)) say(line)
  if (item.input !== undefined) say(cut(`    input: ${item.input}`, ''))
  const finish = (result: Result, observed: string, corrected?: string): Omit<RunRecord, 'at'> => ({
    key: item.id, issue: law.issue, client: 'none', commit, command: item.command.join(' '),
    expected: [`exit ${item.exit}`, ...item.shows].join('; '), observed, ...(corrected !== undefined && { corrected }),
    seconds: (performance.now() - started) / 1000, attempts: 1, intervention: 'none', result,
  })

  const [program, script = ''] = item.command
  if (program === 'node' && !existsSync(join(root, script))) {
    say('  NO VERDICT: this check is not in the commit under test')
    return finish('unverified', 'the check is not in this commit')
  }
  const onLine = (line: string) => { if (showAll) say(`  | ${publishable(line)}`) }

  let outcome: Outcome
  let treeChanged = false
  try {
    try {
      item.plant?.(root)
    } catch (error) {
      const reason = `could not prepare it: ${error instanceof Error ? error.message : String(error)}`
      say(`  NO VERDICT: ${publishable(reason)}`)
      return finish('unverified', reason)
    }
    const before = item.keepsTree ? fingerprint(root) : ''
    outcome = await execute(item.command, {
      cwd: root, onLine, ...(item.env && { env: item.env(root) }), ...(item.input !== undefined && { input: item.input }),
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
  if (!showAll) for (const line of evidence(publishable(outcome.output), item.shows)) say(line)
  const exit = `exit ${outcome.code ?? 'by signal'}${item.exitNote === undefined ? '' : ` (${item.exitNote})`}`

  let corrected: string | undefined
  if (item.kind === 'bad' && (item.plant || item.env)) {
    const { code } = await execute(item.command, { cwd: root, onLine })
    restore()
    corrected = `exit ${code ?? 'by signal'}`
    if (code !== 0) {
      if (result === 'passed') result = code === 1 ? 'failed' : 'unverified'
      problems = [...problems, `without the mistake it still gave ${corrected}`]
    }
  }

  const meaning = item.kind === 'good' ? 'accepted' : `caught by ${law.rule}`
  if (result === 'passed') {
    say(`  ${exit}: ${meaning}${corrected === undefined ? '' : `. Without the mistake: ${corrected}`}`)
  } else say(`  ${result === 'failed' ? 'WRONG' : 'NO VERDICT'}: ${problems.join('; ')}`)
  return finish(result, problems.length === 0 ? 'as expected' : problems.join('; '), corrected)
}
