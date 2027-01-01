import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE } from '../workshop-journey/feature-map.ts'
import { freshPool, loadPool } from './attempts.ts'
import { judge, signatureOf, type Action, type State } from './contract.ts'
import type { Driver } from './driver.ts'
import { main } from './main.ts'
import { compareCase, digestOf, objectionsTo, openCase, reduceTrial, replayCase } from './reduce.ts'
import { planFor } from './roles.ts'
import { COMMITS, scriptedDriver, scriptedProvision, type Behavior } from './scripted.ts'
import type { Provision } from './session.ts'
import { defaultTrials, startTrials, type TrialOptions, type TrialsReport } from './trials.ts'

const info = { caseId: 'CASE-17', linearId: 'FAC-569', slackThread: 'C0SYNTHETIC:1700000000.000100', agentUnderTest: null }
const edit: Action = { kind: 'edit' }
const accept: Action = { kind: 'accept', via: 'click' }
const drop: Action = { kind: 'accept-and-drop-reply' }
const reload: Action = { kind: 'reload' }
const never = () => new Promise<never>(() => {})

const world = (behavior?: Behavior) => {
  const { provision, states } = scriptedProvision()
  return { provision, states, driver: scriptedDriver(states, behavior) }
}
const start = (options: Pick<TrialOptions, 'provision' | 'driver'> & Partial<TrialOptions>) => startTrials({ info, surface: 'stand-in', ...options })
const endings = ({ trials }: TrialsReport) => trials.map(({ role, ending }) => [role, ending.status])

async function explore(fault: 'none' | 'accept-unbound' = 'accept-unbound', behavior?: Behavior) {
  const parts = world(behavior)
  const report = await start({ ...parts, fault }).done
  const trial = report.trials.find(({ role }) => role === 'explorer')
  if (!trial) throw new Error('no explorer')
  return { ...parts, report, trial, maxShrinkRuns: 20 }
}
async function freeze() {
  const explored = await explore()
  const reduction = await reduceTrial(explored)
  if (reduction.status !== 'frozen') throw new Error(reduction.status)
  return { ...explored, source: reduction.case, digest: reduction.digest }
}

describe('the rules', () => {
  const saved: State = { visible: { value: 'after', pending: false }, persisted: { value: 'after', pending: false, writes: 1 } }
  const unsaved: State = { visible: { value: 'after', pending: true }, persisted: { value: 'before', pending: true, writes: 0 } }
  const twice: State = { ...saved, persisted: { ...saved.persisted, writes: 2 } }

  it.each<[string, Action[], State, boolean]>([
    ['one accept, saved', [edit, accept, reload], saved, true],
    ['one accept, still pending', [edit, accept, reload], unsaved, false],
    ['one accept, two revisions', [edit, accept, reload], twice, false],
    ['saved, but the page shows the old value', [edit, accept, reload], { ...saved, visible: { value: 'before', pending: false } }, false],
    ['a dropped reply, saved', [edit, drop, reload], saved, true],
    ['a dropped reply, not saved', [edit, drop, reload], unsaved, true],
    ['a dropped reply, two revisions', [edit, drop, reload], twice, false],
    ['no accept, not saved', [edit, reload], unsaved, true],
    ['no accept, saved anyway', [edit, reload], saved, false],
  ])('%s', (_, actions, state, holds) => {
    expect(judge(actions, state).failure === undefined).toBe(holds)
  })
})

describe('trials', () => {
  it('runs five roles on a healthy build without a finding, each in its own workspace', async () => {
    const report = await start(world()).done
    expect(endings(report)).toEqual([
      ['directed', 'completed'], ['explorer', 'completed'], ['randomized', 'completed'], ['recovery', 'completed'], ['regression', 'completed'],
    ])
    expect(report).toMatchObject({ slackThread: info.slackThread, findings: [], coverage: { rolesMissing: [] }, totals: { modelCalls: 0, modelCostUsd: 0 } })
    expect(new Set(report.trials.map(({ storage }) => storage)).size).toBe(5)
    expect(report.trials.every(({ isolated }) => isolated)).toBe(true)
  })

  it('sees a planted fault in every role and reports one unconfirmed finding', async () => {
    const { report } = await explore()
    expect(endings(report).map(([, status]) => status)).toEqual(['failed', 'failed', 'failed', 'failed', 'failed'])
    expect(report.findings).toMatchObject([{ confirmed: false, seenIn: { length: 5 }, failure: { actual: { persisted: { writes: 0 } } } }])
  })

  it('cancels one trial whose page hangs, and leaves the others alone', async () => {
    const { provision, states } = world()
    const closed: string[] = []
    const driver = scriptedDriver(states, undefined, (session, { manifest }) => ({
      perform: (action) => manifest.runId === 'attempt-1' ? never() : session.perform(action),
      close: async () => void closed.push(manifest.runId),
    }))
    const run = start({ provision, driver, onAction: (role) => { if (role === 'directed') setImmediate(() => run.cancel(role)) } })
    const report = await run.done
    expect(endings(report).map(([, status]) => status)).toEqual(['cancelled', 'completed', 'completed', 'completed', 'completed'])
    expect(report.trials[0]?.actions).toMatchObject([{ outcome: 'unknown' }])
    expect(closed).toContain('attempt-1')
  })

  it('stops at the time and action limits', async () => {
    const { provision, states } = world()
    const slow = scriptedDriver(states, undefined, () => ({ perform: never }))
    const [directed] = defaultTrials()
    if (!directed) throw new Error('no trial')
    expect((await start({ provision, driver: slow, trials: [{ ...directed, maxMs: 30 }] }).done).trials[0]?.ending).toEqual({ status: 'budget_stop', limit: 'time' })
    expect((await start({ ...world(), trials: [{ ...directed, maxActions: 2 }] }).done).trials[0]?.ending).toEqual({ status: 'budget_stop', limit: 'actions' })
  })

  it('opens no browser for a workspace that comes too late, and gives the workspace back', async () => {
    const { provision, states } = world()
    const events: string[] = []
    const inner = scriptedDriver(states)
    const driver: Driver = { open: (...request) => { events.push('opened'); return inner.open(...request) } }
    let arrive = () => {}
    const arrived = new Promise<void>((resolve) => { arrive = resolve })
    const late: Provision = async (request) => {
      await arrived
      return { ...await provision(request), release: async () => void events.push('released') }
    }
    const [directed] = defaultTrials()
    if (!directed) throw new Error('no trial')
    const report = await start({ provision: late, driver, trials: [{ ...directed, maxMs: 20 }] }).done
    expect(report.trials[0]).toMatchObject({ ending: { status: 'budget_stop', limit: 'time' }, cleanup: 'closed', attempt: null })
    arrive()
    await vi.waitFor(() => expect(events).toEqual(['released']))
  })

  it('never opens a role that was cancelled while it waited', async () => {
    const run = start({ ...world(), workers: 1 })
    run.cancel('regression')
    const report = await run.done
    expect(report.trials[4]).toMatchObject({ role: 'regression', ending: { status: 'cancelled' }, storage: null, actions: [] })
    expect(endings(report).slice(0, 4).map(([, status]) => status)).toEqual(['completed', 'completed', 'completed', 'completed'])
  })

  it('tells a page that stalls and a broken tool from a product failure', async () => {
    const endsWith = async (error: Error) => {
      const { provision, states } = world()
      const driver = scriptedDriver(states, undefined, () => ({ perform: async () => { throw error } }))
      return (await start({ provision, driver }).done).trials[0]?.ending
    }
    expect(await endsWith(Object.assign(new Error('fill("synthetic-password")'), { name: 'TimeoutError' })))
      .toEqual({ status: 'unconfirmed', reason: 'the expected state did not appear in time' })
    expect(await endsWith(new Error('fill("synthetic-password")'))).toEqual({ status: 'infrastructure_error', reason: 'the browser could not do this step' })
  })

  it('refuses a workspace twice, and another build halfway', async () => {
    const { provision, driver, states } = world()
    const first = provision({ runId: 'x', build: 'candidate' })
    const reused: Provision = () => first
    const again = await start({ provision: reused, driver }).done
    expect(again.trials.filter(({ ending }) => 'reason' in ending && ending.reason === 'the workspace was used before')).toHaveLength(4)
    const mixed: Provision = (request) => provision({ ...request, build: states.length === 3 ? 'base' : 'candidate' })
    expect(endings(await start({ provision: mixed, driver }).done).filter(([, status]) => status === 'mismatch')).toHaveLength(1)
  })

  it('notices a workspace that another run changed', async () => {
    const { provision, states } = world()
    const driver = scriptedDriver(states, undefined, (_, { manifest }) => ({
      close: async () => { if (manifest.runId === 'attempt-5' && states[0]) states[0].pending = true },
    }))
    expect((await start({ provision, driver }).done).trials.map(({ isolated }) => isolated)).toEqual([false, true, true, true, true])
  })

  it('validates what a model planner chooses and records the model', async () => {
    const planner = { kind: 'model', client: 'codex', model: 'made-up', effort: 'low' } as const
    const answers: unknown[] = [edit, accept, reload, null]
    const good = await start({ ...world(), explorer: { planner, next: async ({ step }) => answers[step] } }).done
    expect(good.trials[1]).toMatchObject({ planner, ending: { status: 'completed' } })
    expect(good.totals).toMatchObject({ modelCalls: 4, modelCostUsd: null })
    const bad = await start({ ...world(), explorer: { planner, next: async () => ({ kind: 'edit', value: 'rm' }) } }).done
    expect(bad.trials[1]?.ending).toEqual({ status: 'infrastructure_error', reason: 'the planner chose something outside the action space' })
  })

  it('plans the same for the same seed', () => {
    expect(planFor('randomized', 7, 12)).toEqual(planFor('randomized', 7, 12))
    expect(new Set([1, 2, 3, 4, 5].map((seed) => JSON.stringify(planFor('explorer', seed, 12)))).size).toBeGreaterThan(1)
  })
})

describe('the reducer', () => {
  it('keeps the same failure in three steps, with two failures and a passing control', async () => {
    const { source, trial, report } = await freeze()
    expect(source.actions).toEqual([edit, { kind: 'accept', via: 'keyboard' }, reload])
    expect(source.originalActions).toEqual(trial.actions)
    expect(source.originalActions.length).toBeGreaterThan(3)
    expect(source).toMatchObject({ classification: 'regression', simulatedFault: 'accept-unbound', minimal: true, trialIds: { length: 5 } })
    expect(source.runs.map(({ status, fault, signature }) => [status, fault, signature])).toEqual([
      ['failed', 'accept-unbound', source.signature], ['failed', 'accept-unbound', source.signature], ['passed', 'none', null],
    ])
    expect(new Set([...report.trials, ...source.runs].map(({ storage }) => storage)).size).toBe(8)
  })

  it('says how to replay a case on one Workshop or on two revisions', async () => {
    const { source, ...explored } = await freeze()
    expect(source.rerun).toContain('--attempts <folder> --fault accept-unbound')
    const sameCommit: Provision = (request) => explored.provision({ ...request, build: 'candidate' })
    expect(await reduceTrial({ ...explored, provision: sameCommit }))
      .toMatchObject({ status: 'frozen', case: { rerun: expect.stringContaining('--fresh --fault accept-unbound') } })
  })

  it('marks a case that ran out of attempts', async () => {
    expect(await reduceTrial({ ...await explore(), maxShrinkRuns: 0 })).toMatchObject({ status: 'frozen', case: { minimal: false } })
  })

  it('gives no case for a fault that comes and goes, or one build on both sides', async () => {
    const candidateOnly = (fails: (session: number) => boolean): Behavior => (session, commit) => commit === COMMITS.candidate && fails(session) ? 'ignores' : 'saves'
    const steady = candidateOnly(() => true)
    expect(await reduceTrial(await explore('none', steady))).toMatchObject({ status: 'frozen', case: { simulatedFault: 'none', classification: 'regression' } })
    const inherited = await explore('none', () => 'saves twice')
    const once = await explore('none', candidateOnly((session) => session <= 5))
    expect(await reduceTrial({ ...once, maxShrinkRuns: 0 })).toMatchObject({ status: 'not_reproduced' })
    const sometimes = await explore('none', candidateOnly((session) => session <= 6))
    expect(await reduceTrial({ ...sometimes, maxShrinkRuns: 0 })).toMatchObject({ status: 'intermittent' })
    expect(await reduceTrial(inherited)).toMatchObject({ status: 'frozen', case: { classification: 'failing_base' } })
    const mislabelled = await explore('none', (session) => session <= 7 ? 'ignores' : 'saves')
    const sameBuild: Provision = (request) => mislabelled.provision({ ...request, build: 'candidate' })
    expect(await reduceTrial({ ...mislabelled, provision: sameBuild, maxShrinkRuns: 0 })).toMatchObject({ status: 'same_build' })
  })

  it('replays a case on the recorded builds only', async () => {
    const { source, provision, driver } = await freeze()
    expect(await replayCase(source, { provision, driver })).toMatchObject({ verdict: 'regression', replays: { length: 3 } })
    const rebuilt: Driver = {
      async open(...request) {
        const session = await driver.open(...request)
        return { ...session, build: { ...session.build, page: '0'.repeat(64) } }
      },
    }
    expect(await replayCase(source, { provision, driver: rebuilt })).toMatchObject({ verdict: 'unavailable', replays: [{ status: 'mismatch' }, {}] })
    const empty: Provision = async () => { throw new Error('none left') }
    expect(await replayCase(source, { provision: empty, driver })).toMatchObject({ verdict: 'unavailable' })
  })

  it('accepts a repair only on matching, fresh evidence, and no changed case', async () => {
    const { source, digest, provision, driver } = await freeze()
    const result = await compareCase(source, { provision, driver })
    const wanted = { digest, commit: COMMITS.candidate, seen: new Set<string>() }
    expect(objectionsTo(result, wanted)).toEqual([])
    expect(objectionsTo(result, { ...wanted, commit: COMMITS.base })).toEqual(['unrelated_revision'])
    expect(objectionsTo(result, { ...wanted, seen: new Set([result.replay.record.runId]) })).toEqual(['stale_result'])
    const broken = scriptedDriver(world().states)
    expect(objectionsTo(await compareCase(source, { provision, driver: broken }), { ...wanted, commit: COMMITS.candidate })).toContain('not_passed')

    const weaker = { ...source, failure: { ...source.failure, expected: { visible: {}, persisted: { writes: 0 } } } }
    expect(openCase(JSON.parse(JSON.stringify(source)), digest)).toEqual(source)
    expect(() => openCase(weaker, digest)).toThrow('not the one that was frozen')
    expect(digestOf(weaker)).not.toBe(digest)
    const contradicting = { ...source, signature: signatureOf({ ...source.failure, assertion: 'nothing-saved-without-accept' }) }
    expect(() => openCase(contradicting, digestOf(contradicting))).toThrow('does not match its signature')
    expect(() => openCase({ ...source, fixtureFingerprint: '0'.repeat(64) }, digest)).toThrow('its fixture')
    expect(JSON.stringify(source)).not.toContain('synthetic-password')
  })
})

describe('the command line', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'browser-trials-'))
    vi.stubEnv('CFOS_API_PASSWORD', 'synthetic-password')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true })
  })
  const put = (build: string, name: string, workspace: string, candidateCommit = COMMITS.candidate) => {
    mkdirSync(join(folder, build), { recursive: true })
    writeFileSync(join(folder, build, name), JSON.stringify({ runId: name, worktreeId: build, owner: 'owner', workspace, url: 'http://localhost:8790', candidateCommit }))
  }
  const run = async (...args: string[]) => {
    const lines: string[] = []
    const code = await main(args, async () => { throw new Error('not installed') }, (line) => lines.push(line))
    return { code, output: lines.join('\n') }
  }

  it('hands out each manifest once, in the order of their names', async () => {
    put('candidate', '10.json', 'a'.repeat(16))
    put('candidate', '2.json', 'b'.repeat(16))
    const pool = loadPool(folder, 'synthetic-password')
    const next = async () => (await pool.provision({ runId: 'x', build: 'candidate' })).manifest.runId
    expect([await next(), await next(), pool.left('candidate')]).toEqual(['2.json', '10.json', 0])
    await expect(next()).rejects.toThrow('no unused candidate manifest')
  })

  it('makes a new user, password and seeded workspace for every fresh attempt', async () => {
    const commit = 'a'.repeat(40)
    const calls: string[] = []
    const answers: Record<string, string> = {
      'new-workspace': JSON.stringify({ urlId: 'w'.repeat(22) }), 'list-chats': '[]', 'new-chat': '0', 'get-chat-metadata': '{}',
      'merge-changes': '{"outcome":"merged"}',
      'subscribe-to-workpieces': [
        { event: 'entry', args: { summary: { id: 1, type: 'gadget', title: FIXTURE.gadgetTitle, commitId: commit } } }, { event: 'ready', args: {} },
      ].map((line) => JSON.stringify(line)).join('\n'),
    }
    const pool = freshPool({
      runId: 'run1', worktreeId: 'trial1', owner: 'journey-demo', candidateCommit: commit, mode: 'built',
      url: 'http://localhost:8801', health: 'healthy', readyAt: '2026-12-31T21:00:00Z', clean: true, current: true,
    }, () => async (args) => {
      const command = (args[0] === 'open-workspace' ? args[2] : args[0]) ?? ''
      calls.push(command)
      return answers[command] ?? 'null'
    })
    const [first, second] = [await pool.provision({ runId: 'x', build: 'candidate' }), await pool.provision({ runId: 'y', build: 'base' })]
    expect(first.manifest).toMatchObject({ url: 'http://localhost:8801', candidateCommit: commit, workspace: 'w'.repeat(22) })
    expect(first.manifest.owner).not.toBe(second.manifest.owner)
    expect(first.password).not.toBe(second.password)
    expect(calls.filter((command) => command === 'create-account' || command === 'merge-changes'))
      .toEqual(['create-account', 'merge-changes', 'create-account', 'merge-changes'])
  })

  it('refuses a shared workspace, mixed commits and too few manifests', async () => {
    put('candidate', '1.json', 'a'.repeat(16))
    expect(await run('run', '--attempts', folder)).toMatchObject({ code: 2, output: expect.stringContaining('need 5') })
    put('candidate', '2.json', 'b'.repeat(16), COMMITS.base)
    expect(await run('run', '--attempts', folder)).toMatchObject({ code: 2, output: expect.stringContaining('different commits') })
    put('candidate', '2.json', 'a'.repeat(16))
    expect(await run('run', '--attempts', folder)).toMatchObject({ code: 2, output: expect.stringContaining('same workspace') })
  })

  it.each([[[]], [['other']], [['run']], [['replay', 'case.json']], [['run', '--token=word']], [['run', '--fresh', '--attempts', 'word']]])('is incomplete for %j and repeats nothing', async (args) => {
    const { code, output } = await run(...args)
    expect(code).toBe(2)
    expect(output).not.toContain('word')
  })

  it('needs a planted fault to be asked for again, and a case from a Workshop', async () => {
    const { source } = await freeze()
    const recorded = { ...source, surface: 'workshop' as const }
    const save = (value: typeof source) => {
      writeFileSync(join(folder, 'case.json'), JSON.stringify(value))
      return ['replay', join(folder, 'case.json'), '--attempts', folder, '--digest', digestOf(value)]
    }
    expect(await run(...save(recorded))).toMatchObject({ code: 2, output: expect.stringContaining('pass the same --fault') })
    expect(await run(...save(source), '--fault', 'accept-unbound')).toMatchObject({ code: 2, output: expect.stringContaining('stand-in pages') })
  })
})
