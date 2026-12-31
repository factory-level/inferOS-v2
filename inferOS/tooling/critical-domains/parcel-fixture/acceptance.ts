/**
 * The acceptance test for each requirement in docs/requirements/parcel-fixture.json. Expected answers
 * are written out by hand. Import only types from the code under test.
 */
import assert from 'node:assert/strict'
import type { AcceptanceTests } from '../../acceptance/check.ts'
import type { ParcelSession } from './contract.ts'

const TRIP = { parcelId: 'prc_accept01', courierId: 'crr_accept01' }
const REGISTERED = [{ status: 'registered', parcelId: 'prc_accept01' }]
const WITH_COURIER = [{ status: 'dispatched', ...TRIP }]

async function handToCourier({ parcels }: ParcelSession): Promise<void> {
  assert.equal((await parcels.register({ parcelId: TRIP.parcelId })).ok, true, 'it was not registered')
  assert.equal((await parcels.dispatch(TRIP)).ok, true, 'it was not dispatched')
}

export const parcelTests: AcceptanceTests<ParcelSession> = {
  'PARCEL-001': async ({ parcels, snapshot }) => {
    await parcels.register({ parcelId: TRIP.parcelId })
    assert.deepEqual(
      await parcels.deliver(TRIP),
      { ok: false, error: { code: 'invalid_transition', from: 'registered', to: 'delivered' } })
    assert.deepEqual(snapshot(), REGISTERED, 'the refused delivery changed it')
    assert.equal((await parcels.dispatch(TRIP)).ok, true)
    assert.equal((await parcels.deliver(TRIP)).ok, true)
    assert.deepEqual(snapshot(), [{ status: 'delivered', ...TRIP }])
  },

  'PARCEL-002': async ({ parcels, snapshot }) => {
    await parcels.register({ parcelId: TRIP.parcelId })
    assert.deepEqual(
      await parcels.dispatch({ parcelId: TRIP.courierId, courierId: TRIP.parcelId }),
      { ok: false, error: { code: 'invalid_payload', fields: ['parcelId', 'courierId'] } })
    assert.deepEqual(
      await parcels.register({ parcelId: 'prc_short' }), { ok: false, error: { code: 'invalid_payload', fields: ['parcelId'] } })
    assert.deepEqual(snapshot(), REGISTERED, 'a bad ID changed something')
  },

  'PARCEL-003': async (session) => {
    await handToCourier(session)
    assert.deepEqual(
      await session.parcels.deliver({ ...TRIP, courierId: 'crr_stranger' }), { ok: false, error: { code: 'wrong_courier' } })
    assert.deepEqual(session.snapshot(), WITH_COURIER, 'the wrong courier changed it')
  },

  'PARCEL-004': async (session) => {
    await handToCourier(session)
    for (const mistake of ['drop', 'courier'] as const) {
      session.misbehave(mistake)
      await assert.rejects(session.parcels.deliver(TRIP), `a delivery that was not kept was reported as done: ${mistake}`)
      assert.deepEqual(session.snapshot(), WITH_COURIER, `the failed delivery left something behind: ${mistake}`)
    }
  },
}
