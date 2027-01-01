import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browserEnvironment, staysOnInstance } from './browser.ts'
import { CONTROLS, FIXTURE, JOURNEYS } from './feature-map.ts'
import { main } from './main.ts'
import { parseManifest, type Manifest } from './manifest.ts'
import { checkOneSave, cliFailure, cliObserver, listGadgets, workshopCli, type FixtureState, type RunCli } from './observer.ts'
import { describeError, Incomplete } from './outcome.ts'
import { runJourneys } from './run.ts'
import { seedFixture } from './seed.ts'
import { startStandIn } from './stand-in.ts'

const oid = (digit: string) => digit.repeat(40)

it('allows time for sign-in and still rejects an unfinished read without sending a second command', async () => {
  const read = vi.fn(async (_args: string[]) => '')
  await expect(listGadgets(read, 'sample')).rejects.toThrow('did not finish')
  expect(read.mock.calls).toEqual([[['open-workspace', 'sample', 'subscribe-to-workpieces', '--timeout', '8']]])
})

it('diagnoses an unavailable read without retaining private text', () => {
  expect(cliFailure({}, 'private timed out after 8s.')).toEqual('deadline before subscription or reply')
  expect(cliFailure({}, 'EMFILE private')).toEqual('host resources')
  expect(cliFailure({ killed: true }, 'private')).toEqual('process interrupted')
  expect(cliFailure({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }, 'private')).toEqual('output limit')
  expect(cliFailure({}, 'private')).toEqual('command failed')
})
const MANIFEST: Manifest = {
  runId: 'run-1', worktreeId: 'healthy', owner: 'journey-owner', workspace: 'a'.repeat(64),
  url: 'http://localhost:8790', candidateCommit: oid('c'),
}

let folder: string
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'journey-test-')) })
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(folder, { recursive: true, force: true })
})

describe('the run manifest', () => {
  it('keeps the known fields and drops the rest', () => {
    expect(parseManifest({ ...MANIFEST, url: 'http://localhost:8790/', password: 'not for us' })).toEqual(MANIFEST)
  })

  it.each([
    'https://localhost:8790', 'http://localhost', 'http://example.com:8790', 'http://localhost.example.com:8790',
    'http://user:word@localhost:8790', 'http://localhost:8790/workspace', 'http://localhost:8790?token=x', 'http://10.0.0.5:8790', 'nonsense',
  ])('refuses to drive %s and does not repeat it', (url) => {
    expect(() => parseManifest({ ...MANIFEST, url })).toThrow(new Incomplete('the manifest is not usable: check url'))
  })

  it.each(['runId', 'worktreeId', 'owner', 'workspace', 'url', 'candidateCommit'])('needs %s', (field) => {
    expect(() => parseManifest({ ...MANIFEST, [field]: undefined })).toThrow(field)
  })
})

describe('the command line', () => {
  const run = async (...args: string[]) => {
    const lines: string[] = []
    return { code: await main(args, undefined, (line) => lines.push(line)), output: lines.join('\n') }
  }
  const put = (name: string, value: unknown) => {
    writeFileSync(join(folder, name), JSON.stringify(value))
    return join(folder, name)
  }

  it.each([
    ['no command', []],
    ['no manifest', ['run']],
    ['a manifest that does not exist', ['run', '/nowhere/manifest.json']],
    ['an unknown option', ['run', '--token=word']],
    ['a demo with an unknown fault', ['demo', '--fault', 'word']],
    ['a demo with a manifest', ['demo', 'a.json']],
    ['a demo with a control manifest', ['demo', '--control', 'b.json']],
  ])('is incomplete with %s', async (_, args) => {
    const { code, output } = await run(...args)
    expect(code).toBe(2)
    expect(output).not.toContain('word')
  })

  it('is incomplete without the synthetic password', async () => {
    vi.stubEnv('CFOS_API_PASSWORD', undefined)
    expect(await run('run', put('a.json', MANIFEST))).toMatchObject({ code: 2, output: expect.stringContaining('CFOS_API_PASSWORD') })
  })

  it('refuses a second instance that is the same one', async () => {
    vi.stubEnv('CFOS_API_PASSWORD', 'synthetic-password')
    const control = put('b.json', { ...MANIFEST, url: 'http://127.0.0.1:8790' })
    expect(await run('run', put('a.json', MANIFEST), '--control', control))
      .toMatchObject({ code: 2, output: expect.stringContaining('its own port') })
  })
})

describe('the browser guard', () => {
  it.each([
    ['http://localhost:8790/api/version', true], ['ws://localhost:8790/api', true], ['data:text/javascript,1', true],
    ['http://localhost:8791/', false], ['http://127.0.0.1:8790/', false], ['ws://localhost:8791/api', false],
    ['https://localhost:8790/', false], ['https://example.com/', false],
  ])('judges %s', (target, allowed) => {
    expect(staysOnInstance(target, MANIFEST.url)).toBe(allowed)
  })

  it('starts Chromium without credentials', () => {
    expect(browserEnvironment({ HOME: '/srv/a', CFOS_API_PASSWORD: 'x', GITHUB_TOKEN: 'y' })).toEqual({ HOME: '/srv/a' })
  })
})

describe('the stored result', () => {
  const before: FixtureState = {
    chatId: 0, pending: false, head: oid('2'), value: 'before',
    revisions: [{ id: oid('2'), parents: [oid('1')] }, { id: oid('1'), parents: [] }],
  }
  const saved: FixtureState = { ...before, head: oid('3'), value: 'after', revisions: [{ id: oid('3'), parents: [oid('2')] }, ...before.revisions] }

  it('accepts exactly one save', () => {
    expect(() => checkOneSave(before, saved)).not.toThrow()
  })

  it.each([
    ['no write', before, 'found 0'],
    ['two writes', { ...saved, head: oid('4'), revisions: [{ id: oid('4'), parents: [oid('3')] }, ...saved.revisions] }, 'found 2'],
    ['other text', { ...saved, value: 'other' as const }, 'not the expected text'],
    ['a change still pending', { ...saved, pending: true }, 'still pending'],
    ['a rewritten history', { ...saved, revisions: saved.revisions.slice(0, 1) }, 'missing'],
    ['a parent that is not the old head', { ...saved, revisions: [{ id: oid('3'), parents: [oid('1')] }, ...before.revisions] }, 'does not follow'],
  ])('refuses %s', (_, after, message) => {
    expect(() => checkOneSave(before, after)).toThrow(message)
  })
})

describe('the Workshop CLI', () => {
  const entry = (commitId: string) => JSON.stringify({ event: 'entry', args: { summary: { id: 1, type: 'gadget', title: FIXTURE.gadgetTitle, commitId } } })
  const ready = JSON.stringify({ event: 'ready', args: {} })

  /** Answers by command name, as the real CLI prints. */
  const fakeCli = (answers: Record<string, string>) => {
    const calls: string[][] = []
    const run: RunCli = (args) => {
      calls.push(args)
      const command = args[0] === 'open-workspace' ? args[2] : args[0]
      return Promise.resolve(answers[command ?? ''] ?? 'null')
    }
    return { run, calls }
  }
  const stored = {
    'subscribe-to-workpieces': `${entry(oid('1'))}\n${ready}\n${entry(oid('2'))}\n`,
    'list-chats': '[{"id":0}]',
    'get-commit-log': JSON.stringify([{ oid: oid('2'), parents: [oid('1')] }, { oid: oid('1'), parents: [] }]),
    'read-files-at-commit': JSON.stringify([[FIXTURE.file, { kind: 'text', text: FIXTURE.before.stored }]]),
  }

  it('reads the latest head, its revisions and which value it holds', async () => {
    const { run, calls } = fakeCli(stored)
    expect(await cliObserver(MANIFEST, run).fixture()).toMatchObject({ head: oid('2'), value: 'before', pending: false, revisions: { length: 2 } })
    expect(calls).toContainEqual(['open-workspace', MANIFEST.workspace, 'get-commit-log', oid('2')])
  })

  it.each([
    ['a list cut short', { ...stored, 'subscribe-to-workpieces': entry(oid('1')) }],
    ['a new answer shape', { ...stored, 'get-commit-log': '{"commits":[]}' }],
    ['text that is not JSON', { ...stored, 'read-files-at-commit': 'oops' }],
  ])('has no verdict on %s', async (_, answers) => {
    await expect(cliObserver(MANIFEST, fakeCli(answers).run).fixture()).rejects.toThrow(Incomplete)
  })

  it('tells an agent reply from a person', async () => {
    const message = (type: string, id: string) => ({ type: 'message', message: 'hi', author: { type, id } })
    const { run } = fakeCli({
      whoami: '{"id":"me"}', 'get-metadata': '{"title":"T"}', 'list-chats': '[{"id":0}]',
      'get-chat-history': JSON.stringify({ messages: [message('user', 'me'), message('agent', 'model')] }),
    })
    expect((await cliObserver(MANIFEST, run).workspace('w')).messages.map(({ mine }) => mine)).toEqual([true, false])
  })

  it('seeds an empty workspace without a model, and refuses a used one', async () => {
    const { run, calls } = fakeCli({ ...stored, 'list-chats': '[]', 'new-chat': '0', 'get-chat-metadata': '{}', 'merge-changes': '{"outcome":"merged"}' })
    await seedFixture(MANIFEST, run)
    expect(calls.map((args) => args[2])).toEqual(
      ['list-chats', 'create-gadget', 'subscribe-to-workpieces', 'new-chat', 'get-chat-metadata', 'submit-code-change', 'merge-changes'])
    expect(calls[1]).toEqual(['open-workspace', MANIFEST.workspace, 'create-gadget', FIXTURE.gadgetTitle, '--binding-name', 'JOURNEY', 'list-bindings'])
    expect(calls[3]).toEqual(['open-workspace', MANIFEST.workspace, 'new-chat', FIXTURE.chatMessage, 'null', 'review'])
    await expect(seedFixture(MANIFEST, fakeCli(stored).run)).rejects.toThrow('not empty')
  })
})

describe('the list of Gadgets, from a CLI process', () => {
  const line = JSON.stringify({ event: 'entry', args: { summary: { id: 1, type: 'gadget', title: 'T', commitId: oid('1') } } })
  /** A stand-in for the CLI that prints these lines, then waits out its budget unless it is interrupted. */
  const standIn = (lines: string[], budgetEnds: string) => {
    const entry = join(folder, 'cli.mjs')
    writeFileSync(entry, `process.on('SIGINT', () => process.exit(130))
process.stdout.write(${JSON.stringify(lines.map((text) => `${text}\n`).join(''))})
setTimeout(() => { ${budgetEnds} }, 3000)`)
    return workshopCli(MANIFEST, 'synthetic-password', entry)
  }

  it('ends once the list is complete, without waiting out the budget', async () => {
    const run = standIn([line, JSON.stringify({ event: 'ready', args: {} })], "console.error('waited'); process.exit(1)")
    expect(await listGadgets(run, 'W1')).toEqual([{ id: 1, title: 'T', head: oid('1') }])
  })

  it('has no verdict when the budget ends first', async () => {
    const run = standIn([line], "console.error('timed out after 8s.'); process.exit(1)")
    await expect(listGadgets(run, 'W1')).rejects.toThrow(
      new Incomplete('the Workshop CLI could not finish: subscribe-to-workpieces (deadline before subscription or reply)'))
  })
})

describe('a run without a browser', () => {
  it('pins the plan, reports no verdict and stores no password', async () => {
    const standIn = await startStandIn()
    try {
      const { manifest, password, observer } = standIn
      const result = await runJourneys({
        manifest, password, observer, out: join(folder, 'out'), surface: 'stand-in',
        playwright: async () => { throw new Error('not installed') },
      })
      expect(result).toMatchObject({ status: 'incomplete', steps: [], before: { value: 'before' } })
      const files = ['plan.json', 'result.json'].map((name) => readFileSync(join(folder, 'out', name), 'utf8')).join('')
      expect(files).toContain(FIXTURE.after.shown)
      expect(files).not.toContain(password)
    } finally {
      await standIn.close()
    }
  })
})

it('never repeats a browser error, which can quote what was typed', () => {
  expect(describeError(new Error('fill("synthetic-password")'))).not.toContain('synthetic-password')
})

it('uses every control in the map', () => {
  const used = new Set(Object.values(JOURNEYS).flatMap(({ controls }) => controls))
  expect(Object.keys(CONTROLS).filter((name) => ![...used].some((control) => control === name))).toEqual([])
})
