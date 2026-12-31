import type { Parcel, ParcelId, ParcelStore } from '../../domains/parcel-fixture/adapter.ts'

export interface MemoryParcelState {
  parcels: ReadonlyMap<ParcelId, Parcel>
}

/** Works on a copy and keeps it only if the whole transaction succeeds. */
export function createMemoryParcelStore(state: MemoryParcelState): ParcelStore {
  return {
    transact(work) {
      const parcels = new Map(state.parcels)
      const result = work({
        findParcel: (parcelId) => parcels.get(parcelId),
        putParcel: (parcel) => void parcels.set(parcel.parcelId, parcel),
      })
      state.parcels = parcels
      return result
    },
  }
}
