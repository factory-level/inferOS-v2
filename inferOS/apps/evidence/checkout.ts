/** A throwaway checkout of one commit. Mistakes are planted here and nowhere else. */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import type { Identity } from '../../libs/evidence/index.ts'
import type { Case, Change } from './cases.ts'

/** What tells agents, checks and CI how to judge. A change to any of it makes earlier runs history. */
const POLICY = [
  'AGENTS.md', 'REVIEW.md', 'ESCALATION_RULES.md', '.claude', '.codex', '.agents', '.github',
  'inferOS/AGENTS.md', 'inferOS/CLAUDE.md', 'inferOS/tooling', 'inferOS/docs/requirements',
]
const WITH_PACKAGES = ['', 'inferOS', 'scripts', 'packages/workshop-frontend']
const TIME_LIMIT_MS = 600_000

const shortHash = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16)

/** The full ID of a branch, tag, commit or `commit:path`. Never read as an option. Throws when there is none. */
export const objectId = (root: string, name: string): string =>
  execFileSync('git', ['rev-parse', '--verify', '--end-of-options', name], { cwd: root, encoding: 'utf8' }).trim()

/** Changes with every case, planted mistake and line of the runner, so that older runs stop counting. */
export const runnerFingerprint = (): string =>
  shortHash(...['cases.ts', 'checkout.ts', 'run.ts'].map((file) => readFileSync(join(import.meta.dirname, file), 'utf8')))

/** What a run on `commit` is recorded under, with this runner and this machine's tools. */
export function identify(root: string, commit: string): Identity {
  return {
    commit,
    policy: shortHash(execFileSync('git', ['ls-tree', '-r', commit, '--', ...POLICY], { cwd: root, encoding: 'utf8' })),
    fixtures: runnerFingerprint(),
    tools: [
      `node ${process.versions.node}`, execFileSync('git', ['--version'], { encoding: 'utf8' }).trim(),
      `${process.platform}-${process.arch}`, `lockfile ${objectId(root, `${commit}:pnpm-lock.yaml`).slice(0, 12)}`,
    ].join(', '),
  }
}

export interface Outcome {
  /** Null when it was stopped. */
  code: number | null
  output: string
  seconds: number
}

type Command = Pick<Case, 'args' | 'input' | 'surroundings' | 'task' | 'folder'>

export interface Checkout {
  root: string
  run(command: Command): Promise<Outcome>
  change(changes: readonly Change[]): void
  restore(): void
  remove(): void
}

/**
 * Clones `commit` into the temporary folder and lends it the packages installed here. Nothing is
 * installed, so the commit needs the lockfile that these packages came from.
 */
export function createCheckout(source: string, commit: string): Checkout {
  const installed = execFileSync('git', ['hash-object', 'pnpm-lock.yaml'], { cwd: source, encoding: 'utf8' }).trim()
  if (objectId(source, `${commit}:pnpm-lock.yaml`) !== installed) {
    throw new Error('the candidate has another lockfile than this checkout, so its packages are not installed here')
  }
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-evidence-'))
  const root = join(scratch, 'checkout')
  const remove = () => rmSync(scratch, { recursive: true, force: true })
  const restore = () => {
    execFileSync('git', ['reset', '--quiet', '--hard', commit], { cwd: root })
    execFileSync('git', ['clean', '--quiet', '-fd'], { cwd: root })
  }
  try {
    execFileSync('git', ['clone', '--quiet', '--shared', '--no-checkout', source, root])
    execFileSync('git', ['checkout', '--quiet', '--detach', commit], { cwd: root })
    for (const folder of WITH_PACKAGES) lendPackages(join(source, folder, 'node_modules'), join(root, folder, 'node_modules'))
  } catch (error) {
    remove()
    throw error
  }
  return {
    root, restore, remove,
    change: (changes) => changes.forEach((change) => apply(root, change)),
    run: (command) => execute(root, command, {
      ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', FAST_CHECK_SEED: '1',
      INFEROS_POLICY_LOG: join(scratch, 'decisions.jsonl'),
      ...(command.surroundings === 'no-index' && { INFEROS_DUPLICATES_CACHE: join(scratch, 'no-index') }),
      ...(command.surroundings === 'no-browser' && { PLAYWRIGHT_BROWSERS_PATH: join(scratch, 'no-browser') }),
      ...(command.surroundings === 'no-programs' && { PATH: join(scratch, 'no-programs') }),
      ...(command.surroundings === 'fake-clients' && {
        PATH: `${join(root, 'inferOS/tooling/agent-task/fixtures/bin')}${delimiter}${process.env['PATH'] ?? ''}`,
      }),
    }),
  }
}

/** Copies the links, which are relative, so that workspace packages resolve inside the checkout. */
function lendPackages(from: string, to: string): void {
  if (!existsSync(from)) return
  mkdirSync(to, { recursive: true })
  const store = join(from, '.pnpm')
  cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: (path) => path !== store })
  if (existsSync(store)) symlinkSync(store, join(to, '.pnpm'))
}

function apply(root: string, change: Change): void {
  if ('remove' in change) {
    rmSync(join(root, change.remove))
  } else if ('append' in change) {
    appendFileSync(join(root, change.append), change.text)
  } else if ('write' in change) {
    mkdirSync(dirname(join(root, change.write)), { recursive: true })
    writeFileSync(join(root, change.write), change.text)
  } else {
    const file = join(root, change.replace)
    const text = readFileSync(file, 'utf8')
    if (!text.includes(change.from)) throw new Error(`${change.replace} no longer holds the text to change`)
    writeFileSync(file, text.replace(change.from, () => change.to))
  }
}

function execute(root: string, { args, input, task, folder = '' }: Command, env: NodeJS.ProcessEnv): Promise<Outcome> {
  const started = performance.now()
  // The worktree of a task has no packages, so the tool itself still comes from the checkout.
  const [script = '', ...rest] = args
  const [cwd, command] = task === undefined ? [join(root, folder), args] : [join(`${root}-worktrees`, task), [join(root, script), ...rest]]
  const child = spawn(process.execPath, command, {
    cwd, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: TIME_LIMIT_MS, killSignal: 'SIGKILL',
  })
  let output = ''
  const keep = (chunk: string) => { output = (output + chunk).slice(-1_000_000) }
  child.stdout.setEncoding('utf8').on('data', keep)
  child.stderr.setEncoding('utf8').on('data', keep)
  // A tool that never reads its input closes the pipe early.
  child.stdin.on('error', () => {})
  child.stdin.end(input ?? '')
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, output, seconds: (performance.now() - started) / 1000 }))
  })
}

/** Takes personal and temporary paths out of a line, and shortens it. */
export function publishable(line: string, root: string): string {
  const scratch = basename(dirname(root))
  const clean = line.trim()
    .replaceAll(new RegExp(`[^\\s'"(]*${scratch}(?:/checkout)?`, 'g'), '<checkout>')
    .replaceAll(homedir(), '~')
  return clean.length > 160 ? `${clean.slice(0, 159)}…` : clean
}
