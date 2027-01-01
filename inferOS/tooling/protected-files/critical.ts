// Runs from a bare checkout in CI, so nothing here may import an npm package.

/** Code whose effect needs a person's review, although an agent may edit it. */
export interface CriticalEntryPoint {
  effect: string
  /** Who or what a wrong change reaches. */
  affects: string
  /** What reverting the code does not undo. */
  rollback: string
  /** Same patterns as in protected.ts. */
  paths: readonly string[]
}

/**
 * Register an entry point here when a domain adds one. Only the path is compared, so a critical effect
 * in a file that is not listed goes unnoticed.
 */
export const CRITICAL: readonly CriticalEntryPoint[] = [
  {
    effect: 'cross-user-access',
    affects: 'people whose data another user could then read or change',
    rollback: 'Reverting stops new access. It cannot take back what was already seen.',
    paths: [
      'inferOS/**/access.*', 'inferOS/**/grants.*',
      'packages/workshop-backend/src/admin-access.ts', 'packages/workshop-backend/src/admin-grants.ts',
      'packages/workshop-backend/src/sharing.ts', 'packages/workshop-backend/src/share-preflight.ts',
    ],
  },
  {
    effect: 'authentication',
    affects: 'every account that signs in or connects a service',
    rollback: 'Reverting does not end sessions or withdraw credentials issued meanwhile.',
    paths: [
      'packages/workshop-backend/src/access.ts', 'packages/workshop-backend/src/auth/**',
      'packages/workshop-backend/src/connect-handoff.ts',
    ],
  },
  {
    effect: 'gatekeeper-grant',
    affects: 'connected accounts, and whoever receives what is written to them',
    rollback: 'Reverting does not undo messages, bookings or other writes to outside services.',
    paths: ['packages/gatekeeper-*/src/**', 'inferOS/**/*gatekeeper*/**'],
  },
  {
    effect: 'location-privacy',
    affects: 'people whose places and visits are stored',
    rollback: 'Reverting does not retract locations already shared, logged or kept.',
    paths: ['inferOS/**/*location*', 'inferOS/**/*location*/**', 'inferOS/**/places/**'],
  },
  {
    effect: 'stored-data',
    affects: 'records already stored',
    rollback: 'Reverting does not bring back lost or merged records. That needs a tested restore.',
    paths: ['inferOS/**/migrations/**', 'packages/workshop-backend/src/storage-schema/**'],
  },
]
