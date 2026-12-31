import { z } from 'zod'

/** Text that has passed the check below. Plain text, or the other kind of ID, does not compile. */
export type ParcelId = string & z.core.$brand<'ParcelId'>
export type CourierId = string & z.core.$brand<'CourierId'>

/** The prefix tells the two kinds apart, so one sent in place of the other is refused. */
export const parcelId = z.string().refine((text): text is ParcelId => /^prc_[0-9a-z]{8}$/.test(text))
export const courierId = z.string().refine((text): text is CourierId => /^crr_[0-9a-z]{8}$/.test(text))

export const registerInput = z.strictObject({ parcelId })
export const handoverInput = z.strictObject({ parcelId, courierId })

/** Plain text IDs, as a caller has them. They are checked on every call. */
export type RegisterInput = z.input<typeof registerInput>
export type HandoverInput = z.input<typeof handoverInput>

/** Only a parcel that has left has a courier. */
export type Parcel =
  | { status: 'registered'; parcelId: ParcelId; courierId?: never }
  | { status: 'dispatched' | 'delivered'; parcelId: ParcelId; courierId: CourierId }

export type ParcelStatus = Parcel['status']

/** Each refusal is decided before anything is written. */
export type ParcelError =
  /** `fields` names each wrong field, or is empty text for one that should not be there. */
  | { code: 'invalid_payload'; fields: string[] }
  | { code: 'invalid_transition'; from: ParcelStatus | 'unregistered'; to: ParcelStatus }
  /** Another courier holds this parcel. */
  | { code: 'wrong_courier' }

export type ParcelResult = { ok: true; parcel: Parcel } | { ok: false; error: ParcelError }

/** Refusals are returned. A storage failure or a broken postcondition throws, and nothing is kept. */
export interface Parcels {
  register(input: RegisterInput): Promise<ParcelResult>
  /** Hands a registered parcel to a courier. */
  dispatch(input: HandoverInput): Promise<ParcelResult>
  /** Ends the trip. Only the courier who holds the parcel can deliver it. */
  deliver(input: HandoverInput): Promise<ParcelResult>
}
