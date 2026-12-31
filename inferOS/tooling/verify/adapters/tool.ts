import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { resolveBinEntry } from '@gadgets/scripts/bin-entry'
import { stageEnvironment } from '../process.ts'

export interface ToolResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs a program to its end. Throws if it cannot start or is killed. */
export function runTool(command: string, args: string[], cwd: string): ToolResult {
  const { status, error, signal, stdout, stderr } = spawnSync(command, args, {
    cwd, encoding: 'utf8', env: stageEnvironment(), maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (error) throw error
  if (status === null) throw new Error(`${command} was killed by ${signal ?? 'a signal'}`)
  return { code: status, stdout, stderr }
}

/** Runs a program installed for the package in `folder` (`.` is the repository root). */
export function runInstalled(root: string, folder: string, bin: string, args: string[], cwd = root): ToolResult {
  const entry = resolveBinEntry(join(root, folder), bin)
  if (entry === null) throw new Error(`${bin} is not installed; run pnpm install --frozen-lockfile`)
  return runTool(process.execPath, [entry, ...args], cwd)
}

/** The start of a tool's output, for an error message. */
export const excerpt = ({ code, stdout, stderr }: ToolResult): string =>
  `exit ${code}: ${(stderr.trim() || stdout.trim()).slice(0, 300)}`
