// The bounded approval model, and the real rule beside it. docs/approval-model.md says what this shows.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decideRelease, type Current, type Decision, type Release, type Scope } from '../../domains/change-approval/index.ts'
import { createMemoryDrafts } from '../drafts/memory.ts'
import { counterexamples } from './counterexamples.ts'
import { explore, hasCycle, replay } from './explore.ts'
import { CONDITIONS, mayRelease, OPERATION_FOR, type Condition, type Property, type Revision, type State } from './model.ts'

const SLOW = 120_000

const scopeOf = (revision: Revision, action = 'save-draft'): Scope => ({
  repository: 'synthetic/drafts', pullRequest: 17, action, baseBranch: 'main',
  base: 'base-1', head: `D-17@${revision}`, diffDigest: `content-${revision}`, policyDigest: 'policy-1',
})

/** Asks the real rule about the model's state, once for each decision that the caller could pass on. */
function askRule(state: State, revision: Revision, operation: string = OPERATION_FOR[revision]): Release[] {
  const signed = (about: Scope, change: Partial<Decision> = {}): Decision => ({
    verdict: 'approve-once', scope: about, signer: 'person', actor: 'human', decidedAt: '2026-12-31T21:00:00Z', reason: 'synthetic', ...change,
  })
  const decisions = [
    ...state.approved.map((approved) => signed(scopeOf(approved))),
    ...(state.stray === undefined ? [] : [
      state.stray.from === 'agent' ? signed(scopeOf(state.stray.revision), { actor: 'agent' }) : signed(scopeOf(state.stray.revision, 'publish')),
    ]),
  ]
  const status = state.operations[OPERATION_FOR[revision]]
  const current: Current = {
    scope: scopeOf(state.revision), authority: state.authority, requiredChecks: { tests: state.check },
    // As the caller reads a pull request that was closed: neither open nor merged.
    consumption: status === 'unused' && state.cancelled ? 'unknown' : status,
  }
  const request = { id: operation, scope: scopeOf(revision) }
  // A signed refusal of this scope outranks the rest.
  const passedOn = state.rejected.includes(revision) ? [signed(scopeOf(revision), { verdict: 'reject' })] : decisions
  return (passedOn.length === 0 ? [undefined] : passedOn).map((decision) => decideRelease(request, decision, current))
}

describe('the approval model', () => {
  it('keeps every promise in every state, and the real rule releases in exactly the same ones', () => {
    const disagreements: State[] = []
    const answered = { released: 0, refused: 0 }
    const asked = new Set<string>()
    const verdict = explore({
      onState(state) {
        const { workers: _workers, writes: _writes, crashes: _crashes, ...evidence } = state
        const key = JSON.stringify(evidence)
        if (asked.has(key)) return
        asked.add(key)
        for (const revision of [1, 2] as const) {
          const released = askRule(state, revision).some(({ release }) => release)
          answered[released ? 'released' : 'refused']++
          if (released !== mayRelease(state, { operation: OPERATION_FOR[revision], revision })) disagreements.push(state)
        }
      },
    })
    // TLC has to count the same states. Another number means that the two models differ.
    expect(verdict).toEqual({ verdict: 'holds', states: 467_176, steps: 1_835_604, depth: 26 })
    expect(disagreements).toEqual([])
    expect(answered.released).toBeGreaterThan(0)
    expect(answered.refused).toBeGreaterThan(0)
  }, SLOW)

  const BREAKS: Record<Condition, Property> = {
    'approved-content': 'only-a-fresh-approval', 'current-content': 'only-a-fresh-approval',
    action: 'only-a-fresh-approval', human: 'only-a-fresh-approval',
    'not-rejected': 'rejection-holds', authority: 'revocation-holds', checks: 'checks-block', 'not-cancelled': 'cancellation-holds',
    unused: 'one-write-per-operation', identity: 'changed-content-conflicts', recheck: 'rejection-holds',
    'claimant-gone': 'one-write-per-operation', 'replay-authority': 'replay-needs-authority',
  }

  it.each(CONDITIONS)('needs the condition %s', (without) => {
    expect(explore({ without })).toMatchObject({ verdict: 'broken', property: BREAKS[without] })
  }, SLOW)

  it('promises progress only if the person and the check answer', () => {
    expect(explore({ responses: false })).toMatchObject({ verdict: 'broken', property: 'progress' })
  }, SLOW)

  it('shows nothing when it stops early or a path can repeat', () => {
    expect(explore({ maxStates: 1000 })).toEqual({ verdict: 'incomplete', reason: 'stopped at 1000 states' })
    expect(hasCycle([[1], [2], []])).toBe(false)
    expect(hasCycle([[1], [2], [1]])).toBe(true)
  })

  it('has the same conditions in Approval.tla', () => {
    const module = readFileSync(new URL('Approval.tla', import.meta.url), 'utf8')
    const marked = [...module.matchAll(/\\\* @condition (\S+)$/gm)].map(([, name]) => name)
    expect([...new Set(marked)].toSorted()).toEqual([...CONDITIONS].toSorted())
  })
})

describe('the retained counterexamples', () => {
  it('replays the six transitions TLC found when authority was ignored at claim time', () => {
    const trace = [
      'worker 2 asks for op-42 with content 1', 'person approves content 1', 'check passes',
      'worker 2 is released', 'person is revoked', 'worker 2 claims op-42',
    ]
    const states = replay(trace, 'authority')
    expect(states.at(-1)).toMatchObject({ authority: 'revoked', operations: { 'op-42': 'claimed' } })
    const beforeClaim = states.at(-2)
    if (!beforeClaim) throw new Error('missing the recheck')
    expect(askRule(beforeClaim, 1)).toEqual([{ release: false, reason: 'authority-revoked' }])
    expect(() => replay(trace)).toThrow('not possible here: worker 2 claims op-42')
  })

  it.each(counterexamples)('is still the shortest one without $without', ({ without, breaks, trace }) => {
    expect(explore({ without })).toEqual({ verdict: 'broken', property: breaks, trace })
  })

  it.each(counterexamples)('is impossible in the design with $without', ({ trace }) => {
    expect(() => replay(trace)).toThrow('not possible here')
  })

  it('is stopped by the real rule after a revocation', () => {
    const state = stateBefore('authority', 'worker 1 is released')
    expect(askRule(state, 1)).toEqual([{ release: false, reason: 'authority-revoked' }])
  })

  it('gets past the real rule if its answer is not asked for again when claiming', () => {
    expect(askRule(stateBefore('recheck', 'worker 1 is released'), 1)).toEqual([{ release: true, operationId: 'op-42' }])
    expect(askRule(stateBefore('recheck', 'worker 1 claims op-42'), 1)).toEqual([{ release: false, reason: 'rejected' }])
  })

  function stateBefore(without: Condition, step: string): State {
    const trace = counterexamples.find((example) => example.without === without)?.trace ?? []
    const state = replay(trace, without)[trace.indexOf(step)]
    if (state === undefined) throw new Error(`no step: ${step}`)
    return state
  }
})

it('leaves it to the caller that an operation ID belongs to its content', () => {
  const trace = [
    'draft changes', 'person approves content 2', 'check passes',
    ...[['worker 1', 'op-42'], ['worker 2', 'op-43']].flatMap(([worker, operation]) => [
      `${worker} asks for ${operation} with content 2`, `${worker} is released`, `${worker} claims ${operation}`,
      `${worker} writes content 2`, `${worker} records the end`,
    ]),
  ]
  const states = replay(trace, 'identity')
  // One decision, two writes. The rule would release both, because it does not compare the ID.
  expect(states.at(-1)?.writes).toEqual([{ operation: 'op-42', revision: 2 }, { operation: 'op-43', revision: 2 }])
  const ready = states[3]
  if (ready === undefined) throw new Error('the trace is too short')
  expect(askRule(ready, 2, 'op-42')).toEqual([{ release: true, operationId: 'op-42' }])
  expect(askRule(ready, 2, 'op-43')).toEqual([{ release: true, operationId: 'op-43' }])
})

it('agrees with how drafts save D-17 under op-42', async () => {
  let authority: State['authority'] = 'active'
  const drafts = createMemoryDrafts({ maySave: () => authority === 'active' })
  const save = (body: string) => drafts.saveDraft({ draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Synthetic', body })

  // Two callers at once, and one write.
  expect(await Promise.all([save('content-1'), save('content-1')])).toEqual([{ ok: true, revision: 1 }, { ok: true, revision: 1 }])
  expect(await save('content-2')).toEqual({ ok: false, error: { code: 'operation_conflict' } })
  authority = 'revoked'
  expect(await save('content-1')).toEqual({ ok: false, error: { code: 'denied' } })
  expect(await drafts.loadDraft('D-17')).toMatchObject({ revision: 1, body: 'content-1' })
})
