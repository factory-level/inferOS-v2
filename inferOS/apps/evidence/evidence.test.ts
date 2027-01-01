import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { judge, resultOf, type Run } from '../../libs/evidence/index.ts'
import { CASES, PLANNED, type Case } from './cases.ts'
import { createCheckout, identify, objectId, publishable, runnerFingerprint } from './checkout.ts'
import { AREAS, FOLLOW_UPS, ITEMS, LAW_ITEMS, RESULTS } from './claims.ts'
import { FILES, readEvidence } from './files.ts'
import { renderMatrix } from './report.ts'
import { runCase } from './run.ts'

let source = ''
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(source, path)), { recursive: true })
  writeFileSync(join(source, path), text)
}
const gitIn = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: source })

beforeEach(() => {
  source = mkdtempSync(join(tmpdir(), 'evidence-source-'))
  gitIn('init', '--quiet', '-b', 'main')
  put('pnpm-lock.yaml', 'synthetic\n')
  put('word.txt', 'good\n')
  // Exits as a check does: 0 clean, 1 violation, 2 when it could not run.
  put('check.js', `const fs = require('node:fs')
if (!fs.existsSync('word.txt')) { console.log('incomplete'); process.exit(2) }
const word = fs.readFileSync('word.txt', 'utf8').trim()
console.log('word.txt ' + word); process.exit(word === 'good' ? 0 : 1)\n`)
  gitIn('add', '.')
  gitIn('commit', '--quiet', '-m', 'Synthetic source')
})
afterEach(() => rmSync(source, { recursive: true, force: true }))

const planted: Case = {
  id: 'T-bad', claim: 'T', kind: 'planted', title: 'A bad word', args: ['check.js'], exit: 1, shows: ['word.txt bad'],
  changes: [{ write: 'word.txt', text: 'bad\n' }], repaired: { shows: ['word.txt good'] },
}

async function runHere(...cases: Case[]): Promise<Run[]> {
  const commit = objectId(source, 'HEAD^{commit}')
  const checkout = createCheckout(source, commit)
  try {
    const runs: Run[] = []
    for (const item of cases) runs.push(...await runCase(item, checkout, { base: commit, identity: identify(source, commit) }))
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: checkout.root, encoding: 'utf8' })).toBe('')
    return runs
  } finally {
    checkout.remove()
    expect(existsSync(checkout.root)).toBe(false)
  }
}

it('catches a planted mistake, accepts the repair and never touches the source', async () => {
  put('word.txt', 'my unfinished work\n')
  const runs = await runHere(planted)
  expect(runs.map((each) => [each.case, each.kind, each.exit, resultOf(each)])).toEqual([
    ['T-bad', 'planted', 1, 'passed'], ['T-bad-repaired', 'corrected', 0, 'passed'],
  ])
  expect(readFileSync(join(source, 'word.txt'), 'utf8')).toBe('my unfinished work\n')
})

it('tells a mistake that got through from a tool that could not run', async () => {
  const { repaired: _, ...base } = planted
  const runs = await runHere(
    { ...base, id: 'through', changes: [] },
    { ...base, id: 'wrong-reason', shows: ['another rule'] },
    { ...base, id: 'could-not-run', changes: [{ remove: 'word.txt' }] },
    { ...base, id: 'no-tool', args: ['no-such-tool.js'] },
    { ...base, id: 'cannot-plant', changes: [{ replace: 'word.txt', from: 'absent', to: 'x' }] },
  )
  expect(runs.map((each) => [each.case, resultOf(each)])).toEqual([
    ['through', 'failed'], ['wrong-reason', 'failed'], ['could-not-run', 'unverified'],
    ['no-tool', 'unverified'], ['cannot-plant', 'unverified'],
  ])
})

it('refuses a candidate whose packages are not the installed ones', () => {
  put('pnpm-lock.yaml', 'another\n')
  expect(() => createCheckout(source, objectId(source, 'HEAD^{commit}'))).toThrow('another lockfile')
})

it('does not count evidence of the commit before', async () => {
  const runs = await runHere(planted)
  put('word.txt', 'better\n')
  gitIn('commit', '--quiet', '-am', 'Next')
  const next = identify(source, objectId(source, 'HEAD^{commit}'))
  const claim = { id: 'T', force: 'required', cases: [{ id: 'T-bad', kind: 'planted' }], open: [] } as const
  expect(judge(claim, runs, next)).toMatchObject({ verdict: 'pending', current: [], historical: [{ case: 'T-bad' }] })
})

it('takes temporary and home paths out of what it records', () => {
  const line = publishable('  error in /tmp/inferos-evidence-Ab1/checkout/inferOS/a.ts', '/tmp/inferos-evidence-Ab1/checkout')
  expect(line).toBe('error in <checkout>/inferOS/a.ts')
  expect(publishable('x'.repeat(500), '/tmp/a/checkout')).toHaveLength(160)
})

it('covers the 12 laws, every checklist area and eight results, with unique IDs', () => {
  expect(LAW_ITEMS).toHaveLength(12)
  expect(RESULTS.map(({ id }) => id)).toEqual(['P1', 'P2', 'P3', 'P4', 'S1', 'S2', 'S3', 'S4'])
  expect(new Set(FOLLOW_UPS.map(({ area }) => area))).toEqual(new Set(AREAS))
  for (const ids of [ITEMS.map(({ id }) => id), PLANNED.map(({ id }) => id)]) expect(new Set(ids).size).toBe(ids.length)
  for (const { claim } of CASES) expect(ITEMS.map(({ id }) => id)).toContain(claim)
})

it('asks every law for all four kinds of evidence', () => {
  for (const { cases } of LAW_ITEMS) {
    expect(new Set(cases.map(({ kind }) => kind))).toEqual(new Set(['positive', 'planted', 'corrected', 'unavailable']))
  }
})

it('makes each unavailable case name its reason, so another failure cannot stand in for it', () => {
  for (const { id, exit, shows } of CASES.filter(({ kind }) => kind === 'unavailable')) {
    expect({ id, blocks: exit !== 0, named: shows.length > 0 }).toEqual({ id, blocks: true, named: true })
  }
})

it('keeps the published matrix equal to the recorded runs, made by this runner', () => {
  const evidence = readEvidence()
  expect(evidence.candidate.fixtures).toBe(runnerFingerprint())
  expect(readFileSync(FILES.matrix, 'utf8')).toBe(renderMatrix(evidence).text)
})
