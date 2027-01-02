import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { syntheticManifest } from '../../libs/workshop-run/fixtures.ts'
import { openHost } from './host.ts'
import { SCENARIOS, runScenario } from './scenarios.ts'

const root = mkdtempSync(join(tmpdir(), 'run-contract-test-'))
afterEach(() => rmSync(root, { recursive: true, force: true }))

const cli = (args: readonly string[], input = '') =>
  spawnSync(process.execPath, ['cli.ts', ...args], { cwd: import.meta.dirname, input, encoding: 'utf8' })

describe('the dry-run host', () => {
  it('gives an attempt a copy, and deletes only that copy', () => {
    const host = openHost(root)
    const manifest = syntheticManifest()
    const { durable, attempt } = manifest.paths
    const notes = (folder: string) => readFileSync(join(root, folder, 'notes.txt'), 'utf8')
    host.create(manifest)
    const before = notes(durable)
    host.must(manifest.runId, { by: 'developer', op: 'start' })
    expect(notes(attempt)).not.toBe(before)
    host.must(manifest.runId, { by: 'developer', op: 'stop' })
    host.must(manifest.runId, { by: 'launcher', op: 'report-exited' })
    expect(existsSync(join(root, attempt))).toBe(false)
    expect(notes(durable)).toBe(before)
  })

  it('stops a demonstration that does not go as written', () => {
    const host = openHost(root)
    host.create(syntheticManifest())
    expect(() => host.must('run-demo01', { by: 'product-session', op: 'start' })).toThrow('not_permitted')
    expect(() => host.refused('wrong_state', 'run-demo01', { by: 'developer', op: 'start' })).toThrow('accepted')
  })
})

describe('the demonstrations', () => {
  it.each([
    ['positive', 'passed'], ['failure', 'failed'], ['corrected', 'passed'], ['unavailable', 'unavailable'],
    ['crash', 'passed'], ['refusals', 'passed'],
  ] as const)('%s ends as %s', (name, result) => {
    expect(runScenario(name)).toMatchObject({ result })
  })

  it('cover every scenario', () => expect(SCENARIOS).toHaveLength(6))

  it('never claim a live account', () => {
    for (const name of SCENARIOS) expect(JSON.stringify(runScenario(name))).not.toContain('live-account')
  })
})

describe('the command', () => {
  it.each([
    [0, ['demo']], [0, ['demo', 'positive']], [1, ['demo', 'failure']], [0, ['demo', 'corrected']], [2, ['demo', 'unavailable']],
    [2, ['demo', 'other']], [2, ['check']], [2, ['check', 'no-such-file.json']], [2, ['check', '-']], [2, []],
  ] as const)('exits with %i for %j', (status, args) => {
    expect(cli(args).status).toBe(status)
  })

  it('accepts its own example, and names what is wrong with another', () => {
    const example = cli(['example']).stdout
    expect(cli(['check', '-'], example)).toMatchObject({ status: 0 })
    const wrong = cli(['check', '-'], example.replace('"owner"', '"token"'))
    expect(wrong.status).toBe(1)
    expect(wrong.stdout).toContain('token: unknown field')
  })
})
