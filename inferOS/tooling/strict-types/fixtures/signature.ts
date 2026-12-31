export type Reminder = { id: string; minutesBefore: number; note?: string }

/** The operation the other fixtures call. */
export function schedule(reminder: Reminder, repeats: number): string {
  return `${reminder.id} x${repeats}`
}
