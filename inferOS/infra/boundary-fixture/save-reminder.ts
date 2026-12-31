// A small example of a validated boundary: every source of outside data goes through one function,
// which checks it before anything is written. Product code should follow this shape.

import { z } from 'zod'

export type Reminder = { id: string; title: string; minutesBefore: number }

export interface ReminderStore {
  write(reminder: Reminder): void
}

/** Where the text came from. Each source wraps a reminder differently. */
export type ReminderSource = 'model-output' | 'external-json' | 'stored-record'

export type SaveResult =
  | { ok: true; reminder: Reminder }
  /** Each problem gives a path and a reason, never the rejected value, which may be private. */
  | { ok: false; problems: string[] }

const reminder = z.strictObject({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  minutesBefore: z.int().min(0).max(7 * 24 * 60),
})

const SCHEMAS: Record<ReminderSource, z.ZodType<Reminder>> = {
  'model-output': z.strictObject({ reminder }).transform((output) => output.reminder),
  // Others may add fields to their own JSON, so unknown ones around the reminder are dropped.
  'external-json': z.object({ data: reminder }).transform((body) => body.data),
  'stored-record': z.strictObject({ version: z.literal(1), reminder }).transform((record) => record.reminder),
}

/** Validates `text` from `source` and writes the reminder in it. Writes nothing if any part is wrong. */
export function saveReminder(source: ReminderSource, text: string, store: ReminderStore): SaveResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, problems: ['not valid JSON'] }
  }
  const result = SCHEMAS[source].safeParse(value)
  if (!result.success) {
    return { ok: false, problems: result.error.issues.map(({ path, code }) => `${path.join('.') || '(root)'}: ${code}`) }
  }
  store.write(result.data)
  return { ok: true, reminder: result.data }
}
