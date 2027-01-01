import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runCommand } from './command.ts'
import type { Manifest, TrialDriver } from './contract.ts'
import { exampleManifest } from './example.ts'
import { compareCase, digestOf, objectionsTo, openCase, reduceTrial, replayCase } from './reduce.ts'
import { BUILDS, createSimulatedDriver, simulatedBuilds } from './simulated.ts'
import { startTrials } from './trials.ts'

/** One explorer trial on a made-up build, and the driver that ran it. */
async function explore(changes: Partial<Manifest> = {}) {
  const manifest: Manifest = { ...exampleManifest, trials: exampleManifest.trials.filter(({ role }) => role === 'explorer'), ...changes }
  const driver = createSimulatedDriver(simulatedBuilds)
  const [trial] = (await startTrials(manifest, driver).done).trials
  if (!trial) throw new Error('no trial')
  return { manifest, trial, driver }
}

async function freeze(changes: Partial<Manifest> = {}) {
  const explored = await explore(changes)
  const reduction = await reduceTrial(explored)
  if (reduction.status !== 'frozen') throw new Error(reduction.status)
  return { ...explored, source: reduction.case, digest: reduction.digest }
}

describe('reducer', () => {
  it('keeps the same failure in fewer steps, all of them needed', async () => {
    const { source, trial, driver } = await freeze()
    expect(source.originalActions).toEqual(trial.actions)
    expect(source.actions.length).toBeLessThan(trial.actions.length)
    expect(source.actions.map(({ kind }) => kind)).toEqual(['fill', 'fill', 'save', 'reload'])
    expect(source).toMatchObject({ classification: 'regression', minimal: true, browserProof: false })
    expect(source.runs.map(({ purpose, status, signature }) => [purpose, status, signature])).toEqual([
      ['candidate', 'failed', source.signature], ['candidate', 'failed', source.signature], ['control', 'passed', null],
    ])
    expect(new Set(source.runs.flatMap(({ contextId, storageId }) => [contextId, storageId])).size).toBe(6)
    for (const index of source.actions.keys()) {
      const shorter = { ...source, actions: source.actions.toSpliced(index, 1) }
      expect((await replayCase(shorter, { driver })).status).not.toBe('regression')
    }
  })

  it('separates intermittent, inherited and unavailable results from a regression', async () => {
    expect(await reduceTrial(await explore({ candidate: BUILDS.intermittent }))).toMatchObject({ status: 'intermittent' })
    expect((await freeze({ base: BUILDS.alreadyBroken })).source.classification).toBe('failing_base')
    const gone = { ...BUILDS.base, revision: 'f'.repeat(40) }
    expect(await reduceTrial(await explore({ base: gone }))).toMatchObject({ status: 'unavailable', reason: 'infrastructure_error' })
  })

  it('marks a case that ran out of replays', async () => {
    expect(await reduceTrial({ ...await explore(), maxReplays: 1 })).toMatchObject({ status: 'frozen', case: { minimal: false } })
  })

  it('does not take a stopped search for a shorter sequence', async () => {
    const { driver: inner, ...rest } = await explore()
    const driver: TrialDriver = {
      async open(request) {
        const session = await inner.open(request)
        return request.runId.endsWith('-shrink-2') ? { ...session, observe: async () => ({}) } : session
      },
    }
    expect(await reduceTrial({ ...rest, driver })).toMatchObject({ status: 'unavailable', reason: 'infrastructure_error' })
  })

  it('does not let a simulation stand in for a browser', async () => {
    const { source, driver } = await freeze()
    const recorded = { ...source, browserProof: true, client: { kind: 'chromium', driver: 'made-up', browserVersion: '1.0' } as const }
    expect(await replayCase(recorded, { driver })).toMatchObject({ status: 'unavailable', reason: 'mismatch' })
  })

  it('refuses a trial that did not fail', async () => {
    await expect(reduceTrial(await explore({ candidate: BUILDS.base }))).rejects.toThrow('only a failed trial')
  })

  it('accepts a repair only on matching, fresh evidence', async () => {
    const { source, digest, driver } = await freeze()
    const result = await compareCase(source, BUILDS.repaired, { driver })
    const terms = { source, digest, repaired: BUILDS.repaired, seen: new Set<string>() }
    expect(objectionsTo(result, terms)).toEqual([])
    const weaker = { ...source, failure: { ...source.failure, expected: source.failure.persisted } }
    expect(objectionsTo(result, { ...terms, source: weaker })).toEqual(['changed_case'])
    expect(objectionsTo(result, { ...terms, repaired: BUILDS.base })).toEqual(['unrelated_revision'])
    expect(objectionsTo(result, { ...terms, seen: new Set([result.runId]) })).toEqual(['stale_result'])
    expect(objectionsTo({ ...result, caseDigest: digestOf(weaker) }, terms)).toEqual(['stale_result'])
    expect(objectionsTo({ ...result, assertionVersion: 'other' }, terms)).toEqual(['changed_expectation'])
    expect(objectionsTo({ ...result, fixtureFingerprint: 'other' }, terms)).toEqual(['changed_fixture'])
    const broken = await compareCase(source, BUILDS.candidate, { driver })
    expect(objectionsTo(broken, { ...terms, repaired: BUILDS.candidate })).toEqual(['not_passed'])
    expect(() => openCase(weaker, digest)).toThrow('not the one that was frozen')
    expect(() => openCase(weaker, digestOf(weaker))).toThrow('does not match its signature')
  })
})

describe('commands', () => {
  it('shows every step, then replays the exported case with the printed command', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'trial-replay-'))
    const quiet = () => {}
    try {
      const lines: string[] = []
      const out = join(folder, 'out')
      expect(await runCommand(['demo', '--out', out], (line) => void lines.push(line))).toBe(0)
      expect(lines[0]).toContain('SIMULATED')
      const command = lines.find((line) => line.startsWith('Replay with: '))?.split(' ').slice(4) ?? []
      expect(await runCommand(command, quiet)).toBe(0)
      const path = join(out, 'case.json')
      const text = readFileSync(path, 'utf8')
      const exported = text + readFileSync(join(out, 'report.json'), 'utf8')
      expect(exported).not.toContain('losesBody')
      expect(exported).not.toContain(folder)

      // The same candidate without its fault, and then no candidate at all.
      expect(await runCommand(command, quiet, createSimulatedDriver([BUILDS.base, BUILDS.candidate]))).toBe(1)
      expect(await runCommand(command, quiet, createSimulatedDriver([BUILDS.base]))).toBe(2)
      writeFileSync(path, text.replace('"minimal": true', '"minimal": false'))
      await expect(runCommand(command, quiet)).rejects.toThrow('not the one that was frozen')
      await expect(runCommand(['demo', '--out', out], quiet)).rejects.toThrow('EEXIST')
    } finally {
      rmSync(folder, { recursive: true })
    }
  })

  it('refuses incomplete arguments', async () => {
    for (const args of [[], ['other'], ['replay', 'case.json'], ['demo', 'extra']]) {
      await expect(runCommand(args, () => {})).rejects.toThrow('use `demo')
    }
  })
})
