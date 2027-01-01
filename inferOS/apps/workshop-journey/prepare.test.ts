import { expect, it } from 'vitest'
import { newFixtureSpace, requireInstance } from './prepare.ts'
import { type Result, noticedDisconnectedSave } from './run.ts'

const instance = {
  runId: 'run1', worktreeId: 'trial1', owner: 'journey-demo', candidateCommit: 'a'.repeat(40),
  mode: 'built', url: 'http://localhost:8801', health: 'healthy', readyAt: '2026-12-31T21:00:00Z', clean: true, current: true,
} as const

it.each([
  { owner: 'developer' }, { clean: false }, { current: null }, { mode: 'hot' }, { health: 'starting' },
  { readyAt: null }, { url: 'http://example.com:8801' },
] as const)('rejects an unsuitable demo instance before creating a user %j', (change) => {
  expect(() => requireInstance({ ...instance, ...change }, 'journey-demo')).toThrow('clean, built Workshop')
})

it('creates a new account and addresses the provisional workspace with its short URL id', async () => {
  const calls: string[][] = []
  const passwords: string[] = []
  const demo = () => newFixtureSpace(requireInstance(instance, 'journey-demo'), ({ url, owner }, password) => {
    expect(url).toBe(instance.url)
    expect(owner).toMatch(/^demo[a-f0-9]{8}$/)
    passwords.push(password)
    return async (args) => {
      calls.push(args)
      return JSON.stringify({ id: 'a'.repeat(64), urlId: 'b'.repeat(22) })
    }
  })
  const { manifest } = await demo()
  expect(calls).toEqual([['create-account', manifest.owner], ['new-workspace', 'get-metadata']])
  expect(manifest.workspace).toBe('b'.repeat(22))
  expect(manifest).not.toHaveProperty('password')
  expect((await demo()).manifest.owner).not.toEqual(manifest.owner)
  expect(new Set(passwords).size).toBe(2)
})

it('stops on an account or workspace setup error and never copies the answer into the error', async () => {
  await expect(newFixtureSpace(instance, () => async () => '{"id":"private"}')).rejects.toThrow('new shape: workspace URL')
})

it('credits a disconnected button only when the intended step failed without changing either head', () => {
  const observation = { value: 'before', head: 'a'.repeat(40), revisions: 2 } as const
  const step = { journey: 'gadget', step: 'accept once', outcome: 'failed', elapsedMs: 20000 } as const
  const failure: Result = {
    status: 'failed', surface: 'workshop', attemptId: 'one', startedAt: instance.readyAt, finishedAt: instance.readyAt, build: 'claimed', instance: { ...instance, workspace: 'w'.repeat(22) },
    agent: 'none', elapsedMs: 25000, steps: [step], before: observation, after: observation, writes: 0,
    secondInstance: 'unchanged', blockedOrigins: [], artifacts: [],
  }
  expect(noticedDisconnectedSave(failure)).toBe(true)
  expect(noticedDisconnectedSave({ ...failure, steps: [{ ...step, step: 'open the Gadget' }] })).toBe(false)
  expect(noticedDisconnectedSave({ ...failure, writes: 1 })).toBe(false)
  expect(noticedDisconnectedSave({ ...failure, after: { ...observation, head: 'd'.repeat(40) } })).toBe(false)
  expect(noticedDisconnectedSave({ ...failure, secondInstance: 'changed' })).toBe(false)
  expect(noticedDisconnectedSave({ ...failure, blockedOrigins: ['elsewhere'] })).toBe(false)
})
