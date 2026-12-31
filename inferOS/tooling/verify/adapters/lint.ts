import { excerpt, runInstalled, type ToolResult } from './tool.ts'

const ERROR = /^(.+?:\d+):\d+: (.*\[Error\/.+\])$/gm

/** Reads the output of `vp lint --format=unix`. Warnings do not fail it. */
export function readLint(result: ToolResult): string[] {
  if (result.code === 0) return []
  const violations = [...result.stdout.matchAll(ERROR)].map(([, place, message]) => `${place} ${message}`)
  if (violations.length === 0) throw new Error(`lint, ${excerpt(result)}`)
  return violations
}

export async function check(root: string): Promise<string[]> {
  return readLint(runInstalled(root, '.', { name: 'vite-plus', bin: 'vp' }, ['lint', '--format=unix', 'inferOS']))
}
