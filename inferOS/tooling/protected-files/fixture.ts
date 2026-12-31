import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** A throwaway repository with one commit, for the tests and the demo. */
export interface Fixture {
  root: string
  /** The first commit. */
  base: string
  git(...args: string[]): string
  put(path: string, content: string): void
  /** Commits everything and returns the new commit. */
  commit(): string
  remove(): void
}

export function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'inferos-protected-'))
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  const commit = () => {
    git('add', '--all')
    git('commit', '-q', '-m', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  put('.github/workflows/check.yml', 'name: check\n')
  put('inferOS/libs/a.ts', 'export const a = 1\n')
  return { root, base: commit(), git, put, commit, remove: () => rmSync(root, { recursive: true, force: true }) }
}
