import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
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

const manifest = z.object({ bin: z.record(z.string(), z.string()) })

/**
 * Runs program `bin` of npm package `name`, as installed for `folder` (`.` is the repository root).
 * Upstream's `resolveBinEntry` only finds programs named after their package, which tsc and vp are not.
 */
export function runInstalled(
  root: string, folder: string, { name, bin }: { name: string; bin: string }, args: string[], cwd = root,
): ToolResult {
  const file = join(root, folder, 'node_modules', name, 'package.json')
  if (!existsSync(file)) throw new Error(`${name} is not installed; run pnpm install --frozen-lockfile`)
  const real = realpathSync(file)
  const json: unknown = JSON.parse(readFileSync(real, 'utf8'))
  const entry = manifest.parse(json).bin[bin]
  if (entry === undefined) throw new Error(`${name} has no program called ${bin}`)
  return runTool(process.execPath, [join(dirname(real), entry), ...args], cwd)
}

/** The start of a tool's output, for an error message. */
export const excerpt = ({ code, stdout, stderr }: ToolResult): string =>
  `exit ${code}: ${(stderr.trim() || stdout.trim()).slice(0, 300)}`

/**
 * Turns the output of a checker into one line per violation: `format` gets the groups of each match of
 * `pattern`. Throws if the checker failed without naming any, because then it is the setup that is broken.
 */
export function readViolations(
  tool: string, result: ToolResult, pattern: RegExp, format: (...groups: string[]) => string,
): string[] {
  if (result.code === 0) return []
  const violations = [...result.stdout.matchAll(pattern)].map(([, ...groups]) => format(...groups))
  if (violations.length === 0) throw new Error(`${tool}, ${excerpt(result)}`)
  return violations
}
