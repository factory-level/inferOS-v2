import { schedule, type Reminder } from './signature.ts'

const reminder: Reminder = { id: 'r1', minutesBefore: 10 }
schedule(reminder, 2)
