import type { Reminder } from './signature.ts'

export const reminder: Reminder = { id: 'r1', minutesBefore: 10, note: undefined } // expect TS2375
