import { schedule } from './signature.ts'

schedule({ id: 'r1', minutesBefore: 10 }, 'twice') // expect TS2345
