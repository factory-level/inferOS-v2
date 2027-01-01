import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  manifestSchema, observationSchema, type Action, type Manifest, type Observation, type Planner, type TrialDriver, type TrialSession,
} from './contract.ts'
import { exampleManifest as manifest } from './example.ts'
import { reduceTrial } from './reduce.ts'
import { planFor } from './roles.ts'
import { followList, runSession } from './session.ts'
import { BUILDS, createSimulatedDriver, simulatedBuilds } from './simulated.ts'
import { startTrials, type TrialResult, type TrialsReport } from './trials.ts'

const simulated = () => createSimulatedDriver(simulatedBuilds)
const healthy: Manifest = { ...manifest, candidate: BUILDS.base }
const only = (source: Manifest, role: string): Manifest => ({ ...source, trials: source.trials.filter((trial) => trial.role === role) })

function get(report: TrialsReport, role: string): TrialResult {
  const found = report.trials.find((trial) => trial.role === role)
  if (!found) throw new Error(`no ${role} trial`)
  return found
}

/** The simulated driver with parts of each session replaced. */
function driverWith(change: (session: TrialSession, runId: string) => Partial<TrialSession>): TrialDriver {
  const inner = simulated()
  return {
    async open(request) {
      const session = await inner.open(request)
      return { ...session, ...change(session, request.runId) }
    },
  }
}

/** Changes what the page or storage seems to say. Observation 1 is the baseline, 2 follows the first action. */
const observing = (change: (observation: Observation, count: number) => unknown) => driverWith((session) => {
  let count = 0
  return {
    async observe(signal) {
      count += 1
      return change(observationSchema.parse(await session.observe(signal)), count)
    },
  }
})

const never = () => new Promise<never>(() => {})
const title = (value: string): Action => ({ kind: 'fill', field: 'title', value })
const save: Action = { kind: 'save', via: 'click' }
const retry: Action = { kind: 'retry', via: 'click' }
const reload: Action = { kind: 'reload' }
const lose: Action = { kind: 'drop-next-reply' }

const run = (actions: Action[], driver: TrialDriver) => runSession({
  driver, runId: 'run-1', build: BUILDS.base, fixture: manifest.fixture, budget: { maxActions: 50, maxMs: 30_000 }, cleanupMs: 1_000,
  planner: followList(actions), strict: true, signal: new AbortController().signal, used: new Set(),
})

afterEach(() => void vi.useRealTimers())

describe('trials', () => {
  it('runs five roles on a broken build and groups what they saw into one finding', async () => {
    const report = await startTrials(manifest, simulated()).done
    expect(report.trials.map(({ role, ending }) => [role, ending.status])).toEqual([
      ['directed', 'failed'], ['explorer', 'failed'], ['randomized', 'completed'], ['recovery', 'completed'], ['regression', 'completed'],
    ])
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]).toMatchObject({ matchesReport: true, confirmed: false })
    expect(report.findings[0]?.evidence.map(({ runId }) => runId)).toEqual(['CASE-17-directed-1', 'CASE-17-explorer-2'])
    expect(report).toMatchObject({ simulated: true, browserProof: false, totals: { modelCalls: 0, modelCostUsd: 0 } })
    const places = report.trials.flatMap(({ identity }) => [identity?.contextId, identity?.storageId])
    expect(new Set(places).size).toBe(10)
  })

  it('finds nothing on a known-good build, with every rule checked', async () => {
    const report = await startTrials(healthy, simulated()).done
    expect(report.trials.map(({ ending }) => ending.status)).toEqual(Array.from({ length: 5 }, () => 'completed'))
    expect(report.coverage.rolesMissing).toEqual([])
    for (const count of Object.values(report.coverage.checks)) expect(count).toBeGreaterThan(0)
  })

  it('finds nothing on a known-good build with 50 other seeds', async () => {
    for (let seed = 10; seed < 60; seed += 1) {
      const report = await startTrials({ ...healthy, trials: healthy.trials.map((trial) => ({ ...trial, seed })) }, simulated()).done
      expect({ seed, findings: report.findings }).toEqual({ seed, findings: [] })
    }
  })

  it('plans the same for the same seed and something else for another', () => {
    for (const trial of manifest.trials) {
      expect(planFor(manifest, trial)).toEqual(planFor(manifest, trial))
      if (trial.role === 'explorer') expect(planFor(manifest, trial)).not.toEqual(planFor(manifest, { ...trial, seed: 99 }))
    }
  })

  it('never has more sessions open than there are workers', async () => {
    let open = 0
    let most = 0
    const driver = driverWith((session) => {
      open += 1
      most = Math.max(most, open)
      return {
        async close() {
          open -= 1
          await session.close()
        },
      }
    })
    await startTrials({ ...healthy, limits: { ...healthy.limits, workers: 2 } }, driver).done
    expect({ open, most }).toEqual({ open: 0, most: 2 })
  })

  it('cancels one running trial, closes it and leaves the others alone', async () => {
    const before = await startTrials(manifest, simulated()).done
    const closed: string[] = []
    let stuck = () => {}
    const isStuck = new Promise<void>((resolve) => { stuck = resolve })
    const trials = startTrials(manifest, driverWith((session, runId) => ({
      perform(action, signal) {
        if (!runId.includes('recovery')) return session.perform(action, signal)
        stuck()
        return never()
      },
      async close() {
        closed.push(runId)
        await session.close()
      },
    })))
    await isStuck
    trials.cancel('CASE-17-recovery-4')
    const after = await trials.done
    expect(get(after, 'recovery')).toMatchObject({ ending: { status: 'cancelled' }, actions: [{ outcome: 'unknown' }], cleanup: 'closed' })
    expect(closed).toContain('CASE-17-recovery-4')
    for (const role of ['directed', 'explorer', 'randomized', 'regression']) {
      const [now, then] = [get(after, role), get(before, role)]
      expect(now.ending).toEqual(then.ending)
      expect(now.actions.map(({ action }) => action)).toEqual(then.actions.map(({ action }) => action))
    }
  })

  it('never opens a trial that was cancelled while it waited', async () => {
    const opened: string[] = []
    const trials = startTrials({ ...healthy, limits: { ...healthy.limits, workers: 1 } }, driverWith((_, runId) => {
      opened.push(runId)
      return {}
    }))
    trials.cancel('CASE-17-regression-5')
    expect(get(await trials.done, 'regression')).toMatchObject({ ending: { status: 'cancelled' }, actions: [] })
    expect(opened).toHaveLength(4)
    expect(() => trials.cancel('other')).toThrow('no trial')
  })

  it('stops at the action limit and at the time limit', async () => {
    const short = only(healthy, 'directed')
    const limited = { ...short, trials: short.trials.map((trial) => ({ ...trial, budget: { maxActions: 2, maxMs: 1_000 } })) }
    const byActions = get(await startTrials(limited, simulated()).done, 'directed')
    expect(byActions.ending).toEqual({ status: 'budget_stop', limit: 'actions' })
    expect(byActions.actions).toHaveLength(2)

    vi.useFakeTimers()
    const hanging = startTrials(limited, driverWith(() => ({ perform: never }))).done
    await vi.advanceTimersByTimeAsync(1_000)
    expect(get(await hanging, 'directed')).toMatchObject({ ending: { status: 'budget_stop', limit: 'time' }, cleanup: 'closed' })
  })

  it('closes a session that opens only after the time limit', async () => {
    vi.useFakeTimers()
    let closed = 0
    const inner = driverWith((session) => ({
      async close() {
        closed += 1
        await session.close()
      },
    }))
    const done = startTrials(only(healthy, 'directed'), {
      async open(request) {
        await new Promise((resolve) => { setTimeout(resolve, 31_000) })
        return inner.open(request)
      },
    }).done
    await vi.advanceTimersByTimeAsync(31_000)
    expect(get(await done, 'directed')).toMatchObject({ ending: { status: 'budget_stop' }, identity: null, cleanup: 'closed' })
    expect(closed).toBe(1)
  })

  it('stops using a worker whose session would not close', async () => {
    const limits = { ...healthy.limits, workers: 1, cleanupMs: 5 }
    const report = await startTrials({ ...healthy, limits }, driverWith(() => ({ close: never }))).done
    expect(get(report, 'directed')).toMatchObject({ ending: { status: 'completed' }, cleanup: 'failed' })
    expect(get(report, 'explorer').ending).toEqual({ status: 'infrastructure_error', code: 'no_worker' })
  })

  it('refuses a manifest that promises more than the run allows', () => {
    expect(() => startTrials({ ...manifest, limits: { ...manifest.limits, totalActions: 149 } }, simulated())).toThrow('more actions than the run allows')
    const planner = { kind: 'model', client: 'codex', model: 'made-up', effort: 'high' }
    const trials = manifest.trials.map((trial) => ({ ...trial, planner }))
    expect(manifestSchema.safeParse({ ...manifest, trials }).success).toBe(false)
    expect(manifestSchema.safeParse({ ...manifest, trials, limits: { ...manifest.limits, modelCalls: 155 } }).success).toBe(true)
  })
})

describe('model planners', () => {
  const planner = { kind: 'model', client: 'claude-code', model: 'made-up-model', effort: 'high' } as const
  const explorer = only(manifest, 'explorer')
  const planned: Manifest = {
    ...explorer, trials: explorer.trials.map((trial) => ({ ...trial, planner })),
    limits: { ...manifest.limits, modelCalls: 31 }, agentUnderTest: { model: 'another-model', effort: 'low' },
  }
  const withPlanner = (next: Planner['next']) => startTrials(planned, simulated(), { modelPlanner: () => ({ next }) }).done

  it('records the actions that were really taken, and replays them without the planner', async () => {
    const actions = [title('Gate notes'), { kind: 'fill', field: 'body', value: 'Bring gloves.' } as const, save, reload]
    let calls = 0
    const report = await withPlanner(async ({ step }) => {
      calls += 1
      return actions[step] ?? null
    })
    const trial = get(report, 'explorer')
    expect(trial.actions.map(({ action }) => action)).toEqual(actions)
    expect(report).toMatchObject({ agentUnderTest: { model: 'another-model' }, totals: { modelCalls: 4, modelCostUsd: null } })
    // Another driver instance would count its contexts from 1 again and look reused.
    const fresh = driverWith((_, runId) => ({
      identity: { ...trial.identity, build: runId.endsWith('-control') ? BUILDS.base : BUILDS.candidate, contextId: runId, storageId: runId },
    }))
    expect(await reduceTrial({ manifest: planned, trial, driver: fresh })).toMatchObject({ status: 'frozen', case: { planner } })
    expect(calls).toBe(4)
  })

  it('refuses actions outside the fixture, and never falls back to a script', async () => {
    for (const action of [title('Something else'), { kind: 'select-draft', draftId: 'D-99' }, { kind: 'run', script: 'x' }]) {
      const trial = get(await withPlanner(async () => action), 'explorer')
      expect(trial).toMatchObject({ ending: { status: 'infrastructure_error', code: 'plan_failed' }, actions: [] })
    }
    const unplanned = get(await startTrials(planned, simulated()).done, 'explorer')
    expect(unplanned.ending).toEqual({ status: 'infrastructure_error', code: 'plan_failed' })
  })
})

describe('assertions', () => {
  it('accepts a lost answer, a refusal and a retry that work', async () => {
    const record = await run(
      [title('Gate notes'), lose, save, { kind: 'revoke' }, retry, { kind: 'grant' }, retry, { kind: 'restart' }, reload], simulated())
    expect(record).toMatchObject({
      ending: { status: 'completed' }, checks: { 'refused-after-revocation': 1, 'saved-value-survives-reload': 1 },
    })
  })

  it('accepts either outcome of a save whose answer never came', async () => {
    const actions = [title('Gate notes'), lose, save, reload, title('Roof notes'), save, reload]
    expect((await run(actions, simulated())).ending).toEqual({ status: 'completed' })
  })

  it.each([
    { name: 'a second write on retry', actions: [title('Gate notes'), lose, save, retry], from: 5, assertion: 'one-write-per-save', writes: 2 },
    { name: 'a write without a save', actions: [title('Gate notes')], from: 2, assertion: 'one-write-per-save', writes: 1 },
    { name: 'a write after revocation', actions: [title('Gate notes'), { kind: 'revoke' } as const, save], from: 4, assertion: 'refused-after-revocation', writes: 1 },
  ])('notices $name', async ({ actions, from, assertion, writes }) => {
    const record = await run(actions, observing((seen, count) => (count >= from ? { ...seen, writes: seen.writes + 1 } : seen)))
    expect(record.ending).toMatchObject({ status: 'failed', failure: { assertion, persisted: { writes } } })
  })

  it('tells a wrong screen from a wrong record, and never copies unknown text', async () => {
    const secret = 'Bearer made-up-token'
    const record = await run([title('Gate notes'), save, reload],
      observing((seen, count) => (count === 4 ? { ...seen, screen: { ...seen.screen, body: secret } } : seen)))
    expect(record.ending).toMatchObject({
      status: 'failed', failure: { visible: { body: '[unlisted text, 20 characters]' }, persisted: { body: 'Bring a ladder.' } },
    })
    expect(JSON.stringify(record)).not.toContain(secret)
  })

  it('does not call a run without checks a pass', async () => {
    expect((await run([title('Gate notes')], simulated())).ending).toEqual({ status: 'nothing_checked' })
  })
})

describe('sessions', () => {
  const steps = [title('Gate notes'), save, reload]

  it('reports infrastructure problems as codes only', async () => {
    const fail = async () => { throw new Error('authorization: made-up-token') }
    const drivers = [
      { open: fail },
      driverWith(() => ({ perform: fail })),
      observing((seen) => ({ ...seen, headers: { authorization: 'made-up-token' } })),
      observing((seen) => ({ ...seen, writes: 1 })),
      driverWith(() => ({ identity: { revision: 'made-up-token' } })),
    ]
    const records = await Promise.all(drivers.map((driver) => run(steps, driver)))
    expect(records.map(({ ending }) => ending)).toEqual(
      ['open_failed', 'perform_failed', 'observe_failed', 'baseline_changed', 'identify_failed'].map((code) => ({ status: 'infrastructure_error', code })))
    expect(JSON.stringify(records)).not.toContain('made-up-token')
  })

  it('refuses another build or fixture before the first action', async () => {
    const wrongBuild = await run(steps, createSimulatedDriver([{ ...BUILDS.base, fingerprint: BUILDS.repaired.fingerprint }]))
    expect(wrongBuild).toMatchObject({ ending: { status: 'mismatch', fields: ['build'] }, actions: [] })
    const inner = simulated()
    const wrongFixture = await run(steps, { open: (request) => inner.open({ ...request, fixture: { ...request.fixture, name: 'another' } }) })
    expect(wrongFixture).toMatchObject({ ending: { status: 'mismatch', fields: ['fixture'] }, actions: [] })
  })

  it('refuses a context that another trial had', async () => {
    const { identity } = await run(steps, simulated())
    const report = await startTrials({ ...healthy, trials: healthy.trials.slice(0, 2) }, driverWith(() => ({ identity }))).done
    expect(report.trials.map(({ ending }) => ending)).toContainEqual({ status: 'infrastructure_error', code: 'context_reused' })
  })

  it('stops a replay at an action that is not offered', async () => {
    expect((await run([retry], simulated())).ending).toEqual({ status: 'blocked', step: 0 })
  })
})
