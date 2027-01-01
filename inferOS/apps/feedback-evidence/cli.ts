// Local review only. The examples emit invented measurements and never start a verifier or client.
import { createHash } from 'node:crypto'
import { text } from 'node:stream/consumers'
import { beginEvidence } from '../../infra/checkout/revision.ts'

async function run(command: string) {
  if (command === 'compare' || command === 'timings') {
    const raw = await text(process.stdin)
    const inputSha256 = createHash('sha256').update(raw).digest('hex')
    const value: unknown = JSON.parse(raw)
    if (command === 'compare') {
      const { compare } = await import('./compare.ts')
      return { inputSha256, ...compare(value, Date.now()) }
    }
    const { analyze } = await import('./timing.ts')
    const advisoryTimings = analyze(value)
    return { inputSha256, verdict: advisoryTimings.every(row => row.complete) ? 'sampled' : 'incomplete', advisoryTimings }
  }
  const { z } = await import('zod')
  const { demonstrate, modes } = await import('./examples.ts')
  return demonstrate(z.enum(modes).parse(command))
}

try {
  const started = performance.now()
  const [command, ...extra] = process.argv.slice(2)
  if (!command || extra.length) throw new Error()
  if (command === 'example-pair' || command === 'example-timings') {
    const { pair, exampleSeries } = await import('./examples.ts')
    console.log(JSON.stringify(command === 'example-pair' ? pair() : exampleSeries()))
  } else {
    const finish = beginEvidence()
    const report = await run(command)
    const evidence = finish()
    const supplied = 'inputSha256' in report
    console.log(JSON.stringify({
      command: 'node inferOS/apps/feedback-evidence/cli.ts ' + command + (supplied ? ' < records.json' : ''),
      source: supplied ? 'supplied, unauthenticated' : 'synthetic', referenceRun: false,
      ...evidence, dirty: !evidence.clean,
      elapsedMs: Math.round(performance.now() - started), ...report,
    }, null, 2))
    process.exitCode = report.verdict === 'failed' ? 1 : report.verdict === 'incomplete' ? 2 : 0
  }
} catch {
  console.error('Feedback evidence incomplete. Check the mode, record shape, checkout and installed dependencies.')
  process.exitCode = 2
}
