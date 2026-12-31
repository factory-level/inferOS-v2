/**
 * For storage adapters in infra/ only. Callers use index.ts.
 */
import type { Parcel, ParcelId } from './types.ts'

export { createParcels } from './parcels.ts'
export { courierId, parcelId } from './types.ts'
export type { Parcel, ParcelId, Parcels } from './types.ts'

export interface ParcelTransaction {
  findParcel(parcelId: ParcelId): Parcel | undefined
  putParcel(parcel: Parcel): void
}

export interface ParcelStore {
  /** Runs `work` alone. Keeps all of its writes, or none if it throws. */
  transact<T>(work: (tx: ParcelTransaction) => T): T
}
