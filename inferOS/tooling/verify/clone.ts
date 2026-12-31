// Throwaway checkouts for the proofs.

import { spawn } from 'node:child_process'
import { stageEnvironment } from './process.ts'
import { git } from './repository.ts'

/** Runs a program to its end and keeps everything it printed. */
export function run(
  command: string, args: string[], cwd: string, options: { env?: NodeJS.ProcessEnv; timeout?: number } = {},
): Promise<{ code: number | null; output: string }> {
  const child = spawn(command, args, { cwd, env: stageEnvironment(), ...options, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, output }))
  })
}

/** Checks out the committed HEAD of `root` at `clone`, with the packages the checks need. */
export async function makeClone(root: string, clone: string): Promise<string> {
  git(root, 'clone', '--quiet', '--shared', '--no-checkout', root, clone)
  git(clone, 'checkout', '--quiet', '--detach', git(root, 'rev-parse', 'HEAD').trimEnd())
  const install = await run('pnpm', [
    'install', '--frozen-lockfile', '--prefer-offline', '--filter', 'cloudflare-os', '--filter', '@inferos/core...',
  ], clone)
  if (install.code !== 0) throw new Error(`pnpm install failed: ${install.output.slice(-500)}`)
  return clone
}
