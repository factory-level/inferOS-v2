import type { Step } from './steps.ts'

/** As `search` printed them. Do not write one by hand. */
export const regressions: { foundOn: string; seed: number; steps: Step[] }[] = [
  {
    foundOn: 'bad-trusts-an-agent',
    seed: 1,
    steps: [
      {
        state: 'read', consumption: 'claimed', decided: 'yes', authority: 'active', actor: 'agent',
        signer: 'named', verdict: 'approve-once', checks: ['passed'],
      },
    ],
  },
  {
    foundOn: 'bad-keeps-a-stale-approval',
    seed: 1,
    steps: [
      {
        state: 'read', consumption: 'unused', decided: 'yes', authority: 'active', actor: 'human',
        signer: 'named', verdict: 'approve-once', checks: ['passed'], differs: { part: 'action', where: 'request' },
      },
    ],
  },
  {
    foundOn: 'bad-waives-checks',
    seed: 1,
    steps: [
      {
        state: 'read', consumption: 'unused', decided: 'yes', authority: 'active', actor: 'human',
        signer: 'named', verdict: 'approve-once', checks: [],
      },
      {
        state: 'read', consumption: 'unused', decided: 'yes', authority: 'active', actor: 'human',
        signer: 'named', verdict: 'approve-once', checks: ['passed'],
      },
    ],
  },
  {
    foundOn: 'bad-runs-twice',
    seed: 1,
    steps: [
      {
        state: 'read', consumption: 'claimed', decided: 'yes', authority: 'active', actor: 'human',
        signer: 'named', verdict: 'approve-once', checks: ['passed'],
      },
      {
        state: 'read', consumption: 'claimed', decided: 'yes', authority: 'active', actor: 'agent',
        signer: 'named', verdict: 'approve-once', checks: ['passed'],
      },
    ],
  },
  {
    foundOn: 'bad-guesses-the-state',
    seed: 1,
    steps: [
      {
        state: 'read', consumption: 'unknown', decided: 'yes', authority: 'active', actor: 'human',
        signer: 'named', verdict: 'approve-once', checks: ['passed'],
      },
      {
        state: 'read', consumption: 'unused', decided: 'yes', authority: 'active', actor: 'human',
        signer: 'named', verdict: 'approve-once', checks: ['passed'],
      },
    ],
  },
]
