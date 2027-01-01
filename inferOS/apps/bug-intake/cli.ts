// node inferOS/apps/bug-intake/cli.ts demo
// node inferOS/apps/bug-intake/cli.ts example <name> case|manifest
// node inferOS/apps/bug-intake/cli.ts case <case.json> --manifest <host.json> --ledger <folder>
// Exits 0 for a decision, 1 for an open, ignored or refused case, and 2 when it could not run.
// No exit code approves or starts a repair.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

try {
  const { positionals: [command, name = '', part, ...extra], values } = parseArgs({
    allowPositionals: true, options: { manifest: { type: 'string' }, ledger: { type: 'string' } },
  })
  if (extra.length > 0) throw new Error('too many arguments')
  if (command === 'demo' && !name) {
    // Imported here so that a missing file or a syntax error exits with 2, not 1.
    const { beginEvidence } = await import('../../infra/checkout/revision.ts')
    const { rehearse } = await import('./demo.ts')
    const finish = beginEvidence()
    const folder = mkdtempSync(join(tmpdir(), 'bug-intake-demo-'))
    try {
      const steps = rehearse(folder)
      print({ source: 'synthetic', liveServices: 'none', ...finish(), steps })
      process.exitCode = steps.every(({ matches }) => matches) ? 0 : 1
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  } else if (command === 'example' && (part === 'case' || part === 'manifest')) {
    const { example, isExample } = await import('./examples.ts')
    if (!isExample(name)) throw new Error('unknown example')
    const { manifest, record } = example(name)
    print(part === 'case' ? record : manifest)
  } else if (command === 'case' && name && !part && values.manifest && values.ledger) {
    const { openLedger } = await import('./ledger.ts')
    const { triage } = await import('./triage.ts')
    const manifest = readJson(values.manifest)
    const record = readJson(name)
    const ledger = openLedger(values.ledger)
    try {
      const result = triage(ledger, manifest, record)
      print({ source: 'supplied, unauthenticated', ...result, totalJobs: ledger.countJobs() })
      process.exitCode = result.status === 'decided' ? 0 : 1
    } finally {
      ledger.close()
    }
  } else throw new Error('unknown command')
} catch (error) {
  // A parse error can quote its input, so only the kind of error is printed.
  console.error(`bug intake: could not run (${error instanceof Error ? error.name : 'error'}). Check the command, the two JSON files and the ledger folder.`)
  process.exitCode = 2
}
