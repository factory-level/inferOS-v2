import { execFile, execFileSync } from 'node:child_process'
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Each test starts dozens of Git processes, which takes longer than the default 5 s on a busy machine.
vi.setConfig({ testTimeout: 60_000 })

// Every test runs the real command against a throwaway repository outside this one.
const SCRIPT = join(import.meta.dirname, 'task.ts')
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}

let sandbox: string
let repo: string
let base: string

beforeEach(() => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'inferos-task-test-')))
  repo = join(sandbox, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  write(repo, '.gitignore', 'ignored.txt\n')
  write(repo, 'edit.txt', 'original\n')
  write(repo, 'delete.txt', 'original\n')
  write(repo, 'keep.txt', 'original\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'base')
  base = git(repo, 'rev-parse', 'HEAD')
})

afterEach(() => rmSync(sandbox, { recursive: true, force: true }))

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], { encoding: 'utf8', env: ENV }).trimEnd()
}

const write = (cwd: string, path: string, text: string) => writeFileSync(join(cwd, path), text)
const read = (cwd: string, path: string) => readFileSync(join(cwd, path), 'utf8')
const folderOf = (task: string) => join(sandbox, 'repo-worktrees', task)

interface Result { code: number; stdout: string; stderr: string }

function run(cwd: string, args: string[], env: NodeJS.ProcessEnv = ENV): Promise<Result> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [SCRIPT, ...args], { cwd, env }, (_error, stdout, stderr) =>
      resolve({ code: child.exitCode ?? -1, stdout, stderr }))
  })
}

async function start(...args: string[]): Promise<void> {
  expect(await run(repo, ['start', ...args])).toMatchObject({ code: 0 })
}

/** Everything about a checkout that a task must not change, down to the bytes of its index. */
function stateOf(cwd: string) {
  const files = git(cwd, 'ls-files', '-z', '--cached', '--others').split('\0').filter(Boolean)
  return {
    branch: git(cwd, 'symbolic-ref', 'HEAD'),
    head: git(cwd, 'rev-parse', 'HEAD'),
    status: git(cwd, 'status', '--porcelain', '-z', '--untracked-files=all'),
    index: readFileSync(git(cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index')).toString('hex'),
    files: Object.fromEntries(
      files.map((path) => [path, existsSync(join(cwd, path)) ? read(cwd, path) : null])),
  }
}

function staged(): void {
  write(repo, 'edit.txt', 'staged by hand\n')
  git(repo, 'add', 'edit.txt')
}
const unstaged = () => write(repo, 'keep.txt', 'unstaged by hand\n')
const untracked = () => write(repo, 'new file.txt', 'untracked by hand\n')

describe('criterion 1: a dirty target is refused and manual edits are preserved', () => {
  it.each([
    { name: 'staged', dirty: [staged], paths: ['edit.txt'] },
    { name: 'unstaged', dirty: [unstaged], paths: ['keep.txt'] },
    { name: 'untracked', dirty: [untracked], paths: ['new file.txt'] },
    { name: 'mixed', dirty: [staged, unstaged, untracked], paths: ['edit.txt', 'keep.txt', 'new file.txt'] },
  ])('$name: refuses, then the offered command starts a clean worktree', async ({ dirty, paths }) => {
    for (const change of dirty) change()
    // Makes a plain `git status` rewrite the index, so the check below notices one.
    utimesSync(join(repo, 'delete.txt'), 1, 1)
    const before = stateOf(repo)

    const refused = await run(repo, ['start', 'one'])
    expect(refused.code).toBe(1)
    for (const path of paths) expect(refused.stderr).toContain(path)
    expect(existsSync(folderOf('one'))).toBe(false)
    expect(git(repo, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main')
    expect(stateOf(repo)).toEqual(before)

    const offered = /task\.ts (start one .*)$/m.exec(refused.stderr)?.[1] ?? 'no command offered'
    expect(offered).toMatch(/^start one /)
    expect(await run(repo, offered.split(' '))).toMatchObject({ code: 0 })
    expect(stateOf(repo)).toEqual(before)
    expect(git(folderOf('one'), 'status', '--porcelain')).toBe('')
    expect(git(folderOf('one'), 'rev-parse', 'HEAD')).toBe(base)
    expect(read(folderOf('one'), 'edit.txt')).toBe('original\n')
  })

  it('names the kinds correctly when one file is staged and then edited again', async () => {
    staged()
    write(repo, 'edit.txt', 'edited again\n')
    const { stderr } = await run(repo, ['start', 'one'])
    expect(stderr).toMatch(/ staged:\n {4}edit\.txt\n {2}unstaged:\n {4}edit\.txt\n/)
  })

  it('reads a staged rename as one change', async () => {
    git(repo, 'mv', 'keep.txt', 'renamed.txt')
    const { code, stderr } = await run(repo, ['start', 'one'])
    expect(code).toBe(1)
    expect(stderr).toMatch(/ staged:\n {4}renamed\.txt\nCommit/)
  })

  it('finds untracked files even if the user has hidden them from git status', async () => {
    git(repo, 'config', 'status.showUntrackedFiles', 'no')
    untracked()
    expect(await run(repo, ['start', 'one'])).toMatchObject({ code: 1 })
  })

  it('does not count ignored files', async () => {
    write(repo, 'ignored.txt', 'local\n')
    await start('one')
    expect(read(repo, 'ignored.txt')).toBe('local\n')
  })
})

describe('criterion 2: abandoning one of two concurrent tasks changes nothing else', () => {
  it.each([
    { name: 'keeping its work', flags: [] },
    { name: 'discarding its work', flags: ['--discard'] },
  ])('$name', async ({ flags }) => {
    await Promise.all([start('one'), start('two')])
    for (const task of ['one', 'two']) {
      write(folderOf(task), 'edit.txt', `edited by ${task}\n`)
      git(folderOf(task), 'add', 'edit.txt')
      write(folderOf(task), 'keep.txt', `unstaged in ${task}\n`)
      write(folderOf(task), `${task}.txt`, 'new\n')
    }
    // Hand edits made in the original checkout while the tasks run.
    write(repo, 'keep.txt', 'by hand\n')
    const before = { repo: stateOf(repo), two: stateOf(folderOf('two')), diff: await run(repo, ['diff', 'two']) }

    expect(await run(repo, ['abandon', 'one', ...flags])).toMatchObject({ code: 0 })

    expect(existsSync(folderOf('one'))).toBe(false)
    expect({ repo: stateOf(repo), two: stateOf(folderOf('two')), diff: await run(repo, ['diff', 'two']) })
      .toEqual(before)
  })

  it('keeps unfinished work on the branch, and diff still shows it', async () => {
    await start('one')
    write(folderOf('one'), 'edit.txt', 'half done\n')
    write(folderOf('one'), 'new.txt', 'new\n')
    const before = await run(repo, ['diff', 'one'])
    await run(repo, ['abandon', 'one'])
    expect(git(repo, 'show', 'one:edit.txt')).toBe('half done')
    expect(git(repo, 'show', 'one:new.txt')).toBe('new')
    expect(await run(repo, ['diff', 'one'])).toEqual(before)
  })

  it('discard removes the branch and frees the name', async () => {
    await start('one')
    await run(repo, ['abandon', 'one', '--discard'])
    expect(git(repo, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main')
    await start('one')
  })

  it('refuses to remove a checkout it did not create', async () => {
    await start('one')
    await run(repo, ['abandon', 'one'])
    git(repo, 'checkout', '-q', 'one')
    const before = stateOf(repo)
    expect(await run(repo, ['abandon', 'one', '--discard'])).toMatchObject({ code: 1 })
    expect(stateOf(repo)).toEqual(before)
  })

  it('refuses from inside the task, and while the task is on another branch', async () => {
    await start('one')
    expect(await run(folderOf('one'), ['abandon', 'one'])).toMatchObject({ code: 1 })
    git(folderOf('one'), 'checkout', '-q', '--detach')
    expect(await run(repo, ['abandon', 'one', '--discard'])).toMatchObject({ code: 1 })
    expect(existsSync(folderOf('one'))).toBe(true)
  })
})

describe("criterion 3: diff shows only the task's changes since the recorded base", () => {
  it('covers committed, uncommitted, new and deleted files, not later work elsewhere', async () => {
    await start('one')
    const folder = folderOf('one')
    write(folder, 'edit.txt', 'committed by the task\n')
    git(folder, 'commit', '-qam', 'checkpoint')
    write(folder, 'keep.txt', 'not committed\n')
    write(folder, 'new.txt', 'new\n')
    rmSync(join(folder, 'delete.txt'))
    write(folder, 'ignored.txt', 'ignored\n')
    write(repo, 'later.txt', 'someone else\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'later work on main')
    const before = stateOf(folder)

    const { code, stdout, stderr } = await run(repo, ['diff', 'one'])
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' })
    expect([...stdout.matchAll(/^diff --git a\/(\S+)/gm)].map((match) => match[1]))
      .toEqual(['delete.txt', 'edit.txt', 'keep.txt', 'new.txt'])
    expect(stateOf(folder)).toEqual(before)
  })

  it('gives a patch that rebuilds the work, binary files included', async () => {
    await start('one')
    const bytes = Buffer.from([0, 255, 1, 254, 10, 0])
    writeFileSync(join(folderOf('one'), 'image.bin'), bytes)
    const { stdout } = await run(repo, ['diff', 'one'])
    writeFileSync(join(sandbox, 'one.patch'), stdout)
    git(repo, 'apply', join(sandbox, 'one.patch'))
    expect(readFileSync(join(repo, 'image.bin'))).toEqual(bytes)
  })

  it('says so when the task merged work from elsewhere', async () => {
    await start('one')
    write(repo, 'later.txt', 'someone else\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'later work on main')
    write(folderOf('one'), 'new.txt', 'new\n')
    git(folderOf('one'), 'add', '.')
    git(folderOf('one'), 'commit', '-qm', 'task work')
    git(folderOf('one'), 'merge', '-q', '--no-edit', 'main')
    expect((await run(repo, ['diff', 'one'])).stderr).toContain('work from elsewhere')
  })
})

describe('start', () => {
  it('records the requested base', async () => {
    appendFileSync(join(repo, 'edit.txt'), 'more\n')
    git(repo, 'commit', '-qam', 'second')
    await start('one', '--base', base)
    expect(git(repo, 'rev-parse', 'refs/inferos/base/one')).toBe(base)
    expect(git(folderOf('one'), 'rev-parse', 'HEAD')).toBe(base)
  })

  it('lets only one of two sessions take a name', async () => {
    const results = await Promise.all([run(repo, ['start', 'one']), run(repo, ['start', 'one'])])
    expect(results.map(({ code }) => code).toSorted()).toEqual([0, 1])
    expect(git(folderOf('one'), 'rev-parse', 'HEAD')).toBe(base)
    expect(git(repo, 'rev-parse', 'refs/inferos/base/one')).toBe(base)
  })

  it('refuses an existing branch or folder and leaves it alone', async () => {
    git(repo, 'branch', 'mine')
    mkdirSync(folderOf('taken'), { recursive: true })
    write(folderOf('taken'), 'mine.txt', 'mine\n')
    expect(await run(repo, ['start', 'mine'])).toMatchObject({ code: 1 })
    expect(await run(repo, ['start', 'taken'])).toMatchObject({ code: 1 })
    expect(git(repo, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main\nrefs/heads/mine')
    expect(read(folderOf('taken'), 'mine.txt')).toBe('mine\n')
  })

  it.each(['../escape', 'Upper', '-x', 'a/b', ''])('refuses the task name "%s"', async (name) => {
    expect((await run(repo, ['start', '--', name])).code).not.toBe(0)
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('works on its own repository when a Git hook has set GIT_DIR', async () => {
    const other = join(sandbox, 'other')
    git(sandbox, 'init', '-q', other)
    expect(await run(repo, ['start', 'one'], { ...ENV, GIT_DIR: join(other, '.git') })).toMatchObject({ code: 0 })
    expect(existsSync(folderOf('one'))).toBe(true)
  })
})

describe('exit codes', () => {
  it('uses 2, never 0, when it could not run', async () => {
    expect(await run(sandbox, ['start', 'one'])).toMatchObject({ code: 2 })
    expect(await run(repo, ['unknown', 'one'])).toMatchObject({ code: 2 })
    expect(await run(repo, ['diff', 'one', '--discard'])).toMatchObject({ code: 2 })
  })

  it('uses 1 for a task that does not exist', async () => {
    expect(await run(repo, ['diff', 'none'])).toMatchObject({ code: 1 })
    expect(await run(repo, ['abandon', 'none'])).toMatchObject({ code: 1 })
  })
})
