// Each rule has its example in the contract: tooling/critical-domains/change-approval/. These tests cover
// what that cannot: any value a scope can hold, and callers that race for one approval.
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decideRelease, type CheckStatus, type Current, type Decision, type Refusal, type Scope } from './index.ts'

const DECIDED: Omit<Decision, 'scope'> = {
  verdict: 'approve-once', signer: 'maintainer', actor: 'human', decidedAt: '2026-12-31T21:00:00Z', reason: 'It was read.',
}
const READY: Omit<Current, 'scope'> = { authority: 'active', requiredChecks: { tests: 'passed' }, consumption: 'unused' }

const text = fc.string({ minLength: 1 }).filter((value) => value.trim() !== '')
const scopes: fc.Arbitrary<Scope> = fc.record({
  repository: text, pullRequest: fc.nat(), action: text, baseBranch: text,
  base: text, head: text, diffDigest: text, policyDigest: text,
})

describe('any scope', () => {
  it('is released when all three agree and every check passed, whatever they are called', () => {
    const names = fc.uniqueArray(text.filter((name) => name !== '__proto__'), { minLength: 1, maxLength: 5 })
    fc.assert(fc.property(scopes, names, (scope, checks) => {
      const requiredChecks = Object.fromEntries(checks.map((name): [string, CheckStatus] => [name, 'passed']))
      expect(decideRelease(
        { id: 'request-1', scope }, { ...DECIDED, scope: { ...scope } }, { ...READY, scope: { ...scope }, requiredChecks },
      )).toEqual({ release: true, operationId: 'request-1' })
    }))
  })

  /** What each part is called when it no longer matches. A new part fails to compile here. */
  const NAMES: Record<keyof Scope, Refusal> = {
    repository: 'wrong-target', pullRequest: 'wrong-target', baseBranch: 'wrong-target', action: 'wrong-action',
    base: 'base-changed', head: 'head-changed', diffDigest: 'diff-changed', policyDigest: 'policy-changed',
  }

  it.each(Object.entries(NAMES))('is refused with any other %s, wherever it differs', (part, reason) => {
    const valueIn = (scope: Scope) => new Map<string, string | number>(Object.entries(scope)).get(part)
    fc.assert(fc.property(scopes, scopes, fc.constantFrom('request', 'decision', 'current'), (scope, other, where) => {
      fc.pre(valueIn(scope) !== valueIn(other))
      const at = (place: string): Scope => (place === where ? { ...scope, [part]: valueIn(other) } : scope)
      expect(decideRelease(
        { id: 'request-1', scope: at('request') }, { ...DECIDED, scope: at('decision') }, { ...READY, scope: at('current') },
      )).toEqual({ release: false, reason })
    }))
  })
})

describe('running an approved operation once', () => {
  const scope: Scope = {
    repository: 'owner/repo', pullRequest: 7, action: 'merge', baseBranch: 'main',
    base: 'base-1', head: 'head-1', diffDigest: 'diff-1', policyDigest: 'policy-1',
  }
  const ask = (consumption: Current['consumption']) =>
    decideRelease({ id: 'request-1', scope }, { ...DECIDED, scope }, { ...READY, scope, consumption })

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
          const answer = ask(claims.read('request-1'))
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
      if (started === 1) expect(ask(claims.read('request-1')).release).toBe(false)
    }))
  })
})
