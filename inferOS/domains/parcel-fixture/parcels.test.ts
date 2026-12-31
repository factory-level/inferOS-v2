// Ordinary unit tests. They do not replace the protected contract and acceptance suites, which a
// person approves. See docs/critical-domains.md.
import { describe, expect, it } from 'vitest'
import { createParcels, type Parcel, type ParcelStore } from './adapter.ts'

const PARCEL = 'prc_00000001'
const COURIER = 'crr_00000001'
const OTHER_COURIER = 'crr_00000002'

/** Keeps no transactions, only every write in order, so a refusal can be seen to come first. */
function recordingStore() {
  const written: Parcel[] = []
  const store: ParcelStore = {
    transact: (work) => work({
      findParcel: (parcelId) => written.findLast((parcel) => parcel.parcelId === parcelId),
      putParcel: (parcel) => void written.push(parcel),
    }),
  }
  return { parcels: createParcels(store), written }
}

type Parcels = ReturnType<typeof createParcels>
type Operation = 'register' | 'dispatch' | 'deliver'

const send = (parcels: Parcels, operation: Operation) => operation === 'register'
  ? parcels.register({ parcelId: PARCEL })
  : parcels[operation]({ parcelId: PARCEL, courierId: COURIER })

it('moves a parcel from registered to dispatched to delivered', async () => {
  const { parcels, written } = recordingStore()
  const registered = { status: 'registered', parcelId: PARCEL }
  const dispatched = { status: 'dispatched', parcelId: PARCEL, courierId: COURIER }
  const delivered = { status: 'delivered', parcelId: PARCEL, courierId: COURIER }

  expect(await send(parcels, 'register')).toEqual({ ok: true, parcel: registered })
  expect(await send(parcels, 'dispatch')).toEqual({ ok: true, parcel: dispatched })
  expect(await send(parcels, 'deliver')).toEqual({ ok: true, parcel: delivered })
  expect(written).toEqual([registered, dispatched, delivered])
})

describe('a transition that is not allowed is refused before any write', () => {
  it.each<[from: string, before: Operation[], operation: Operation, to: string]>([
    ['unregistered', [], 'dispatch', 'dispatched'],
    ['unregistered', [], 'deliver', 'delivered'],
    ['registered', ['register'], 'register', 'registered'],
    ['registered', ['register'], 'deliver', 'delivered'],
    ['dispatched', ['register', 'dispatch'], 'register', 'registered'],
    ['dispatched', ['register', 'dispatch'], 'dispatch', 'dispatched'],
    ['delivered', ['register', 'dispatch', 'deliver'], 'register', 'registered'],
    ['delivered', ['register', 'dispatch', 'deliver'], 'dispatch', 'dispatched'],
    ['delivered', ['register', 'dispatch', 'deliver'], 'deliver', 'delivered'],
  ])('from %s, after %j: %s', async (from, before, operation, to) => {
    const { parcels, written } = recordingStore()
    for (const earlier of before) await send(parcels, earlier)
    expect(await send(parcels, operation)).toEqual({ ok: false, error: { code: 'invalid_transition', from, to } })
    expect(written).toHaveLength(before.length)
  })
})

describe('an ID that does not belong is refused before any write', () => {
  it('refuses a delivery by a courier who does not hold the parcel', async () => {
    const { parcels, written } = recordingStore()
    await send(parcels, 'register')
    await send(parcels, 'dispatch')
    expect(await parcels.deliver({ parcelId: PARCEL, courierId: OTHER_COURIER }))
      .toEqual({ ok: false, error: { code: 'wrong_courier' } })
    expect(written).toHaveLength(2)
  })

  it.each([
    ['swapped IDs', { parcelId: COURIER, courierId: PARCEL }, ['parcelId', 'courierId']],
    ['an ID that is too short', { parcelId: 'prc_1', courierId: COURIER }, ['parcelId']],
    ['an ID that is too long', { parcelId: `${PARCEL}0`, courierId: COURIER }, ['parcelId']],
    ['text before an ID', { parcelId: `x${PARCEL}`, courierId: COURIER }, ['parcelId']],
    ['capital letters', { parcelId: PARCEL, courierId: 'crr_ABCDEFGH' }, ['courierId']],
    ['an unknown field', { parcelId: PARCEL, courierId: COURIER, extra: true }, ['']],
  ])('refuses %s and names the field', async (_name, input, fields) => {
    const { parcels, written } = recordingStore()
    await send(parcels, 'register')
    const result = await parcels.dispatch(input)
    expect(result).toEqual({ ok: false, error: { code: 'invalid_payload', fields } })
    expect(written).toHaveLength(1)
  })

  it('refuses to register a courier ID', async () => {
    const { parcels, written } = recordingStore()
    expect(await parcels.register({ parcelId: COURIER }))
      .toEqual({ ok: false, error: { code: 'invalid_payload', fields: ['parcelId'] } })
    expect(written).toEqual([])
  })
})
