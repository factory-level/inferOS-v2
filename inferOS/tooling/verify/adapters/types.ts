import { readViolations, runInstalled, type ToolResult } from './tool.ts'

/** Reads the output of `tsc --pretty false`. */
export const readDiagnostics = (result: ToolResult): string[] =>
  readViolations('tsc', result, /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/gm,
    (file, line, code, message) => `${file}:${line} ${code}: ${message}`)

export async function check(root: string): Promise<string[]> {
  return readDiagnostics(
    runInstalled(root, 'inferOS', { name: 'typescript', bin: 'tsc' }, ['-p', 'inferOS', '--pretty', 'false']))
}
