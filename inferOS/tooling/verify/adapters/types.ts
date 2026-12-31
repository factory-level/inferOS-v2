import { excerpt, runInstalled, type ToolResult } from './tool.ts'

const DIAGNOSTIC = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/gm

/** Reads the output of `tsc --pretty false`. */
export function readDiagnostics(result: ToolResult): string[] {
  if (result.code === 0) return []
  const violations = [...result.stdout.matchAll(DIAGNOSTIC)]
    .map(([, file, line, code, message]) => `${file}:${line} ${code}: ${message}`)
  // Without a place in the code, it is the setup that is broken.
  if (violations.length === 0) throw new Error(`tsc, ${excerpt(result)}`)
  return violations
}

export async function check(root: string): Promise<string[]> {
  return readDiagnostics(runInstalled(root, 'inferOS', { name: 'typescript', bin: 'tsc' }, ['-p', 'inferOS', '--pretty', 'false']))
}
