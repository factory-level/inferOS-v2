// Only Node built-ins: some checks run before an install.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** Writes `path` inside `root`, creating its folders. */
export function putFile(root: string, path: string, content: string): void {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

/** Replaces the first `from` in `path` inside `root`. Throws when it is not there. */
export function replaceInFile(root: string, path: string, from: string, to: string): void {
  const file = join(root, path)
  const text = readFileSync(file, 'utf8')
  if (!text.includes(from)) throw new Error(`${path} no longer contains: ${from}`)
  // A plain replacement string would treat `$&` and the like as patterns.
  writeFileSync(file, text.replace(from, () => to))
}

/** Whether `error` is a system error with this code, such as `ENOENT`. */
export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

/** The text of a file, or undefined when there is no such file. */
export function readIfPresent(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

/**
 * Every file in `folder` but installed packages, as paths from `root`. Links are listed, not
 * followed. Folders whose name `skipFolder` accepts are left out.
 */
export function listFiles(root: string, folder = '', skipFolder?: (name: string) => boolean): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return []
    const path = folder === '' ? entry.name : `${folder}/${entry.name}`
    if (!entry.isDirectory()) return [path]
    return skipFolder?.(entry.name) ? [] : listFiles(root, path, skipFolder)
  })
}

/** A throwaway folder, for tests and demos. */
export interface TemporaryFolder {
  root: string
  /** Writes a file, creating its folders. */
  put(path: string, content: string): void
  remove(): void
}

/** Creates an empty throwaway folder whose name starts with `prefix`. */
export function createTemporaryFolder(prefix: string): TemporaryFolder {
  const root = mkdtempSync(join(tmpdir(), prefix))
  return {
    root,
    put: (path, content) => putFile(root, path, content),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}
