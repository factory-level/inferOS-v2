import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const root = join(import.meta.dirname, '../../..')

/** Inspect this checkout without changing the index. By default every tracked and untracked path counts. */
export function checkoutRevision(paths: readonly string[] = []) {
  const options = { cwd: root, encoding: 'utf8', stdio: 'pipe' } as const
  const head = execFileSync('git', ['--no-optional-locks', 'rev-parse', '--verify', 'HEAD'], options).trim()
  const status = execFileSync('git', ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal', '--', ...paths], options)
  return { head, clean: !status }
}

/** Report a source revision only when the same clean checkout was observed at both ends of the run. */
export function beginEvidence(read = checkoutRevision) {
  const before = read()
  return () => {
    const after = read()
    const clean = before.clean && after.clean && before.head === after.head
    return { head: before.head, clean, sourceRevision: clean ? before.head : null }
  }
}
