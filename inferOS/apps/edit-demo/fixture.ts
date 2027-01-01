import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { handoffs, reportSchema } from './handoff.ts'

const source = join(import.meta.dirname, '../../..')
const CLI = 'inferOS/tooling/verify/cli.ts'
const INDEX = 'index-v1.sqlite'

/** Repeats pnpm's links. The packages behind them stay where they are and are only read. */
function linkPackages(root: string) {
  for (const folder of ['.', 'inferOS', 'scripts']) {
    const [from, to] = [join(source, folder, 'node_modules'), join(root, folder, 'node_modules')]
    if (!existsSync(from)) throw new Error('packages are not installed; see inferOS/docs/local-development.md')
    mkdirSync(to)
    for (const name of readdirSync(from)) {
      if (name === '.pnpm') symlinkSync(join(from, name), join(to, name))
      else if (!name.startsWith('.')) cpSync(join(from, name), join(to, name), { recursive: true, verbatimSymlinks: true })
    }
  }
}

/** Copies the duplicate index, so that sample code never enters the one all worktrees share. */
async function copyIndex(to: string) {
  const shared = process.env['INFEROS_DUPLICATES_CACHE']
    || join(process.env['XDG_CACHE_HOME'] || join(homedir(), '.cache'), 'inferos', 'duplicates')
  mkdirSync(to)
  // Without them the duplicate check reports that it could not run, which the demo then shows.
  if (existsSync(join(shared, 'models'))) symlinkSync(join(shared, 'models'), join(to, 'models'))
  if (!existsSync(join(shared, INDEX))) return
  const index = new DatabaseSync(join(shared, INDEX), { readOnly: true })
  try {
    await backup(index, join(to, INDEX))
  } finally {
    index.close()
  }
}

/** A throwaway clone of the committed HEAD that runs its own unmodified verifier. */
export async function createFixture() {
  const started = performance.now()
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-edit-demo-'))
  const root = join(scratch, 'clone')
  const cache = join(scratch, 'duplicates')
  const dispose = () => rmSync(scratch, { recursive: true, force: true })
  const git = (...args: string[]) =>
    execFileSync('git', ['--no-optional-locks', '-C', root, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  const node = (...args: string[]) => {
    const began = performance.now()
    const result = spawnSync(process.execPath, args, {
      cwd: root, encoding: 'utf8', timeout: 300_000, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, INFEROS_DUPLICATES_CACHE: cache },
    })
    if (result.error) throw result.error
    return { exitCode: result.status, output: result.stdout + result.stderr, milliseconds: Math.round(performance.now() - began) }
  }
  const write = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
  }
  /** How much the duplicate check has stored. It grows only when a check met content it had not seen. */
  const cachedRows = () => {
    if (!existsSync(join(cache, INDEX))) return 0
    const index = new DatabaseSync(join(cache, INDEX), { readOnly: true })
    try {
      const row = index.prepare('SELECT (SELECT count(*) FROM files) + (SELECT count(*) FROM vectors) AS rows').get()
      return Number(row?.['rows'])
    } finally {
      index.close()
    }
  }

  try {
    execFileSync('git', ['clone', '--quiet', '--shared', '--no-checkout', source, root], { stdio: 'pipe' })
    git('checkout', '--quiet', '--detach', execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim())
    linkPackages(root)
    await copyIndex(cache)
  } catch (error) {
    dispose()
    throw error
  }
  const base = git('rev-parse', 'HEAD')

  /** Applies one edit, runs the stages the verifier selects for it, and times the wait for its answer. */
  const check = (edit: () => void) => {
    const rows = cachedRows()
    const file = join(scratch, 'report.json')
    rmSync(file, { force: true })
    const began = performance.now()
    edit()
    const editMs = performance.now() - began
    const run = node(CLI, 'fast', '--base', base, '--report', file)
    if (!existsSync(file)) throw new Error(`the verifier wrote no report: ${run.output.slice(-300)}`)
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'))
    const report = reportSchema.parse(json)
    const handoff = handoffs(report)
    const waitMs = Math.round(performance.now() - began)
    return {
      report,
      result: {
        verdict: report.status, exitCode: run.exitCode,
        timing: {
          waitMs, editMs: Math.round(editMs), stagesMs: report.milliseconds,
          outsideStagesMs: Math.max(0, waitMs - Math.round(editMs) - report.milliseconds),
          duplicateIndex: cachedRows() > rows ? 'miss' : 'warm',
          stages: Object.fromEntries(report.stages.map(({ id, milliseconds }) => [id, milliseconds])),
        },
        handoff,
      },
    }
  }

  return {
    root, base, write, node, check, dispose,
    remove: (files: Record<string, string>) => {
      for (const path of Object.keys(files)) rmSync(join(root, path), { force: true })
    },
    setupMs: Math.round(performance.now() - started),
    /** Changed checks would make every verdict above worthless. */
    checksUnchanged: () => git('status', '--porcelain', '--', 'inferOS/tooling') === '',
    /** Deletes the link to the compiler in the clone only. */
    removeCompiler: () => {
      const link = join(root, 'inferOS/node_modules/typescript')
      if (!lstatSync(link).isSymbolicLink()) throw new Error('the compiler is not a link')
      rmSync(link)
    },
  }
}
export type Fixture = Awaited<ReturnType<typeof createFixture>>
