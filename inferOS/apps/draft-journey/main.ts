// Drives the draft screen in Chromium. inferOS/docs/browser-journey.md has the command that starts it.
// Exits 0 if the journey passed, 1 if the page did something else and 2 if there is no verdict.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Unavailable, type Chromium } from './browser.ts'
import { CAUGHT, PLANTS, runJourney, type JourneyResult, type Plant } from './journey.ts'

const CLIENTS = ['codex', 'claude-code', 'person', 'not-stated']
const USAGE = `usage: all|corrected|${PLANTS.join('|')} [--client ${CLIENTS.join('|')}] [--out <folder>] [--browser <path>]
"all" passes only if both planted mistakes are caught and the corrected page passes.`

const ROOT = join(import.meta.dirname, '../../..')
const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: ROOT, encoding: 'utf8' }).trim()
const countLines = (text: string) => text.split('\n').filter(Boolean).length

/** What was tested. Client sandboxes add placeholder files at the root, so only changes that matter are counted. */
const readSource = () => ({
  revision: git('rev-parse', 'HEAD'),
  changedTrackedFiles: countLines(git('status', '--porcelain', '--untracked-files=no')),
  untrackedInInferOS: countLines(git('ls-files', '--others', '--exclude-standard', '--', 'inferOS')),
})

function isCaught(plant: Plant, { status, steps }: JourneyResult): boolean {
  const last = steps.at(-1)
  return status === 'failed' && last?.id === CAUGHT[plant].step && last.observed.message === CAUGHT[plant].message
}

function summarize(scenario: string, { status, steps, elapsedMs }: JourneyResult): string {
  const last = steps.at(-1)
  const where = status === 'failed' ? ` at ${last?.id} (${last?.differences.join(', ')}), shown: ${last?.observed.message}` : ''
  return `${scenario}: ${status}${where}. ${steps.length} steps, ${last?.observed.received} save requests, `
    + `${last?.observed.writes} writes, ${(elapsedMs / 1000).toFixed(1)} s`
}

async function drive(chromium: Chromium, args: string[]): Promise<number> {
  const { values, positionals: [mode = '', ...rest] } = parseArgs({
    args, allowPositionals: true,
    options: { client: { type: 'string', default: 'not-stated' }, out: { type: 'string' }, browser: { type: 'string' } },
  })
  const only = PLANTS.find((name) => name === mode)
  if (rest.length > 0 || !CLIENTS.includes(values.client) || (only === undefined && mode !== 'all' && mode !== 'corrected')) {
    throw new Unavailable(USAGE)
  }
  const out = resolve(values.out ?? join(ROOT, 'inferOS/reports/draft-journey', values.client))
  const scenarios: readonly (Plant | 'corrected')[] = mode === 'all' ? [...PLANTS, 'corrected'] : [only ?? 'corrected']
  const before = readSource()
  const runs = []
  for (const scenario of scenarios) {
    const plant = scenario === 'corrected' ? undefined : scenario
    const folder = join(out, scenario)
    const { captures, ...result } = await runJourney(chromium, {
      out: folder, ...(plant && { plant }), ...(values.browser !== undefined && { executable: values.browser }),
    })
    console.log(summarize(scenario, { ...result, captures }))
    runs.push({
      scenario, asExpected: plant ? isCaught(plant, { ...result, captures }) : result.status === 'passed', ...result,
      captures: captures.map((file) => ({ file, sha256: createHash('sha256').update(readFileSync(join(folder, file))).digest('hex') })),
    })
  }
  const unchanged = JSON.stringify(readSource()) === JSON.stringify(before)
  // One planted run on its own is judged like any other page, so it has to fail.
  const good = runs.every(({ asExpected, status }) => (mode === 'all' ? asExpected : status === 'passed'))
  const verdict = !unchanged ? 'incomplete' : good ? 'passed' : 'failed'
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, `${mode}.json`), `${JSON.stringify({
    schema: 'draft-journey/v1', issue: 'FAC-542', verdict, arguments: [mode, '--client', values.client],
    at: new Date().toISOString(), client: values.client, source: before, unchanged, node: process.version,
    platform: `${process.platform}-${process.arch}`, runs,
  }, undefined, 2)}\n`)
  console.log(`Draft journey: ${verdict}, revision ${before.revision.slice(0, 9)}, `
    + `${before.changedTrackedFiles + before.untrackedInInferOS} uncommitted files`)
  return { passed: 0, failed: 1, incomplete: 2 }[verdict]
}

/** Sets the exit code. Without its last line, which starts with "Draft journey:", there is no verdict either. */
export async function main(chromium: Chromium, args: string[]): Promise<void> {
  try {
    process.exitCode = await drive(chromium, args)
  } catch (error) {
    // Other messages can hold paths or addresses, so only their kind is printed.
    const reason = error instanceof Unavailable ? error.message : error instanceof Error ? error.name : 'unknown error'
    console.error(`Draft journey: no verdict. ${reason}`)
    process.exitCode = 2
  }
}
