// Throwaway checkouts for the proofs.

import { runProcess } from './process.ts'
import { git } from './repository.ts'

/** Checks out the committed HEAD of `root` at `clone`, with the packages the checks need. */
export async function makeClone(root: string, clone: string): Promise<string> {
  git(root, 'clone', '--quiet', '--shared', '--no-checkout', root, clone)
  git(clone, 'checkout', '--quiet', '--detach', git(root, 'rev-parse', 'HEAD'))
  await installPackages(clone)
  return clone
}

/** Installs what the checks need, and nothing else. */
export async function installPackages(checkout: string): Promise<void> {
  const install = await runProcess('pnpm', [
    'install', '--frozen-lockfile', '--prefer-offline', '--filter', 'cloudflare-os', '--filter', '@inferos/core...',
  ], { cwd: checkout, timeoutMilliseconds: 300_000 })
  if (install.code !== 0) throw new Error(`pnpm install failed: ${install.output.slice(-500)}`)
}
