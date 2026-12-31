// node inferOS/tooling/mutation-report/cli.ts [--all] [--domain <domain> | <config>]
// Runs Stryker and reports which changes to the code the tests failed to notice, for every critical
// domain or the one named. The registry says which files to change and which tests judge them, and
// stryker.config.json holds the rest. `config` is a complete one of your own, relative to inferOS/.
// --all lists detected changes too. Exits 0 when every change is detected or equivalent, 1 for a gap in
// the tests, 2 when it could not run.
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { criticalDomain, isCritical, REGISTRY, type CriticalDomain } from '../critical-domains/registry.ts'
import { putFile } from '../shared/files.ts'
import { exitCodeFor, format, readReport } from './report.ts'

const LAW = 'inferOS-workflow-07-test-the-tests'
const PACKAGE = join(import.meta.dirname, '../..')
const VERDICTS = { 0: 'every change was noticed', 1: 'the tests have gaps', 2: 'no full verdict' }
type Code = keyof typeof VERDICTS

const strykerConfig = z.object({
  /** Plain paths, so that a renamed file is missed loudly and not skipped. */
  mutate: z.array(z.string().regex(/^[\w./-]+$/, 'must be a path, not a pattern')).min(1),
  /** With it, Stryker 10.3 reports every change to module-level code as survived. */
  testFiles: z.undefined({ error: 'choose tests with vitest.configFile, not testFiles' }).optional(),
  jsonReporter: z.object({ fileName: z.string().startsWith('reports/') }),
})
/** The registry sets these two, so that there is only one place to change them. */
const sharedConfig = z.looseObject({ mutate: z.undefined().optional(), jsonReporter: z.undefined().optional() })

try {
  const { values, positionals: [config, ...extra] } = parseArgs({
    allowPositionals: true, options: { all: { type: 'boolean', default: false }, domain: { type: 'string' } },
  })
  if (extra.length > 0 || (config !== undefined && values.domain !== undefined)) {
    throw new Error('usage: cli.ts [--all] [--domain <domain> | <config>]')
  }
  const domains = values.domain === undefined ? REGISTRY.filter(isCritical) : [criticalDomain(values.domain)]
  if (domains.length === 0) throw new Error('there is no critical domain')
  const codes = config === undefined
    ? domains.map((entry) => judgeDomain(entry, values.all))
    : [judge(config, values.all)]
  // A gap outranks a missing verdict, as in the pipeline.
  const code = codes.includes(1) ? 1 : codes.includes(2) ? 2 : 0
  console.log(`\n${LAW}: ${VERDICTS[code]}`)
  process.exitCode = code
} catch (error) {
  reportFailure(error)
  process.exitCode = 2
}

function reportFailure(error: unknown): void {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
}

/** One domain without a verdict does not hide a gap in another. */
function judgeDomain({ domain, mutate }: CriticalDomain, all: boolean): Code {
  console.log(`\n${domain}:`)
  try {
    const shared = sharedConfig.parse(JSON.parse(readFileSync(join(PACKAGE, 'stryker.config.json'), 'utf8')))
    const config = `reports/mutation/${domain}.stryker.json`
    putFile(PACKAGE, config, JSON.stringify({
      ...shared, mutate, jsonReporter: { fileName: `reports/mutation/${domain}.json` },
    }))
    return judge(config, all, { INFEROS_MUTATION_DOMAIN: domain })
  } catch (error) {
    reportFailure(error)
    return 2
  }
}

function judge(config: string, all: boolean, env: Record<string, string> = {}): Code {
  const { mutate, jsonReporter } = strykerConfig.parse(JSON.parse(readFileSync(join(PACKAGE, config), 'utf8')))
  const reportFile = join(PACKAGE, jsonReporter.fileName)
  // An earlier run's report must never stand in for this one's.
  rmSync(reportFile, { force: true })
  runStryker(config, env)

  const findings = readReport(readFileSync(reportFile, 'utf8'), mutate)
  console.log(format(findings, all))
  return exitCodeFor(findings)
}

/** Stryker's own output goes to stderr. It exits 0 whatever the score, as the config sets no limit. */
function runStryker(config: string, env: Record<string, string>): void {
  const manifest = fileURLToPath(import.meta.resolve('@stryker-mutator/core/package.json'))
  const { status, error } = spawnSync(process.execPath, [join(manifest, '../bin/stryker.js'), 'run', config], {
    cwd: PACKAGE,
    // A fixed seed gives every mutant the same generated cases, and the same verdict each time.
    env: { FAST_CHECK_SEED: '1', ...process.env, ...env },
    stdio: ['ignore', 2, 2],
  })
  if (error) throw error
  if (status !== 0) throw new Error(`Stryker stopped with ${status === null ? 'a signal' : `exit code ${status}`}`)
}
