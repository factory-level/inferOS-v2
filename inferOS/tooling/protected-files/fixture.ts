import { execFileSync } from 'node:child_process'
import { createTemporaryFolder, type TemporaryFolder } from '../shared/files.ts'

/** A throwaway repository with one commit, for the tests and the demo. */
export interface Fixture extends TemporaryFolder {
  /** The first commit. */
  base: string
  git(...args: string[]): string
  /** Commits everything and returns the new commit. */
  commit(): string
}

export function createFixture(): Fixture {
  const folder = createTemporaryFolder('inferos-protected-')
  const { root, put } = folder
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()
  const commit = () => {
    git('add', '--all')
    git('commit', '-q', '-m', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  put('.github/workflows/check.yml', 'name: check\n')
  put('inferOS/libs/a.ts', 'export const a = 1\n')
  return { ...folder, base: commit(), git, commit }
}
