import { decideRelease } from '../../../domains/change-approval/index.ts'
import type { ApprovalSession, Evidence } from './contract.ts'

const openWith = (decide: typeof decideRelease) => (): ApprovalSession => ({ decide, close() {} })

/** The domain keeps nothing, so it is its own one implementation. */
export const implementations: Record<string, () => ApprovalSession> = { domain: openWith(decideRelease) }

/** Hides a fault from the real rule, as if the part that looks for it were gone. */
const blindTo = (hide: (evidence: Evidence) => Evidence) => openWith((...given) => {
  const { request, decision, current } = hide({ request: given[0], decision: given[1], current: given[2] })
  return decideRelease(request, decision, current)
})

/** Deliberately broken ones, each with the contract cases that must catch it. */
export const knownBad: Record<string, { open: () => ApprovalSession; caughtBy: string[] }> = {
  'bad-refuses-everything': {
    open: openWith(() => ({ release: false, reason: 'no-decision' })),
    caughtBy: ['a current approval releases the operation under the ID of its request'],
  },
  'bad-trusts-an-agent': {
    open: blindTo((all) => ({ ...all, decision: all.decision && { ...all.decision, actor: 'human' } })),
    caughtBy: ['refuses: not-human', 'refuses when no verified signature shows that a person decided'],
  },
  'bad-accepts-any-key': {
    open: blindTo((all) => ({ ...all, current: { ...all.current, authority: 'active' } })),
    caughtBy: ['refuses: signer-unregistered', 'refuses: authority-revoked', 'refuses: authority-unknown'],
  },
  'bad-ignores-the-verdict': {
    open: blindTo((all) => ({ ...all, decision: all.decision && { ...all.decision, verdict: 'approve-once' } })),
    caughtBy: ['refuses: rejected', 'refuses: changes-requested'],
  },
  'bad-keeps-a-stale-approval': {
    open: blindTo(({ request, decision, current }) => {
      const scope = current.scope ?? request.scope
      return { request: { ...request, scope }, decision: decision && { ...decision, scope }, current }
    }),
    caughtBy: ['refuses: head-changed', 'refuses: base-changed', 'refuses: wrong-target'],
  },
  'bad-waives-checks': {
    open: blindTo((all) => ({ ...all, current: { ...all.current, requiredChecks: { waived: 'passed' } } })),
    caughtBy: ['refuses: check-failed', 'refuses: check-pending', 'refuses when no check is listed as required'],
  },
  'bad-runs-twice': {
    open: blindTo((all) => (
      all.current.consumption === 'unknown' ? all : { ...all, current: { ...all.current, consumption: 'unused' } })),
    caughtBy: ['refuses: already-consumed', 'refuses: outcome-uncertain'],
  },
  'bad-guesses-the-state': {
    open: blindTo(({ request, decision, current }) => {
      const consumption = current.consumption === 'unknown' ? 'unused' : current.consumption
      return { request, decision, current: { ...current, consumption, scope: current.scope ?? request.scope } }
    }),
    caughtBy: ['refuses: state-unavailable', 'refuses when nobody could read whether it already ran'],
  },
}
