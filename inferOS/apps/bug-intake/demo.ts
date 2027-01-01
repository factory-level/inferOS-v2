import { example, type ExampleName } from './examples.ts'
import { openLedger } from './ledger.ts'
import { triage } from './triage.ts'

/** In order: the example, then the expected outcome and the repair jobs it should add. Worked out by hand. */
const STEPS: [name: ExampleName, outcome: string, newJobs: number][] = [
  ['regression', 'decided first new-regression', 1],
  ['regression', 'decided repeat new-regression', 0],
  ['existing-defect', 'decided first existing-defect', 1],
  ['duplicate', 'decided first duplicate', 0],
  ['exploratory', 'decided first duplicate', 0],
  ['not-reproduced', 'open first not-reproduced', 0],
  ['missing-details', 'open first missing-details', 0],
  ['missing-details', 'open repeat missing-details', 0],
  ['unrelated-actions', 'decided first new-regression', 1],
  ['nonqualifying', 'refused', 0],
  ['conflicting-pins', 'refused', 0],
  ['bot-reply', 'ignored', 0],
]

/** Delivers every example to one ledger, which is closed and opened again between deliveries. */
export function rehearse(folder: string) {
  return STEPS.map(([name, expected, expectedJobs], index) => {
    const ledger = openLedger(folder)
    try {
      const before = ledger.countJobs()
      const { manifest, record } = example(name)
      record.runId = `demo-intake-${index + 1}`
      const result = triage(ledger, manifest, record)
      const outcome = 'decision' in result ? `${result.status} ${result.delivery} ${result.decision.disposition}` : result.status
      const totalJobs = ledger.countJobs()
      const newJobs = totalJobs - before
      return { name, deliveryRunId: record.runId, outcome, newJobs, totalJobs, matches: outcome === expected && newJobs === expectedJobs, result }
    } finally {
      ledger.close()
    }
  })
}
