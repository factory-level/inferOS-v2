// node inferOS/apps/trial-state/cli.ts demo      every step, on disposable synthetic data
// node inferOS/apps/trial-state/cli.ts measure   start and reset times, memory and concurrency here
// Exits 0 if everything held, 1 if something did not, and 2 when it could not run.
try {
  const [command, ...extra] = process.argv.slice(2)
  if (extra.length > 0) throw new Error('choose demo or measure')
  if (command === 'demo') {
    const { runDemo } = await import('./demo.ts')
    const good = await runDemo((line) => console.log(line))
    console.log(good ? '\nDemo: everything held' : '\nDemo: FAIL')
    process.exitCode = good ? 0 : 1
  } else if (command === 'measure') {
    const { measure } = await import('./measure.ts')
    const result = await measure()
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = result.rows.every(({ passed, attempts }) => passed === attempts) ? 0 : 1
  } else throw new Error('choose demo or measure')
} catch (error) {
  console.error(`trial state: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
