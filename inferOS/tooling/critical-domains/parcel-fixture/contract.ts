/**
 * What every parcels implementation must do. Expected values are written out by hand; nothing here
 * calls the code that computes them.
 */
import assert from 'node:assert/strict'
import type { Parcels } from '../../../domains/parcel-fixture/index.ts'
import type { ContractCase } from '../../deep-interfaces/run-contract.ts'

/** How storage goes wrong without an error. `parcel` returns another parcel when it is read back. */
export type StorageMistake = 'drop' | 'status' | 'courier' | 'parcel'

/** One fresh, empty implementation under test. */
export interface ParcelSession {
  parcels: Parcels
  /** From now on storage makes this mistake, or none. */
  misbehave(mistake: StorageMistake | undefined): void
  /** Every stored parcel, for comparing before and after. */
  snapshot(): unknown[]
  close(): void
}

const parcelId = 'prc_00000001'
const courierId = 'crr_00000001'
const both = { parcelId, courierId }
const registered = { status: 'registered', parcelId }
const dispatched = { status: 'dispatched', parcelId, courierId }
const delivered = { status: 'delivered', parcelId, courierId }

const refusedChange = (from: string, to: string) => ({ ok: false, error: { code: 'invalid_transition', from, to } })

export const parcelsContract: ContractCase<ParcelSession>[] = [
  {
    name: 'a parcel is registered, dispatched and delivered',
    async run({ parcels, snapshot }) {
      assert.deepEqual(await parcels.register({ parcelId }), { ok: true, parcel: registered })
      assert.deepEqual(snapshot(), [registered])
      assert.deepEqual(await parcels.dispatch(both), { ok: true, parcel: dispatched })
      assert.deepEqual(snapshot(), [dispatched])
      assert.deepEqual(await parcels.deliver(both), { ok: true, parcel: delivered })
      assert.deepEqual(snapshot(), [delivered])
    },
  },
  {
    name: 'a change that skips or repeats a state is refused and writes nothing',
    async run({ parcels, snapshot }) {
      assert.deepEqual(await parcels.dispatch(both), refusedChange('unregistered', 'dispatched'))
      assert.deepEqual(snapshot(), [])
      await parcels.register({ parcelId })
      assert.deepEqual(await parcels.deliver(both), refusedChange('registered', 'delivered'))
      assert.deepEqual(await parcels.register({ parcelId }), refusedChange('registered', 'registered'))
      assert.deepEqual(snapshot(), [registered])
      await parcels.dispatch(both)
      await parcels.deliver(both)
      assert.deepEqual(await parcels.dispatch(both), refusedChange('delivered', 'dispatched'))
      assert.deepEqual(snapshot(), [delivered])
    },
  },
  {
    name: 'swapped IDs are refused, name both fields and write nothing',
    async run({ parcels, snapshot }) {
      await parcels.register({ parcelId })
      assert.deepEqual(
        await parcels.dispatch({ parcelId: courierId, courierId: parcelId }),
        { ok: false, error: { code: 'invalid_payload', fields: ['parcelId', 'courierId'] } })
      assert.deepEqual(snapshot(), [registered])
    },
  },
  {
    name: 'another courier cannot deliver a parcel',
    async run({ parcels, snapshot }) {
      await parcels.register({ parcelId })
      await parcels.dispatch(both)
      assert.deepEqual(
        await parcels.deliver({ parcelId, courierId: 'crr_00000002' }), { ok: false, error: { code: 'wrong_courier' } })
      assert.deepEqual(snapshot(), [dispatched])
    },
  },
  {
    name: 'storage that keeps the wrong thing is caught and undone',
    async run({ parcels, misbehave, snapshot }) {
      await parcels.register({ parcelId })
      await parcels.dispatch(both)
      for (const mistake of ['drop', 'status', 'courier', 'parcel'] as const) {
        misbehave(mistake)
        await assert.rejects(parcels.deliver(both), /postcondition/, `nobody noticed the mistake: ${mistake}`)
        assert.deepEqual(snapshot(), [dispatched], `the mistake was kept: ${mistake}`)
      }
      misbehave(undefined)
      assert.deepEqual(await parcels.deliver(both), { ok: true, parcel: delivered })
    },
  },
]
