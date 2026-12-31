/**
 * Random use of a parcels implementation, checked after every step against what must be stored. That is
 * worked out a second way: from how many hand-overs a parcel has had. Imports only types from the real code.
 */
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import type { ParcelResult, Parcels } from '../../../domains/parcel-fixture/index.ts'
import { findCounterexample } from '../../test-the-tests/search.ts'
import type { ParcelSession, StorageMistake } from './contract.ts'

export interface Step {
  operation: 'register' | 'dispatch' | 'deliver'
  parcelId: string
  courierId: string
  /** What storage does wrong during this step. */
  mistake?: StorageMistake | undefined
}

const OPERATIONS = ['register', 'dispatch', 'deliver'] as const
const STATUSES = ['registered', 'dispatched', 'delivered'] as const
const PARCELS = ['prc_00000001', 'prc_zzzzzzzz']
const COURIERS = ['crr_00000001', 'crr_zzzzzzzz']
const NOT_IDS = [
  '', 'prc_0000001', 'prc_000000011', 'xprc_00000001', 'prc_0000000A',
  'crr_0000001', 'crr_000000011', 'xcrr_00000001', 'crr_0000000A',
]

const idFrom = (valid: string[], otherKind: string[]) => fc.oneof(
  { weight: 9, arbitrary: fc.constantFrom(...valid) },
  { weight: 1, arbitrary: fc.constantFrom(...otherKind, ...NOT_IDS) },
)

const step: fc.Arbitrary<Step> = fc.record({
  operation: fc.constantFrom(...OPERATIONS),
  parcelId: idFrom(PARCELS, COURIERS),
  courierId: idFrom(COURIERS, PARCELS),
  mistake: fc.option(fc.constantFrom('drop' as const, 'status' as const, 'courier' as const, 'parcel' as const), { nil: undefined, freq: 3 }),
}, { noNullPrototype: true })

/** Whatever is asked of it, and in any order, an implementation does what the count says. */
export const matchesCount = (open: () => ParcelSession) =>
  fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12, size: 'max' }), (steps) => runSteps(open, steps))

export const search = (open: () => ParcelSession, seed?: number) => findCounterexample(matchesCount(open), seed)

/** Throws if a fresh session differs from the count at any step. */
export async function runSteps(open: () => ParcelSession, steps: readonly Step[]): Promise<void> {
  const session = open()
  // The couriers of each parcel, one for every status it has had. It has none while registered.
  const history = new Map<string, string[]>()
  try {
    for (const each of steps) await compare(session, history, each)
  } finally {
    session.close()
  }
}

async function compare(
  { parcels, misbehave, snapshot }: ParcelSession, history: Map<string, string[]>, each: Step,
): Promise<void> {
  const { operation, parcelId, courierId, mistake } = each
  misbehave(mistake)
  const answer = await send(parcels, each).catch((error: unknown) => (error instanceof Error ? error.message : 'threw'))

  const fields = [
    ...(PARCELS.includes(parcelId) ? [] : ['parcelId']),
    ...(operation === 'register' || COURIERS.includes(courierId) ? [] : ['courierId']),
  ]
  const past = history.get(parcelId) ?? []
  const position = OPERATIONS.indexOf(operation)
  const to = STATUSES[position]
  if (fields.length > 0) {
    assert.deepEqual(answer, { ok: false, error: { code: 'invalid_payload', fields } })
  } else if (position !== past.length) {
    const from = STATUSES[past.length - 1] ?? 'unregistered'
    assert.deepEqual(answer, { ok: false, error: { code: 'invalid_transition', from, to } })
  } else if (operation === 'deliver' && past[1] !== courierId) {
    assert.deepEqual(answer, { ok: false, error: { code: 'wrong_courier' } })
  } else if (mistake !== undefined) {
    assert.equal(answer, `postcondition: the store did not keep the parcel as ${to}`)
  } else {
    history.set(parcelId, [...past, courierId])
    assert.deepEqual(answer, { ok: true, parcel: stored(parcelId, [...past, courierId]) })
  }
  assert.deepEqual(snapshot(), [...history].map(([id, couriers]) => stored(id, couriers)))
}

const send = (parcels: Parcels, { operation, parcelId, courierId }: Step): Promise<ParcelResult> =>
  operation === 'register' ? parcels.register({ parcelId }) : parcels[operation]({ parcelId, courierId })

const stored = (parcelId: string, couriers: string[]) => ({
  status: STATUSES[couriers.length - 1], parcelId, ...(couriers.length > 1 && { courierId: couriers.at(-1) }),
})
