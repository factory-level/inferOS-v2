import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  decideRelease,
  type CheckStatus, type Current, type Decision, type Refusal, type Release, type Request, type Scope,
} from './index.ts'

type Case = { request: Request; decision: Decision | undefined; current: Current }

const scope: Scope = {
  repository: 'owner/repo', pullRequest: 7, action: 'merge', baseBranch: 'main',
  base: 'base-1', head: 'head-1', diffDigest: 'diff-1', policyDigest: 'policy-1',
}
const request: Request = { id: 'request-1', scope }
const decision: Decision = {
  verdict: 'approve-once', scope, signer: 'maintainer', actor: 'human',
  decidedAt: '2026-12-31T21:00:00Z', reason: 'The second user is still refused.',
}
const current: Current = {
  scope, authority: 'active', requiredChecks: { lint: 'passed', tests: 'passed' }, consumption: 'unused',
}
const valid: Case = { request, decision, current }

const decided = (change: Partial<Decision>): Case => ({ ...valid, decision: { ...decision, ...change } })
const now = (change: Partial<Current>): Case => ({ ...valid, current: { ...current, ...change } })
const moved = (change: Partial<Scope>): Case => now({ scope: { ...scope, ...change } })
const checks = (tests: CheckStatus): Case => now({ requiredChecks: { lint: 'passed', tests } })

const run = (one: Case, decide = decideRelease): Release => decide(one.request, one.decision, one.current)
const refused = (reason: Refusal): Release => ({ release: false, reason })

/** One example for each refusal, wrong in that one way. `blind` hides that fault, as if its rule were gone. */
const REFUSALS: Record<Refusal, { example: Case; blind: (one: Case) => Case }> = {
  'state-unavailable': { example: now({ scope: undefined }), blind: withCurrent(() => ({ scope })) },
  'no-decision': { example: { ...valid, decision: undefined }, blind: (one) => ({ ...one, decision: one.decision ?? decision }) },
  'not-human': { example: decided({ actor: 'agent' }), blind: withDecision(() => ({ actor: 'human' })) },
  'signer-unregistered': { example: now({ authority: 'unregistered' }), blind: withCurrent(() => ({ authority: 'active' })) },
  'authority-revoked': { example: now({ authority: 'revoked' }), blind: withCurrent(() => ({ authority: 'active' })) },
  'authority-unknown': { example: now({ authority: 'unknown' }), blind: withCurrent(() => ({ authority: 'active' })) },
  rejected: { example: decided({ verdict: 'reject' }), blind: withDecision(() => ({ verdict: 'approve-once' })) },
  'changes-requested': { example: decided({ verdict: 'request-changes' }), blind: withDecision(() => ({ verdict: 'approve-once' })) },
  'wrong-action': { example: moved({ action: 'deploy' }), blind: withoutScopePart('action') },
  'wrong-target': { example: moved({ pullRequest: 8 }), blind: withoutScopePart('pullRequest') },
  'head-changed': { example: moved({ head: 'head-2' }), blind: withoutScopePart('head') },
  'base-changed': { example: moved({ base: 'base-2' }), blind: withoutScopePart('base') },
  'diff-changed': { example: moved({ diffDigest: 'diff-2' }), blind: withoutScopePart('diffDigest') },
  'policy-changed': { example: moved({ policyDigest: 'policy-2' }), blind: withoutScopePart('policyDigest') },
  'check-failed': { example: checks('failed'), blind: withCurrent(() => ({ requiredChecks: { lint: 'passed' } })) },
  'check-pending': { example: checks('pending'), blind: withCurrent(() => ({ requiredChecks: { lint: 'passed' } })) },
  'check-missing': { example: checks('missing'), blind: withCurrent(() => ({ requiredChecks: { lint: 'passed' } })) },
  'already-consumed': { example: now({ consumption: 'completed' }), blind: withCurrent(() => ({ consumption: 'unused' })) },
  'outcome-uncertain': { example: now({ consumption: 'claimed' }), blind: withCurrent(() => ({ consumption: 'unused' })) },
}

function withCurrent(change: () => Partial<Current>) {
  return (one: Case): Case => ({ ...one, current: { ...one.current, ...change() } })
}

function withDecision(change: () => Partial<Decision>) {
  return (one: Case): Case => ({ ...one, decision: one.decision && { ...one.decision, ...change() } })
}

function withoutScopePart(part: keyof Scope) {
  return (one: Case): Case => ({
    ...one,
    current: { ...one.current, scope: one.current.scope && { ...one.current.scope, [part]: scope[part] } },
  })
}

/** What each part of the scope is called when it no longer matches. A new part fails to compile here. */
const SCOPE_REFUSALS: Record<keyof Scope, Refusal> = {
  repository: 'wrong-target', pullRequest: 'wrong-target', baseBranch: 'wrong-target', action: 'wrong-action',
  base: 'base-changed', head: 'head-changed', diffDigest: 'diff-changed', policyDigest: 'policy-changed',
}

describe('decideRelease', () => {
  it('releases a current human approval under the request\'s own ID', () => {
    expect(run(valid)).toEqual({ release: true, operationId: 'request-1' })
  })

  it.each(Object.entries(REFUSALS))('refuses: %s', (reason, { example }) => {
    expect(run(example)).toEqual({ release: false, reason })
  })

  it.each(Object.entries(REFUSALS))('needs the rule: %s', (_, { example, blind }) => {
    const weakened: typeof decideRelease = (...given) => {
      const seen = blind({ request: given[0], decision: given[1], current: given[2] })
      return decideRelease(seen.request, seen.decision, seen.current)
    }
    expect(run(example, weakened).release).toBe(true)
    // The weakened copy still refuses every other fault, so only that one rule is gone.
    expect(run(decided({ actor: 'unknown', verdict: 'reject' }), weakened).release).toBe(false)
  })

  it.each([
    ['nobody could read whether it already ran', now({ consumption: 'unknown' }), 'state-unavailable'],
    ['no check is listed as required', now({ requiredChecks: {} }), 'check-missing'],
    ['no verified signature shows that a person decided', decided({ actor: 'unknown' }), 'not-human'],
    ['the signer has no name', decided({ signer: ' ' }), 'not-human'],
    ['the request has no ID', { ...valid, request: { ...request, id: '' } }, 'state-unavailable'],
    ['the decision has no reason', decided({ reason: ' ' }), 'no-decision'],
    ['the decision has no time', decided({ decidedAt: '' }), 'no-decision'],
  ] satisfies [string, Case, Refusal][])('refuses when %s', (_, one, reason) => {
    expect(run(one)).toEqual(refused(reason))
  })

  it('does not take three blank digests for a match', () => {
    const blank = { ...scope, diffDigest: '' }
    expect(run({
      request: { ...request, scope: blank }, decision: { ...decision, scope: blank }, current: { ...current, scope: blank },
    })).toEqual(refused('state-unavailable'))
  })

  it.each([
    ['an unreadable state hides a rejection', { ...decided({ verdict: 'reject' }), current: { ...current, scope: undefined } }, 'state-unavailable'],
    ['a failed check outranks a pending and a missing one', now({ requiredChecks: { a: 'missing', b: 'pending', c: 'failed' } }), 'check-failed'],
    ['an unregistered key outranks what it claims', { ...now({ authority: 'unregistered' }), decision: { ...decision, actor: 'unknown', verdict: 'reject' } }, 'signer-unregistered'],
    ['a rejection outranks a new head', { ...moved({ head: 'head-2' }), decision: { ...decision, verdict: 'reject' } }, 'rejected'],
  ] satisfies [string, Case, Refusal][])('names one reason: %s', (_, one, reason) => {
    expect(run(one)).toEqual(refused(reason))
  })

  it('releases again only after a new review of the new head', () => {
    const newScope = { ...scope, head: 'head-2', diffDigest: 'diff-2' }
    const pushed = moved(newScope)
    expect(run(pushed)).toEqual(refused('head-changed'))
    const asked = { ...pushed, request: { ...request, id: 'request-2', scope: newScope } }
    expect(run(asked)).toEqual(refused('head-changed'))
    expect(run({ ...asked, decision: { ...decision, scope: newScope } })).toEqual({ release: true, operationId: 'request-2' })
  })
})

describe('decideRelease on generated input', () => {
  const text = fc.string({ minLength: 1 }).filter((value) => value.trim() !== '')
  const scopes: fc.Arbitrary<Scope> = fc.record({
    repository: text, pullRequest: fc.nat(), action: text, baseBranch: text,
    base: text, head: text, diffDigest: text, policyDigest: text,
  })
  const checkNames = fc.uniqueArray(text.filter((name) => name !== '__proto__'), { minLength: 1, maxLength: 5 })

  it('releases any scope on which all three agree', () => {
    fc.assert(fc.property(scopes, checkNames, (any, names) => {
      const requiredChecks = Object.fromEntries(names.map((name): [string, CheckStatus] => [name, 'passed']))
      expect(run({
        request: { ...request, scope: any }, decision: { ...decision, scope: { ...any } },
        current: { ...current, scope: { ...any }, requiredChecks },
      }).release).toBe(true)
    }))
  })

  it.each(Object.entries(SCOPE_REFUSALS))('refuses any other %s, wherever it differs', (part, reason) => {
    fc.assert(fc.property(scopes, scopes, fc.constantFrom('request', 'decision', 'current'), (any, other, where) => {
      const values = new Map<string, string | number>(Object.entries(other))
      fc.pre(values.get(part) !== new Map<string, string | number>(Object.entries(any)).get(part))
      const different = { ...any, [part]: values.get(part) }
      const at = (place: string): Scope => (place === where ? different : any)
      expect(run({
        request: { ...request, scope: at('request') }, decision: { ...decision, scope: at('decision') },
        current: { ...current, scope: at('current') },
      })).toEqual({ release: false, reason })
    }))
  })

  it('never releases unless every condition holds', () => {
    const near = fc.record({
      scope: fc.constantFrom(scope, scope, scope, { ...scope, head: 'head-2' }, undefined),
      authority: fc.constantFrom<Current['authority'][]>('active', 'active', 'revoked', 'unregistered', 'unknown'),
      consumption: fc.constantFrom<Current['consumption'][]>('unused', 'unused', 'claimed', 'completed', 'unknown'),
      tests: fc.constantFrom<CheckStatus[]>('passed', 'passed', 'failed', 'pending', 'missing'),
      verdict: fc.constantFrom<Decision['verdict'][]>('approve-once', 'approve-once', 'request-changes', 'reject'),
      actor: fc.constantFrom<Decision['actor'][]>('human', 'human', 'agent', 'unknown'),
      signer: fc.constantFrom('maintainer', ''),
    })
    fc.assert(fc.property(near, ({ tests, verdict, actor, signer, ...state }) => {
      const { release } = run({
        request, decision: { ...decision, verdict, actor, signer },
        current: { ...state, requiredChecks: { lint: 'passed', tests } },
      })
      expect(release).toBe(
        state.scope === scope && state.authority === 'active' && state.consumption === 'unused'
        && tests === 'passed' && verdict === 'approve-once' && actor === 'human' && signer === 'maintainer',
      )
    }), { numRuns: 2_000 })
  })
})

describe('running an approved operation once', () => {
  /** What the caller has to provide: a claim that only the first one gets. */
  function createClaims() {
    const states = new Map<string, Current['consumption']>()
    return {
      read: (id: string) => states.get(id) ?? 'unused',
      claim: (id: string) => !states.has(id) && states.set(id, 'claimed').size > 0,
      complete: (id: string) => states.set(id, 'completed'),
    }
  }

  it('gives racing callers one operation ID, so that a single claim decides', () => {
    // Two callers, each reading, claiming and completing in order, in every way those steps can mix.
    fc.assert(fc.property(fc.array(fc.nat({ max: 1 }), { minLength: 6, maxLength: 24 }), fc.boolean(), (turns, crash) => {
      const claims = createClaims()
      const callers = [{ step: 0, operation: '' }, { step: 0, operation: '' }]
      let started = 0
      for (const turn of turns) {
        const caller = callers[turn]
        if (caller === undefined) continue
        if (caller.step === 0) {
          const answer = run(now({ consumption: claims.read(request.id) }))
          if (answer.release) Object.assign(caller, { step: 1, operation: answer.operationId })
        } else if (caller.step === 1) {
          const won = claims.claim(caller.operation)
          if (won) started++
          caller.step = won ? 2 : 0
        } else {
          if (!crash) claims.complete(caller.operation)
          caller.step = 0
        }
      }
      expect(started).toBeLessThanOrEqual(1)
      if (started === 1) expect(run(now({ consumption: claims.read(request.id) })).release).toBe(false)
    }))
  })
})
