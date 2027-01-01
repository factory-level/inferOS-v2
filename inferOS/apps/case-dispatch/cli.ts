// node inferOS/apps/case-dispatch/cli.ts demo [--json]
// Exits 0 if every step ends as written in demo.ts, 1 if one does not, and 2 when it could not run.
// There is no command for a real case, because no real effects exist yet.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

try {
  const [command, format, ...extra] = process.argv.slice(2)
  if (command !== 'demo' || (format !== undefined && format !== '--json') || extra.length > 0) throw new Error('unknown command')
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { rehearse } = await import('./demo.ts')
  const folder = mkdtempSync(join(tmpdir(), 'case-dispatch-demo-'))
  try {
    const steps = await rehearse(folder)
    if (format) console.log(JSON.stringify({ source: 'synthetic', liveServices: 'none', steps }, null, 2))
    else {
      console.log('Synthetic cases. No live service, browser or repair ran.\n')
      for (const { name, outcome, newJobs, newPosts, matches } of steps) {
        console.log(`${matches ? 'ok  ' : 'FAIL'}  ${name.padEnd(44)}  ${outcome.padEnd(32)}  jobs +${newJobs}  posts +${newPosts}`)
      }
    }
    process.exitCode = steps.every(({ matches }) => matches) ? 0 : 1
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
} catch (error) {
  console.error(`case dispatch: could not run (${error instanceof Error ? error.name : 'error'}).`)
  process.exitCode = 2
}
