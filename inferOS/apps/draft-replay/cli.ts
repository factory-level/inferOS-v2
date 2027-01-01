// node inferOS/apps/draft-replay/cli.ts check
// node inferOS/apps/draft-replay/cli.ts run <fixture> [--store memory|sqlite] [--fault <name>]
// node inferOS/apps/draft-replay/cli.ts shrink <fixture> --fault <name>
// Exits 0 for a pass, 1 for a broken rule and 2 when it could not run.
import { parseArgs } from 'node:util'

const EXIT = { pass: 0, broken: 1, incomplete: 2 }

try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { z } = await import('zod')
  const { FAULTS } = await import('./consumer.ts')
  const { readFixture } = await import('./fixture.ts')
  const { replay, STORES } = await import('./run.ts')
  const { positionals: [command, path = ''], values } = parseArgs({
    allowPositionals: true, options: { store: { type: 'string', default: 'memory' }, fault: { type: 'string' } },
  })
  const fault = z.enum(FAULTS).optional().parse(values.fault)
  switch (command) {
    case 'check': {
      const { checkAll } = await import('./check.ts')
      const results = await checkAll()
      for (const { name, problems } of results) console.log(problems.length === 0 ? `pass  ${name}` : `FAIL  ${name}. ${problems.join('; ')}`)
      const failed = results.filter(({ problems }) => problems.length > 0).length
      console.log(`replay: ${results.length - failed} passed, ${failed} failed`)
      process.exitCode = failed > 0 ? EXIT.broken : EXIT.pass
      break
    }
    case 'run': {
      const { audit } = await import('./audit.ts')
      const fixture = readFixture(path)
      const report = await replay(fixture, { store: z.enum(STORES).parse(values.store), ...(fault && { fault }) })
      const problems = audit(fixture, report)
      console.log(JSON.stringify({ ...report, problems }, null, 1))
      process.exitCode = problems.length > 0 ? EXIT.broken : EXIT.pass
      break
    }
    case 'shrink': {
      if (fault === undefined) throw new Error('shrink needs --fault')
      const { shrinkToRegression } = await import('./regression.ts')
      console.log(JSON.stringify(await shrinkToRegression(readFixture(path), fault), null, 2))
      break
    }
    default:
      throw new Error('choose one of: check, run, shrink')
  }
} catch (error) {
  console.error(`replay: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = EXIT.incomplete
}
