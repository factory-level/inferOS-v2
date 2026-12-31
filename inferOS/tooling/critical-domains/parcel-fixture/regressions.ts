import type { Step } from './steps.ts'

/** As `search` printed them. Do not write one by hand. */
export const regressions: { foundOn: string; seed: number; steps: Step[] }[] = [
  {
    foundOn: 'bad-skips-a-state',
    seed: 1,
    steps: [
      { operation: 'register', parcelId: 'prc_00000001', courierId: 'crr_00000001' },
      { operation: 'deliver', parcelId: 'prc_00000001', courierId: 'crr_00000001' },
      { operation: 'register', parcelId: 'prc_00000001', courierId: 'prc_00000001' },
    ],
  },
  {
    foundOn: 'bad-accepts-any-courier',
    seed: 1,
    steps: [
      { operation: 'register', parcelId: 'prc_zzzzzzzz', courierId: 'crr_00000001' },
      { operation: 'dispatch', parcelId: 'prc_zzzzzzzz', courierId: 'crr_00000001' },
      { operation: 'deliver', parcelId: 'prc_zzzzzzzz', courierId: 'crr_zzzzzzzz' },
      { operation: 'register', parcelId: 'prc_00000001', courierId: 'crr_00000001' },
    ],
  },
  {
    foundOn: 'bad-keeps-a-failed-write',
    seed: 1,
    steps: [{ operation: 'register', parcelId: 'prc_00000001', courierId: 'prc_00000001', mistake: 'parcel' }],
  },
]
