import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createTemporaryFolder, listFiles, readIfPresent, replaceInFile, type TemporaryFolder } from './files.ts'

let folder: TemporaryFolder
beforeEach(() => { folder = createTemporaryFolder('inferos-files-') })
afterEach(() => folder.remove())

it('reads a missing file as undefined, but not a folder', () => {
  folder.put('a/b.txt', 'text')
  expect(readIfPresent(join(folder.root, 'a/b.txt'))).toBe('text')
  expect(readIfPresent(join(folder.root, 'a/c.txt'))).toBeUndefined()
  expect(() => readIfPresent(join(folder.root, 'a'))).toThrow()
})

it('replaces literal text, and refuses when it is not there', () => {
  folder.put('a.txt', 'one two')
  replaceInFile(folder.root, 'a.txt', 'two', '$& three')
  expect(readIfPresent(join(folder.root, 'a.txt'))).toBe('one $& three')
  expect(() => replaceInFile(folder.root, 'a.txt', 'four', '')).toThrow('a.txt no longer contains: four')
})

it('lists files without installed packages, skipped folders or what links lead to', () => {
  for (const path of ['a.ts', '.hidden.ts', 'b/c.ts', '.cache/d.ts', 'b/node_modules/e.ts']) folder.put(path, '')
  mkdirSync(join(folder.root, 'empty'))
  symlinkSync(join(folder.root, 'b'), join(folder.root, 'link'))
  expect(listFiles(folder.root).toSorted()).toEqual(['.cache/d.ts', '.hidden.ts', 'a.ts', 'b/c.ts', 'link'])
  expect(listFiles(folder.root, '', (name) => name.startsWith('.')).toSorted()).toEqual(['.hidden.ts', 'a.ts', 'b/c.ts', 'link'])
})
