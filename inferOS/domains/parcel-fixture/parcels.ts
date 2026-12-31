import type { ParcelStore, ParcelTransaction } from './adapter.ts'
import {
  handoverInput,
  registerInput,
  type HandoverInput,
  type Parcel,
  type ParcelError,
  type ParcelResult,
  type Parcels,
  type ParcelStatus,
} from './types.ts'

/** The one state each state may follow. Any other change is refused. */
const FOLLOWS: Record<ParcelStatus, ParcelStatus | 'unregistered'> = {
  registered: 'unregistered',
  dispatched: 'registered',
  delivered: 'dispatched',
}

/** The parcel operations over any store. */
export function createParcels(store: ParcelStore): Parcels {
  const save = (next: Parcel) => store.transact((tx) => commit(tx, next))
  const handOver = async (status: 'dispatched' | 'delivered', input: HandoverInput) => {
    const parsed = handoverInput.safeParse(input)
    return parsed.success ? save({ status, ...parsed.data }) : invalidPayload(parsed.error)
  }
  return {
    async register(input) {
      const parsed = registerInput.safeParse(input)
      return parsed.success ? save({ status: 'registered', ...parsed.data }) : invalidPayload(parsed.error)
    },
    dispatch: (input) => handOver('dispatched', input),
    deliver: (input) => handOver('delivered', input),
  }
}

function commit(tx: ParcelTransaction, next: Parcel): ParcelResult {
  const error = findBrokenPrecondition(tx.findParcel(next.parcelId), next)
  if (error !== undefined) return { ok: false, error }

  tx.putParcel(next)
  // Read back, so that a store which kept something else is caught while it can still be undone.
  if (!isSameParcel(tx.findParcel(next.parcelId), next)) {
    throw new Error(`postcondition: the store did not keep the parcel as ${next.status}`)
  }
  return { ok: true, parcel: next }
}

function findBrokenPrecondition(current: Parcel | undefined, next: Parcel): ParcelError | undefined {
  const from = current?.status ?? 'unregistered'
  if (from !== FOLLOWS[next.status]) return { code: 'invalid_transition', from, to: next.status }
  if (current?.status === 'dispatched' && current.courierId !== next.courierId) return { code: 'wrong_courier' }
  return undefined
}

const isSameParcel = (a: Parcel | undefined, b: Parcel): boolean =>
  a?.parcelId === b.parcelId && a.status === b.status && a.courierId === b.courierId

const invalidPayload = ({ issues }: { issues: { path: PropertyKey[] }[] }): ParcelResult =>
  ({ ok: false, error: { code: 'invalid_payload', fields: issues.map(({ path }) => path.join()) } })
