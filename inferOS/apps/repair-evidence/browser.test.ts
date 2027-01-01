import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { browserCase, NoReceipt, verificationFrom, type Claims, type Folders } from './browser.ts'
import { at, before, fix, opened, start } from './examples.ts'
import { assess } from './judge.ts'
import { openLedger } from './ledger.ts'
import type { Fix, RepairCase } from './records.ts'
import { planOf } from '../workshop-journey/run.ts'

const DRIVER = 'inferOS/apps/workshop-journey/run.ts'
const SCREEN = 'inferOS/apps/draft-screen/server.ts'
const lost = { visible: 'Stopped at gadget: accept once', stored: 'before', revision: 2, writes: 0 }

let root: string
let commits: Record<'healthy' | 'faulty' | 'regression' | 'repair' | 'otherDriver' | 'elsewhere', string>
let folder: string
let count = 0

const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
  { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()
function commit(path: string, text: string) {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), text)
  git('add', path)
  git('commit', '-qm', path)
  return git('rev-parse', 'HEAD')
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'browser-evidence-'))
  git('init', '-q')
  commit(DRIVER, 'driver')
  const healthy = commit(SCREEN, 'healthy')
  const faulty = commit(SCREEN, 'faulty')
  const regression = commit('inferOS/apps/draft-screen/reload.test.ts', 'test')
  const repair = commit(SCREEN, 'repaired')
  const otherDriver = commit(DRIVER, 'another driver')
  git('checkout', '-q', healthy)
  commits = { healthy, faulty, regression, repair, otherDriver, elsewhere: commit('unrelated.txt', 'x') }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
beforeEach(() => { folder = mkdtempSync(join(root, 'runs-')) })

const theCase = (change: Partial<RepairCase> = {}): RepairCase => ({
  ...opened, ...browserCase(), baseCommit: commits.healthy, baseTree: git('rev-parse', `${commits.healthy}^{tree}`),
  candidateCommit: commits.faulty, observed: lost, ...change,
})
const pins = () => {
  const { baseCommit, candidateCommit, testFingerprint, fixtureFingerprint } = theCase()
  return { baseCommit, candidateCommit, testFingerprint, fixtureFingerprint }
}
const reproduced = () => ({
  ...before, ...pins(), regressionCommit: commits.regression, parentCommit: commits.faulty,
  outcome: { status: 'observed' as const, observed: lost },
})
const repaired = (repairCommit = commits.repair) => ({
  ...fix('fix-1', 3, repairCommit, commits.regression, { repairTree: git('rev-parse', `${repairCommit}^{tree}`) }), ...pins(),
})

const STEPS = [
  ['sign-in', 'see the error for a wrong password'], ['sign-in', 'sign in'], ['workspace', 'rename the workspace with the keyboard'],
  ['chat', 'send a second message with the pointer, with no agent'], ['gadget', 'accept once'], ['gadget', 'reload and see the new value'],
  ['gadget', 'find exactly one new revision through the API'], ['recovery', 'find no further revision through the API'],
] as const
const passedSteps = STEPS.map(([journey, step]) => ({ journey, step, outcome: 'passed', elapsedMs: 5 }))
const until = (name: string) => {
  const index = STEPS.findIndex(([, step]) => step === name)
  return passedSteps.slice(0, index + 1).map((step, i) => i === index ? { ...step, outcome: 'failed', reason: 'the expected state did not appear in time' } : step)
}
const old = { value: 'before', head: 'a'.repeat(40), revisions: 2 }
const saved = { value: 'after', head: 'b'.repeat(40), revisions: 3 }

type Change = { result?: object; plan?: object; instance?: object }
/** Writes what one browser run leaves behind. */
function run(candidateCommit: string, minute: number, { result = {}, plan = {}, instance = {} }: Change = {}) {
  const attemptId = `attempt${++count}`
  const out = join(folder, attemptId)
  mkdirSync(out)
  writeFileSync(join(out, 'plan.json'), JSON.stringify({ attemptId, fault: 'none', surface: 'workshop', ...planOf(), ...plan }))
  writeFileSync(join(out, 'result.json'), JSON.stringify({
    status: 'passed', surface: 'workshop', attemptId, agent: 'none', browser: '159.0.8154.6', elapsedMs: 40,
    startedAt: at(minute), finishedAt: at(minute + 1), build: 'launched',
    instance: {
      runId: 'run-1', worktreeId: 'tree', owner: 'demo1', workspace: `w${count}`.padEnd(22, '0'), url: 'http://localhost:8801', candidateCommit, ...instance,
    },
    steps: passedSteps, before: old, after: saved, writes: 1, secondInstance: 'not checked', blockedOrigins: [], artifacts: [], ...result,
  }))
  return out
}
const broken = { result: { status: 'failed', steps: until('accept once'), after: old, writes: 0 } }
const runs = (change: Partial<Folders> = {}): Folders => ({
  faulty: run(commits.faulty, 6, broken), healthy: run(commits.healthy, 7), repair: [run(commits.repair, 8), run(commits.repair, 9)], ...change,
})
const claims: Claims = {
  runId: 'verify-1', costUsd: null, actor: { id: 'verify-agent', session: 'verify-session', worktree: 'verify-tree' },
  checks: [{ name: 'm0', result: 'passed' }, { name: 'm01', result: 'passed' }],
}
const convert = (folders = runs(), change: Partial<Claims> = {}, fixed: Fix = repaired()) =>
  verificationFrom(root, theCase(), reproduced(), fixed, folders, { ...claims, ...change })

/** What the ledger and its judge make of a converted receipt. */
function judged(folders?: Folders, change?: Partial<Claims>) {
  const path = join(folder, 'ledger.sqlite')
  const ledger = openLedger(path)
  try {
    for (const record of [theCase(), reproduced(), { ...start('fix-1', 3), ...pins() }, repaired(), convert(folders, change)]) {
      expect(ledger.append(record, new Date(at(20)))).toEqual({ status: 'recorded' })
    }
    return assess(ledger.read(opened.caseId), { now: new Date(at(20)), head: commits.repair })
  } finally { ledger.close() }
}

describe('a verification made from browser runs', () => {
  it('proves a repair that the ledger accepts', () => {
    expect(judged()).toMatchObject({ status: 'verified', verification: 'passed', reasons: [] })
  })

  it('says what was seen, when, and which results it came from', () => {
    const receipt = convert()
    const seen = { visible: 'Site visits: 11', stored: 'after', revision: 3, writes: 1 }
    expect(receipt).toMatchObject({
      repairCommit: commits.repair, startedAt: at(6), finishedAt: at(10), actor: { role: 'verifier', access: 'read-only' },
      outcome: {
        status: 'observed', clean: true, runner: 'Workshop journey 1.0.0 in Chromium 159.0.8154.6',
        candidate: lost, control: seen, repair: [seen, seen], changedPaths: [SCREEN],
      },
    })
    expect(receipt.evidence).toHaveLength(4)
    expect(new Set(receipt.evidence).size).toBe(4)
    for (const reference of receipt.evidence) expect(reference).toMatch(/^evidence:\/\/workshop-journey\/[a-f0-9]{64}$/)
  })

  it.each([
    ['still has the fault', broken, 'repair: visible result differs'],
    ['saves twice', { result: { status: 'failed', steps: until('find exactly one new revision through the API'), after: { ...saved, revisions: 4 }, writes: 2 } },
      'repair: stored value, revision or writes differ'],
    ['saves, but cannot reconnect', { result: { status: 'failed', steps: until('find no further revision through the API') } }, 'repair: visible result differs'],
    ['calls itself passed with two writes', { result: { after: { ...saved, revisions: 4 }, writes: 2 } }, 'repair: stored value, revision or writes differ'],
    ['lets a wrong password in', { result: { status: 'failed', steps: until('see the error for a wrong password'), after: old, writes: 0 } }, 'repair: visible result differs'],
    ['reaches another origin', { result: { status: 'failed', blockedOrigins: ['http://example.com'] } }, 'repair: visible result differs'],
    ['changes the second instance', { result: { status: 'failed', secondInstance: 'changed' } }, 'repair: visible result differs'],
    ['calls itself passed without the last journey', { result: { steps: passedSteps.slice(0, -1) } }, 'repair: visible result differs'],
  ])('rejects a repair that %s in one replay', (_, change, reason) => {
    const result = judged(runs({ repair: [run(commits.repair, 8), run(commits.repair, 9, change)] }))
    expect(result).toMatchObject({ status: 'awaiting-fix', verification: 'failed' })
    expect(result.reasons).toContain(reason)
  })

  it.each([
    ['the faulty build works', () => runs({ faulty: run(commits.faulty, 6) }), 'faulty build: original failure not reproduced'],
    ['the healthy build fails', () => runs({ healthy: run(commits.healthy, 7, broken) }), 'healthy build: expected result not reproduced'],
    ['nobody checked the build', () => runs({ healthy: run(commits.healthy, 7, { result: { build: 'claimed' } }) }), 'worktree was not clean'],
    ['a run had no verdict', () => runs({ healthy: run(commits.healthy, 7, { result: { status: 'incomplete', steps: [] } }) }), 'The healthy run reached no verdict'],
    ['the stored state was not read', () => runs({ healthy: run(commits.healthy, 7, { result: { after: undefined, writes: undefined } }) }), 'The healthy run reached no verdict'],
  ])('gives no verdict when %s', (_, folders, reason) => {
    expect(judged(folders())).toMatchObject({ status: 'awaiting-verification', verification: 'unavailable', reasons: [reason] })
  })

  it('gives no verdict without the required checks', () => {
    expect(judged(undefined, { checks: [] })).toMatchObject({ verification: 'unavailable', reasons: ['check m0: unavailable', 'check m01: unavailable'] })
  })
})

describe('runs that make no receipt', () => {
  it.each([
    ['a planted fault', () => run(commits.repair, 9, { plan: { fault: 'accept-unbound' } }), 'planted'],
    ['a planted fault that only the result admits', () => run(commits.repair, 9, { result: { faultNoticed: true } }), 'planted'],
    ['stand-in pages', () => run(commits.repair, 9, { result: { surface: 'stand-in' } }), 'stand-in'],
    ['another build', () => run(commits.healthy, 9), 'another commit'],
    ['a plan from another run', () => run(commits.repair, 9, { plan: { attemptId: 'other' } }), 'different runs'],
    ['a plan that was edited', () => run(commits.repair, 9, { plan: { fixture: {} } }), 'does not match its digest'],
    ['no times', () => run(commits.repair, 9, { result: { startedAt: undefined } }), 'not usable'],
    ['no files', () => join(folder, 'nowhere'), 'not usable'],
  ])('refuses %s', (_, second, message) => {
    const folders = runs({ repair: [run(commits.repair, 8), second()] })
    expect(() => convert(folders)).toThrow(NoReceipt)
    expect(() => convert(folders)).toThrow(message)
  })

  it('refuses one run given twice, and two runs in one workspace', () => {
    const once = run(commits.repair, 8)
    expect(() => convert(runs({ repair: [once, once] }))).toThrow('own run')
    const shared = { instance: { workspace: 's'.repeat(22) } }
    expect(() => convert(runs({ repair: [run(commits.repair, 8, shared), run(commits.repair, 9, shared)] }))).toThrow('own run')
  })

  it('refuses a single replay of the repair', () => {
    expect(() => convert(runs({ repair: [run(commits.repair, 8)] }))).toThrow('twice')
  })

  it('refuses a case about another test or fixture', () => {
    for (const key of ['testFingerprint', 'fixtureFingerprint']) {
      expect(() => verificationFrom(root, theCase({ [key]: '9'.repeat(64) }), reproduced(), repaired(), runs(), claims)).toThrow('another test')
    }
  })

  it('refuses a repair that changes the browser test', () => {
    const { otherDriver } = commits
    expect(() => convert(runs({ repair: [run(otherDriver, 8), run(otherDriver, 9)] }), {}, repaired(otherDriver))).toThrow('browser test differs')
  })

  it('refuses commits that Git does not know or that do not belong together', () => {
    const missing = 'f'.repeat(40)
    expect(() => convert(runs({ repair: [run(missing, 8), run(missing, 9)] }), {}, {
      ...fix('fix-1', 3, missing, commits.regression), ...pins(),
    })).toThrow('Git')
    expect(() => convert(runs({ repair: [run(commits.elsewhere, 8), run(commits.elsewhere, 9)] }), {}, repaired(commits.elsewhere))).toThrow('not built on')
    expect(() => verificationFrom(root, theCase({ baseTree: missing }), reproduced(), repaired(), runs(), claims)).toThrow('tree')
  })

  it('refuses a repair that the ledger does not hold', () => {
    expect(() => convert(runs(), {}, { ...repaired(), outcome: { status: 'interrupted' } })).toThrow('no repair')
  })
})

describe('the command', { timeout: 60_000 }, () => {
  const cli = join(import.meta.dirname, 'cli.ts')
  const command = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: root })

  it('prints what a case about this browser test must expect', () => {
    const { status, stdout } = command('browser-case')
    expect(status).toBe(0)
    expect(JSON.parse(stdout)).toEqual(browserCase())
  })

  it('turns four folders into one receipt that can be recorded', () => {
    const path = join(folder, 'ledger.sqlite')
    const ledger = openLedger(path)
    for (const record of [theCase(), reproduced(), { ...start('fix-1', 3), ...pins() }, repaired()]) ledger.append(record, new Date(at(20)))
    ledger.close()
    const { faulty, healthy, repair: [one = '', two = ''] } = runs()
    const args = ['browser', '--ledger', path, '--case', opened.caseId, '--run', 'verify-1', '--actor', 'verify-agent', '--session', 'verify-session',
      '--worktree', 'verify-tree', '--faulty', faulty, '--healthy', healthy, '--repair', one, '--repair', two, '--check', 'm0=passed']
    const made = command(...args, '--check', 'm01=passed')
    expect(made.stderr).toBe('')
    expect(made.status).toBe(0)
    const { outcome } = z.object({ outcome: z.object({ boundary: z.string() }) }).parse(JSON.parse(made.stdout))
    expect(outcome.boundary).toBe('clear')
    const recorded = spawnSync(process.execPath, [cli, 'record', '--ledger', path], { encoding: 'utf8', input: made.stdout })
    expect(recorded.stdout).toContain('recorded')
    expect(command(...args, '--check', 'm01=maybe').status).toBe(2)
    expect(command(...args.slice(0, 5)).status).toBe(2)
    expect(readFileSync(join(one, 'result.json'), 'utf8')).toContain('"passed"')
  })
})
