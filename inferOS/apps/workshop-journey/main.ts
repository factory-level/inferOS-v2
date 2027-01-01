import { FAULTS, type Playwright } from './browser.ts'
import { fromRepo, orIncomplete, readArguments, REPO, requirePassword, type Print } from './command-line.ts'
import { loadRun, type Manifest } from './manifest.ts'
import { cliObserver, workshopCli } from './observer.ts'
import { EXIT, Incomplete } from './outcome.ts'
import { demoTarget, newFixtureSpace } from './prepare.ts'
import { newFolder, reportLines, requireEmpty } from './report.ts'
import { runJourneys } from './run.ts'
import { seedFixture } from './seed.ts'
import { selfCheck } from './self-check.ts'

const USAGE = 'use: check|seed|observe <manifest>, demo or run <manifest> [--control <manifest>] [--fault accept-unbound] [--headed] [--out <folder>], or self-check'
const OPTIONS = { control: { type: 'string' }, fault: { type: 'string' }, out: { type: 'string' }, headed: { type: 'boolean' } } as const

async function noPlaywright(): Promise<Playwright> {
  throw new Error('not supplied')
}

/**
 * The command line. Only `demo`, `run` and `self-check` need Playwright. Returns an exit code from `EXIT`.
 */
export const main = (
  args: string[], playwright: () => Promise<Playwright> = noPlaywright, print: Print = console.log,
): Promise<number> => orIncomplete('workshop journey', print, async () => {
  const { command, path, options } = readArguments(args, OPTIONS, USAGE)
  if (command === 'self-check') return await selfCheck(playwright, print)
  const fault = FAULTS.find((name) => name === options.fault)
  if (options.fault !== undefined && fault === undefined) throw new Incomplete(`unknown fault; ${USAGE}`)
  let demo
  if (command === 'demo') {
    if (path !== undefined || options.control !== undefined) throw new Incomplete(USAGE)
    if (options.out) requireEmpty(fromRepo(options.out))
    const target = await demoTarget(REPO, 'journey-demo')
    const browser = await playwright()
    playwright = async () => browser
    demo = await newFixtureSpace(target)
    await seedFixture(demo.manifest, demo.run)
  }
  const manifest = demo?.manifest ?? (path === undefined ? undefined : loadRun(fromRepo(path)))
  if (!manifest) throw new Incomplete(`a run manifest is required; ${USAGE}`)
  if (command === 'check') {
    print(`manifest: usable, ${manifest.url}`)
    return EXIT.passed
  }
  const password = demo?.password ?? requirePassword()
  const run = demo?.run ?? workshopCli(manifest, password)
  if (command === 'seed') {
    await seedFixture(manifest, run)
    print('fixture: seeded')
    return EXIT.passed
  }
  if (command === 'observe') {
    print(JSON.stringify(await cliObserver(manifest, run).fixture(), null, 2))
    return EXIT.passed
  }
  if (command !== 'run' && command !== 'demo') throw new Incomplete(USAGE)
  const control = options.control === undefined ? undefined : loadRun(fromRepo(options.control))
  if (control !== undefined) requireSeparate(manifest, control)
  const out = options.out === undefined ? newFolder() : fromRepo(options.out)
  const result = await runJourneys({
    manifest, password, playwright, fault, out, surface: 'workshop', headed: options.headed ?? false,
    observer: cliObserver(manifest, run),
    control: control && cliObserver(control, workshopCli(control, password)),
  })
  for (const line of reportLines(result, out)) print(line)
  return EXIT[result.status]
})

/** The second instance must be another server, or "unaffected" would mean nothing. */
function requireSeparate(manifest: Manifest, control: Manifest): void {
  if (new URL(manifest.url).port === new URL(control.url).port || manifest.worktreeId === control.worktreeId) {
    throw new Incomplete('the second instance needs its own port and worktree')
  }
}
