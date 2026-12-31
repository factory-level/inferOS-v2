import type { ParcelResult } from '../../../domains/parcel-fixture/index.ts'
import {
  courierId, createParcels, parcelId,
  type Parcel, type Parcels, type ParcelStore, type ParcelTransaction,
} from '../../../domains/parcel-fixture/adapter.ts'
import { createMemoryParcelStore, type MemoryParcelState } from '../../../infra/parcel-fixture/memory.ts'
import type { ParcelSession, StorageMistake } from './contract.ts'

/** Implementations that must pass every contract case. */
export const implementations: Record<string, () => ParcelSession> = { memory: () => openMemory() }

/** Deliberately broken ones, each with the contract cases that must catch it. */
export const knownBad: Record<string, { open: () => ParcelSession; caughtBy: string[] }> = {
  'bad-skips-a-state': {
    open: () => openMemory({
      breakParcels: (parcels) => ({
        ...parcels,
        async deliver(input) {
          const result = await parcels.deliver(input)
          if (codeOf(result) !== 'invalid_transition') return result
          await parcels.dispatch(input)
          return parcels.deliver(input)
        },
      }),
    }),
    caughtBy: ['a change that skips or repeats a state is refused and writes nothing'],
  },
  'bad-repairs-swapped-ids': {
    open: () => openMemory({
      breakParcels: (parcels) => ({
        ...parcels,
        async dispatch(input) {
          const result = await parcels.dispatch(input)
          return codeOf(result) === 'invalid_payload'
            ? parcels.dispatch({ parcelId: input.courierId, courierId: input.parcelId })
            : result
        },
      }),
    }),
    caughtBy: ['swapped IDs are refused, name both fields and write nothing'],
  },
  'bad-accepts-any-courier': {
    open: () => openMemory({
      breakParcels: (parcels, state) => ({
        ...parcels,
        async deliver(input) {
          const result = await parcels.deliver(input)
          const held = [...state.parcels.values()].find((parcel) => parcel.parcelId === input.parcelId)
          return codeOf(result) === 'wrong_courier' && held?.status === 'dispatched'
            ? parcels.deliver({ parcelId: held.parcelId, courierId: held.courierId })
            : result
        },
      }),
    }),
    caughtBy: ['another courier cannot deliver a parcel'],
  },
  'bad-hides-a-lost-write': {
    open: () => openMemory({
      breakParcels: (parcels) => ({
        ...parcels,
        deliver: (input) => parcels.deliver(input).catch((): ParcelResult =>
          ({ ok: true, parcel: { status: 'registered', parcelId: parcelId.parse(input.parcelId) } })),
      }),
    }),
    caughtBy: ['storage that keeps the wrong thing is caught and undone'],
  },
  'bad-keeps-a-failed-write': {
    open: () => openMemory({ breakStore: commitEachWrite }),
    caughtBy: ['storage that keeps the wrong thing is caught and undone'],
  },
}

interface Breakage {
  breakStore?: (store: ParcelStore) => ParcelStore
  breakParcels?: (parcels: Parcels, state: MemoryParcelState) => Parcels
}

function openMemory({ breakStore = (s) => s, breakParcels = (p) => p }: Breakage = {}): ParcelSession {
  const state: MemoryParcelState = { parcels: new Map() }
  let mistake: StorageMistake | undefined
  const store = breakStore(createMemoryParcelStore(state))
  const misbehaving: ParcelStore = {
    transact: (work) => store.transact((tx) => work(mistake === undefined ? tx : withMistake(tx, mistake))),
  }
  return {
    parcels: breakParcels(createParcels(misbehaving), state),
    misbehave(next) {
      mistake = next
    },
    snapshot: () => structuredClone([...state.parcels.values()]),
    close() {},
  }
}

const codeOf = (result: ParcelResult) => (result.ok ? undefined : result.error.code)

function withMistake(tx: ParcelTransaction, mistake: StorageMistake): ParcelTransaction {
  let written = false
  return {
    findParcel(id) {
      const found = tx.findParcel(id)
      return written && mistake === 'parcel' && found ? { ...found, parcelId: parcelId.parse('prc_mistaken') } : found
    },
    putParcel(parcel) {
      written = true
      const kept = mistakenly(parcel, mistake)
      if (kept !== undefined) tx.putParcel(kept)
    },
  }
}

/** What storage keeps in place of `parcel`, or undefined when it keeps nothing. */
function mistakenly(parcel: Parcel, mistake: StorageMistake): Parcel | undefined {
  if (mistake === 'parcel') return parcel
  if (mistake === 'drop' || parcel.status === 'registered') return undefined
  if (mistake === 'courier') return { ...parcel, courierId: courierId.parse('crr_mistaken') }
  return { ...parcel, status: parcel.status === 'delivered' ? 'dispatched' : 'delivered' }
}

/** Loses atomicity: every write commits by itself. */
function commitEachWrite(store: ParcelStore): ParcelStore {
  return {
    transact: (work) => work({
      findParcel: (id) => store.transact((tx) => tx.findParcel(id)),
      putParcel: (parcel) => store.transact((tx) => tx.putParcel(parcel)),
    }),
  }
}
