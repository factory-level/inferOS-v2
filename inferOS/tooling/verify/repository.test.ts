import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { changedFiles, fingerprint, git, resolveBase } from './repository.ts'

let root = ''
const write = (name: string, text: string) => writeFileSync(join(root, name), text)
const commit = (message: string) => {
  git(root, 'add', '--all')
  git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    'commit', '--quiet', '--no-verify', '-m', message)
  return git(root, 'rev-parse', 'HEAD').trimEnd()
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inferos-repository-'))
  git(root, 'init', '--quiet', '--initial-branch', 'work')
  write('kept.ts', '1')
  write('removed.ts', '1')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('lists committed, uncommitted and untracked changes, but not deletions', () => {
  const base = commit('base')
  write('committed.ts', '1')
  commit('next')
  write('kept.ts', '2')
  write('new.ts', '1')
  rmSync(join(root, 'removed.ts'))
  expect(changedFiles(root, base).toSorted()).toEqual(['committed.ts', 'kept.ts', 'new.ts'])
})

it('takes the requested base, then the recorded one, then where the branch left main', () => {
  const first = commit('first')
  git(root, 'update-ref', 'refs/remotes/origin/main', first)
  write('kept.ts', '2')
  const second = commit('second')
  write('kept.ts', '3')
  commit('third')
  expect(resolveBase(root)).toBe(first)
  git(root, 'update-ref', 'refs/inferos/base/work', second)
  expect(resolveBase(root)).toBe(second)
  expect(resolveBase(root, first)).toBe(first)
})

it('refuses to guess a base', () => {
  commit('only')
  expect(() => resolveBase(root)).toThrow('no origin/main')
  expect(() => resolveBase(root, 'missing')).toThrow('not a commit')
  expect(() => resolveBase(root, '--all')).toThrow('not a commit')
})

it('notices every kind of edit', () => {
  commit('base')
  const states = [fingerprint(root)]
  write('kept.ts', '2')
  states.push(fingerprint(root))
  write('new.ts', '1')
  states.push(fingerprint(root))
  write('new.ts', '2')
  states.push(fingerprint(root))
  expect(new Set(states).size).toBe(4)
  expect(fingerprint(root)).toBe(states.at(-1))
})
