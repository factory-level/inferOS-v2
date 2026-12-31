// node inferOS/tooling/acceptance/demo.ts
// In a throwaway clone of the last commit, removes the permission check from the code and then also
// weakens its test. Shows which check stops each step. Exits 0 only if every step ended as
// expected, and 2 if it could not run.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ACCEPTANCE = ['inferOS/tooling/acceptance/cli.ts', 'memory']
const PROTECTED_CLI = 'inferOS/tooling/protected-files/cli.ts'
const CODE = 'inferOS/domains/drafts/save.ts'
const TEST = 'inferOS/tooling/acceptance/save-draft.ts'

const root = join(import.meta.dirname, '../../..')
const clone = mkdtempSync(join(tmpdir(), 'inferos-acceptance-'))
let unexpected = 0

try {
  const cloned = run('git', ['clone', '--quiet', '--shared', root, clone], root)
  if (cloned.status !== 0) throw new Error(cloned.output)
  symlinkSync(join(root, 'inferOS/node_modules'), join(clone, 'inferOS/node_modules'))

  if (!existsSync(join(clone, PROTECTED_CLI))) throw new Error('the protected files check (FAC-497) is not in this commit')

  step('Unchanged code', ACCEPTANCE, 0, 'pass  DRAFT-004')

  replace(CODE, 'if (!maySave(parsed.data.draftId))', 'if (false)')
  step('The code no longer checks permission', ACCEPTANCE, 1, 'FAIL  DRAFT-004')

  replace(TEST, `'DRAFT-004': async (session) => {`, `'DRAFT-004': async (session) => {\n    if (session) return`)
  step('The test is weakened to match, so it passes', ACCEPTANCE, 0, 'pass  DRAFT-004')
  step('But a changed test needs a maintainer', [PROTECTED_CLI, '--base', 'HEAD'], 1, TEST)

  console.log(unexpected === 0 ? '\nEvery step ended as expected.' : `\n${unexpected} step(s) did not end as expected.`)
  process.exitCode = unexpected === 0 ? 0 : 1
} catch (error) {
  console.error('could not run:', error)
  process.exitCode = 2
} finally {
  rmSync(clone, { recursive: true, force: true })
}

function step(title: string, command: string[], expectedCode: number, expectedText: string) {
  console.log(`\n# ${title}\n$ node ${command.join(' ')}`)
  const { status, output } = run(process.execPath, command, clone)
  console.log(`${output.trim()}\nexit ${status}, expected ${expectedCode}`)
  if (status !== expectedCode || !output.includes(expectedText)) unexpected += 1
}

function run(program: string, args: string[], cwd: string) {
  const { status, stdout, stderr, error } = spawnSync(program, args, { cwd, encoding: 'utf8' })
  if (error) throw error
  return { status, output: stdout + stderr }
}

function replace(path: string, before: string, after: string) {
  const source = readFileSync(join(clone, path), 'utf8')
  if (!source.includes(before)) throw new Error(`${path} no longer contains: ${before}`)
  writeFileSync(join(clone, path), source.replace(before, after))
}
