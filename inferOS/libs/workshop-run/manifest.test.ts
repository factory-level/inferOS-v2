import { describe, expect, it } from 'vitest'
import { syntheticManifest } from './fixtures.ts'
import { nextAttempt, parseManifest } from './manifest.ts'

const problemsOf = (value: unknown): readonly string[] => {
  const parsed = parseManifest(value)
  return parsed.ok ? [] : parsed.problems
}

describe('a run manifest', () => {
  it('survives being written to a file and read again', () => {
    const manifest = syntheticManifest()
    expect(parseManifest(JSON.parse(JSON.stringify(manifest)))).toEqual({ ok: true, manifest })
  })

  it('keeps developer state outside everything an attempt may delete', () => {
    const { paths, artifacts } = syntheticManifest()
    expect(paths).toEqual({
      durable: 'worktrees/demo-a/state',
      attempt: 'runs/run-demo01/attempt-1/state',
      evidence: 'runs/run-demo01/attempt-1/evidence',
    })
    expect(artifacts[0]).toEqual({ kind: 'browser-check', path: 'runs/run-demo01/attempt-1/evidence/browser-check.json' })
  })

  it.each([
    ['worktreeId', '../main'], ['baseCommit', 'main'], ['candidateCommit', 'B'.repeat(40)], ['buildFingerprint', '1'.repeat(64)],
    ['runId', 'run-1'], ['attemptId', 'attempt-0'], ['owner', 'person@example.test'], ['workspace', 'My workspace'],
    ['sessionRef', 'sk-ant-synthetic'], ['mode', 'real'], ['schema', 'workshop-run/v2'],
    ['ports', { workshop: 8790, bridge: 8790 }], ['ports', { workshop: 80, bridge: 8791 }], ['ports', null],
    ['limits', { attempts: 0, activeMs: 1, tokens: null, costUsd: null }],
    ['limits', { attempts: 1, activeMs: Number.POSITIVE_INFINITY, tokens: null, costUsd: null }],
    ['limits', { attempts: 1, activeMs: 1, tokens: null }],
    ['artifacts', []], ['artifacts', 'server.log'],
  ])('refuses a bad %s: %j', (field, value) => {
    const problems = problemsOf({ ...syntheticManifest(), [field]: value })
    expect(problems.some((problem) => problem.startsWith(field))).toBe(true)
  })

  it.each(['/srv/state', 'worktrees/demo-a/../demo-b/state', 'worktrees/demo-a/state'])(
    'refuses %s as an attempt path', (attempt) => {
      const manifest = syntheticManifest()
      expect(problemsOf({ ...manifest, paths: { ...manifest.paths, attempt } })).toEqual([
        'paths.attempt: must be runs/run-demo01/attempt-1/state',
      ])
    })

  it.each([
    'runs/run-demo02/attempt-1/evidence/log', 'runs/run-demo01/attempt-1/evidence/../state', 'runs/run-demo01/attempt-1/evidence/.hidden',
  ])('refuses an artifact at %s', (path) => {
    expect(problemsOf({ ...syntheticManifest(), artifacts: [{ kind: 'server-log', path }] })).toHaveLength(1)
  })

  it('refuses two artifacts of one kind or at one path', () => {
    const [first] = syntheticManifest().artifacts
    expect(problemsOf({ ...syntheticManifest(), artifacts: [first, first] })).toEqual([
      'artifacts: each kind must appear once', 'artifacts: each path must appear once',
    ])
  })

  it('refuses credentials, conversations and settings without repeating their values', () => {
    for (const field of ['apiKey', 'conversation', 'clientConfig']) {
      expect(problemsOf({ ...syntheticManifest(), [field]: 'synthetic-secret' })).toEqual([`${field}: unknown field`])
    }
    const nested = { ...syntheticManifest(), ports: { workshop: 8790, bridge: 8791, token: 'synthetic-secret' } }
    expect(problemsOf(nested)).toEqual(['ports.token: unknown field'])
    expect(problemsOf({ ...syntheticManifest(), owner: 'synthetic secret' }).join()).not.toContain('synthetic secret')
  })

  it('names every missing field', () => {
    expect(problemsOf({}).length).toBeGreaterThanOrEqual(14)
    expect(problemsOf(null)).toEqual(['manifest: must be an object'])
  })

  it('cannot be built from bad input', () => {
    expect(() => syntheticManifest({ runId: 'nope' })).toThrow('runId')
  })

  it('moves everything disposable to the next attempt and forgets the session', () => {
    const before = { ...syntheticManifest(), sessionRef: 'session-synthetic1' }
    const after = nextAttempt(before)
    expect(after).toMatchObject({ runId: before.runId, attemptId: 'attempt-2', sessionRef: null })
    expect(after.paths.durable).toBe(before.paths.durable)
    expect(after.paths.attempt).toBe('runs/run-demo01/attempt-2/state')
    expect(after.artifacts[1]?.path).toBe('runs/run-demo01/attempt-2/evidence/server.log')
    expect(parseManifest(after).ok).toBe(true)
  })
})
