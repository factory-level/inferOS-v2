// Ordinary unit tests. They do not replace the protected contract and acceptance suites, which a
// person approves. See docs/critical-domains.md.
import { describe, expect, it } from 'vitest'
import {
  courierId, createParcels, parcelId,
  type Parcel, type ParcelStore, type ParcelTransaction,
} from '../../domains/parcel-fixture/adapter.ts'
import { createMemoryParcelStore, type MemoryParcelState } from './memory.ts'

const PARCEL = 'prc_00000001'
const COURIER = 'crr_00000001'
const OTHER_COURIER = 'crr_00000002'
const BOTH = { parcelId: PARCEL, courierId: COURIER }

/** A parcel that is with its courier, and the store it is in. */
async function dispatched() {
  const state: MemoryParcelState = { parcels: new Map() }
  const store = createMemoryParcelStore(state)
  const parcels = createParcels(store)
  await parcels.register({ parcelId: PARCEL })
  await parcels.dispatch(BOTH)
  return { parcels, store, snapshot: () => structuredClone([...state.parcels.values()]) }
}

const withPut = (store: ParcelStore, put: (tx: ParcelTransaction, parcel: Parcel) => void): ParcelStore => ({
  transact: (work) => store.transact((tx) => work({ ...tx, putParcel: (parcel) => put(tx, parcel) })),
})

it('keeps a delivery', async () => {
  const { parcels, snapshot } = await dispatched()
  expect((await parcels.deliver(BOTH)).ok).toBe(true)
  expect(snapshot()).toEqual([{ status: 'delivered', parcelId: PARCEL, courierId: COURIER }])
})

it('leaves stored data as it was after each kind of refusal', async () => {
  const { parcels, snapshot } = await dispatched()
  const before = [{ status: 'dispatched', parcelId: PARCEL, courierId: COURIER }]
  expect(snapshot()).toEqual(before)
  const answers = [
    await parcels.dispatch(BOTH),
    await parcels.deliver({ parcelId: COURIER, courierId: PARCEL }),
    await parcels.deliver({ parcelId: PARCEL, courierId: OTHER_COURIER }),
  ]
  expect(answers.map((answer) => (answer.ok ? 'saved' : answer.error.code)))
    .toEqual(['invalid_transition', 'invalid_payload', 'wrong_courier'])
  expect(snapshot()).toEqual(before)
})

describe('a store that saves the wrong state is caught, and nothing is kept', () => {
  it.each<[mistake: string, put: (tx: ParcelTransaction, parcel: Parcel) => void]>([
    ['drops the write', () => {}],
    ['saves another status', (tx, parcel) => tx.putParcel({ status: 'registered', parcelId: parcel.parcelId })],
    ['saves another courier', (tx, parcel) =>
      tx.putParcel({ status: 'delivered', parcelId: parcel.parcelId, courierId: courierId.parse(OTHER_COURIER) })],
  ])('%s', async (_mistake, put) => {
    const { store, snapshot } = await dispatched()
    const before = snapshot()
    await expect(createParcels(withPut(store, put)).deliver(BOTH)).rejects.toThrow('postcondition')
    expect(snapshot()).toEqual(before)
  })

  it('returns another parcel', async () => {
    const { store, snapshot } = await dispatched()
    const before = snapshot()
    let written: Parcel | undefined
    const broken: ParcelStore = {
      transact: (work) => store.transact((tx) => work({
        findParcel: (id) => (written ? { ...written, parcelId: parcelId.parse('prc_00000002') } : tx.findParcel(id)),
        putParcel(parcel) {
          tx.putParcel(parcel)
          written = parcel
        },
      })),
    }
    await expect(createParcels(broken).deliver(BOTH)).rejects.toThrow('postcondition')
    expect(snapshot()).toEqual(before)
  })
})
