import { readViolations, runInstalled, type ToolResult } from './tool.ts'

/** Reads the output of `vp lint --format=unix`. Warnings do not fail it. */
export const readLint = (result: ToolResult): string[] =>
  readViolations('lint', result, /^(.+?:\d+):\d+: (.*\[Error\/.+\])$/gm, (place, message) => `${place} ${message}`)

export async function check(root: string): Promise<string[]> {
  return readLint(runInstalled(root, '.', { name: 'vite-plus', bin: 'vp' }, ['lint', '--format=unix', 'inferOS']))
}
