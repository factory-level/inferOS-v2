import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Files } from './rules.ts'

/** The files in `root` that are tracked or would be added by `git add`. */
export function repositoryFiles(root: string): Files {
  const list = execFileSync(
    'git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 })
  const paths = new Set(list.split('\0').filter((path) =>
    path !== '' && lstatSync(join(root, path), { throwIfNoEntry: false }) !== undefined))
  if (paths.size === 0) throw new Error('git listed no files')
  return { paths, read: (path) => readFileSync(join(root, path), 'utf8') }
}

/** The same files with some replaced, added or, where the text is null, deleted. */
export function withEdits(files: Files, edits: Readonly<Record<string, string | null>>): Files {
  const paths = new Set(files.paths)
  for (const [path, text] of Object.entries(edits)) {
    if (text === null) paths.delete(path)
    else paths.add(path)
  }
  return { paths, read: (path) => edits[path] ?? files.read(path) }
}
