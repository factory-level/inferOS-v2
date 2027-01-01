/** The shortest way to break the design without one of its conditions, as `explore` printed it. */
import type { Condition, Property } from './model.ts'

export const counterexamples: readonly { without: Condition; breaks: Property; trace: readonly string[] }[] = [
  {
    without: 'authority',
    breaks: 'revocation-holds',
    trace: [
      'person approves content 1', 'person is revoked', 'check passes', 'worker 1 asks for op-42 with content 1',
      'worker 1 is released', 'worker 1 claims op-42',
    ],
  },
  {
    // The rule answers correctly here. Its answer is out of date when it is used.
    without: 'recheck',
    breaks: 'rejection-holds',
    trace: [
      'person approves content 1', 'check passes', 'worker 1 asks for op-42 with content 1', 'worker 1 is released',
      'person rejects content 1', 'worker 1 claims op-42',
    ],
  },
]
