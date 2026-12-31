// node inferOS/tooling/m0-proof/try-boundary.ts <valid|malformed>
// Sends one payload through the validated boundary of FAC-504. Exits 0 if accepted, 1 if refused.
import { saveReminder } from '../../infra/boundary-fixture/save-reminder.ts'

const PAYLOADS = new Map([
  ['valid', '{"reminder":{"id":"r1","title":"Stand up","minutesBefore":10}}'],
  ['malformed', '{"reminder":{"id":"r1","title":'],
])

const payload = PAYLOADS.get(process.argv[2] ?? '')
if (payload === undefined) {
  console.error('usage: try-boundary.ts <valid|malformed>')
  process.exitCode = 2
} else {
  let written = 0
  const result = saveReminder('model-output', payload, { write: () => { written += 1 } })
  console.log(`payload: ${payload}`)
  console.log(`${result.ok ? 'accepted' : `refused: ${result.problems.join('; ')}`}, ${written} written`)
  process.exitCode = result.ok ? 0 : 1
}
