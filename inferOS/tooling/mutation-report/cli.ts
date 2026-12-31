// node inferOS/tooling/mutation-report/cli.ts [--all] [config]
// Runs Stryker and reports which changes to the code the tests failed to notice.
// `config` is relative to inferOS/ and defaults to stryker.config.json. --all lists detected
// changes too. Exits 0 when every change is detected or equivalent, 1 for a gap in the tests,
// 2 when it could not run.
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { exitCodeFor, format, readReport } from './report.ts'

const LAW = 'inferOS-workflow-07-test-the-tests'
const PACKAGE = join(import.meta.dirname, '../..')

const strykerConfig = z.object({
  /** Plain paths, so that a renamed file is missed loudly and not skipped. */
  mutate: z.array(z.string().regex(/^[\w./-]+$/, 'must be a path, not a pattern')).min(1),
  /** With it, Stryker 10.3 reports every change to module-level code as survived. */
  testFiles: z.undefined({ error: 'choose tests with vitest.configFile, not testFiles' }).optional(),
  jsonReporter: z.object({ fileName: z.string().startsWith('reports/') }),
})

try {
  const args = process.argv.slice(2)
  const [config = 'stryker.config.json', ...extra] = args.filter((arg) => arg !== '--all')
  if (extra.length > 0) throw new Error('usage: cli.ts [--all] [config]')

  const { mutate, jsonReporter } = strykerConfig.parse(JSON.parse(readFileSync(join(PACKAGE, config), 'utf8')))
  const reportFile = join(PACKAGE, jsonReporter.fileName)
  // An earlier run's report must never stand in for this one's.
  rmSync(reportFile, { force: true })
  runStryker(config)

  const findings = readReport(readFileSync(reportFile, 'utf8'), mutate)
  console.log(format(findings, args.includes('--all')))
  const code = exitCodeFor(findings)
  console.log(`\n${LAW}: ${['every change was noticed', 'the tests have gaps', 'no full verdict'][code]}`)
  process.exitCode = code
} catch (error) {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}

/** Stryker's own output goes to stderr. It exits 0 whatever the score, as the config sets no limit. */
function runStryker(config: string): void {
  const manifest = fileURLToPath(import.meta.resolve('@stryker-mutator/core/package.json'))
  const { status, error } = spawnSync(process.execPath, [join(manifest, '../bin/stryker.js'), 'run', config], {
    cwd: PACKAGE,
    // A fixed seed gives every mutant the same generated cases, and the same verdict each time.
    env: { FAST_CHECK_SEED: '1', ...process.env },
    stdio: ['ignore', 2, 2],
  })
  if (error) throw error
  if (status !== 0) throw new Error(`Stryker stopped with ${status === null ? 'a signal' : `exit code ${status}`}`)
}
