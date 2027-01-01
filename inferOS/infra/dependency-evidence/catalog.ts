/** Asks the repository's own catalog command, which reads only what was merged to `origin/main`. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const COMMAND = fileURLToPath(new URL('../../tooling/curated-libraries/cli.ts', import.meta.url))

const answer = z.object({
  result: z.enum(['match', 'review', 'blocked', 'invalid', 'unavailable']),
  reason: z.string().optional(),
  /** The commit whose catalog gave the answer. */
  base: z.string().optional(),
  reviewPR: z.number().optional(),
})

export type CatalogAnswer = z.infer<typeof answer>

/** Looks up one proposed use in the repository at `root`. No usable answer is `unavailable`, never a match. */
export function lookUpInCatalog(root: string, use: unknown): CatalogAnswer {
  const scratch = mkdtempSync(join(tmpdir(), 'library-use-'))
  try {
    const request = join(scratch, 'request.json')
    writeFileSync(request, JSON.stringify(use))
    const { stdout, stderr, status } = spawnSync(process.execPath, [COMMAND, 'check', request], { cwd: root, encoding: 'utf8', timeout: 30_000 })
    const value: unknown = JSON.parse(stdout.trim() === '' ? stderr : stdout)
    const parsed = answer.parse(value)
    // The exit code is the command's verdict. Text that disagrees with it is not an answer.
    return (parsed.result === 'match') === (status === 0) ? parsed : { result: 'unavailable' }
  } catch {
    return { result: 'unavailable' }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
