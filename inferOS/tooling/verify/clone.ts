// Throwaway checkouts for the proofs.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from './process.ts'
import { git } from './repository.ts'

/** Checks out the committed HEAD of `root` at `clone`, with the packages the checks need. */
export async function makeClone(root: string, clone: string): Promise<string> {
  git(root, 'clone', '--quiet', '--shared', '--no-checkout', root, clone)
  git(clone, 'checkout', '--quiet', '--detach', git(root, 'rev-parse', 'HEAD'))
  await installPackages(clone)
  return clone
}

/** Runs `prove` with a clone of `root` and the scratch folder around it, then deletes both. */
export async function withProofClone<T>(
  root: string, name: string, prove: (clone: string, scratch: string) => Promise<T>,
): Promise<T> {
  const cache = join(homedir(), '.cache', 'inferos')
  mkdirSync(cache, { recursive: true })
  // Not in the temp folder, which both sandboxes treat differently from a project.
  const scratch = mkdtempSync(join(cache, `${name}-`))
  try {
    return await prove(await makeClone(root, join(scratch, 'clone')), scratch)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** Installs what the checks need, and nothing else. */
export async function installPackages(checkout: string): Promise<void> {
  const install = await runProcess('pnpm', [
    'install', '--frozen-lockfile', '--prefer-offline', '--filter', 'cloudflare-os', '--filter', '@inferos/core...',
  ], { cwd: checkout, timeoutMilliseconds: 300_000 })
  if (install.code !== 0) throw new Error(`pnpm install failed: ${install.output.slice(-500)}`)
}
