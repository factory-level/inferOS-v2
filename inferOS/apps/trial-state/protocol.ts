import { z } from 'zod'
import { claim } from './identity.ts'
import { trialState } from './store.ts'

const key = z.string().min(1).max(200)

/** One thing to do in an attempt. The last three are faults, for testing what happens around them. */
export const step = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('write'), key, value: z.string().max(10_000) }),
  z.strictObject({ do: z.literal('expect'), key, value: z.string() }),
  z.strictObject({ do: z.literal('call'), service: key, operation: key }),
  z.strictObject({ do: z.literal('revoke'), grant: key }),
  z.strictObject({ do: z.literal('look') }),
  z.strictObject({ do: z.literal('exit') }),
  /** Also ignores the polite request to stop. */
  z.strictObject({ do: z.literal('hang') }),
  z.strictObject({ do: z.literal('fill-memory') }),
])
export type Step = z.infer<typeof step>

export const toWorker = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), store: z.string(), claim }),
  z.strictObject({ kind: z.literal('step'), step }),
])

export const fromWorker = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('done'),
    /** False only for an `expect` that did not hold. */
    held: z.boolean(),
    /** The answer of a fake service, or null if it refused. */
    answer: z.string().nullable(),
    state: trialState,
  }),
  z.strictObject({ kind: z.literal('failed'), code: z.string(), message: z.string() }),
])
export type Done = Extract<z.infer<typeof fromWorker>, { kind: 'done' }>
