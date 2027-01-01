import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunIdentity } from './identity.ts'
import { openTrials, type Trials, type TrialsOptions } from './trials.ts'

export const KEY = 'ada/garden/marker'
/** Made up. No repository has these commits. */
const COMMITS = { one: '1'.repeat(40), two: '2'.repeat(40) }

/** Two made-up worktrees with different builds, and an empty trial root, in one disposable folder. */
export function createFixture() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'inferos-trial-state-')))
  const worktrees = { one: join(folder, 'worktree-one'), two: join(folder, 'worktree-two') }
  for (const [name, worktree] of Object.entries(worktrees)) {
    mkdirSync(join(worktree, 'dist'), { recursive: true })
    writeFileSync(join(worktree, '.git'), 'gitdir: nowhere\n')
    writeFileSync(join(worktree, 'dist', 'app.js'), `export const revision = '${name}'\n`)
    writeFileSync(join(worktree, 'uncommitted.txt'), 'work in progress\n')
  }
  const baseline: unknown = JSON.parse(readFileSync(join(import.meta.dirname, 'baseline.json'), 'utf8'))
  return {
    folder, worktrees, baseline,
    root: join(folder, 'trials'),
    open: (options: TrialsOptions = {}) => openTrials(join(folder, 'trials'), options),
    /** Both worktrees use the same owner and workspace names on purpose. */
    createRun: (trials: Trials, which: keyof typeof worktrees = 'one', budget = { maxAttempts: 20, maxMs: 120_000 }) =>
      trials.createRun({
        worktree: worktrees[which], candidateCommit: COMMITS[which], buildFolder: join(worktrees[which], 'dist'),
        owner: 'ada', workspace: 'garden', baseline, budget,
      }),
    remove: () => rmSync(folder, { recursive: true, force: true }),
  }
}

/** Runs `abandon.ts` until it is killed. Returns the signal that ended it. */
export async function abandon(root: string, run: RunIdentity, point: string): Promise<unknown> {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'abandon.ts'), root, JSON.stringify(run), point],
    { stdio: 'ignore' })
  const [, signal]: unknown[] = await once(child, 'exit')
  return signal
}
