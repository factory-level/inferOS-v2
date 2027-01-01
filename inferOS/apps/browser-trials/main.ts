import { mkdirSync, readFileSync } from 'node:fs'
import { ROLES } from '../trial-replay/contract.ts'
import { FAULTS, type Playwright } from '../workshop-journey/browser.ts'
import { fromRepo, orIncomplete, readArguments, REPO, requirePassword, type Print } from '../workshop-journey/command-line.ts'
import { EXIT, Incomplete, parseJson } from '../workshop-journey/outcome.ts'
import { demoTarget } from '../workshop-journey/prepare.ts'
import { newFolder, requireEmpty } from '../workshop-journey/report.ts'
import { freshPool, loadPool, type Pool } from './attempts.ts'
import { infoSchema, type FaultName, type TrialCase } from './contract.ts'
import { workshopDriver, type Driver } from './driver.ts'
import { investigate, printReplay, showReplay } from './investigate.ts'
import { compareCase, objectionsTo, openCase, replayCase } from './reduce.ts'
import { selfCheck } from './self-check.ts'
import { defaultTrials } from './trials.ts'

const SOURCE = '--fresh|--attempts <folder>'
const USAGE = `use: run ${SOURCE}, replay <case> --digest <digest> ${SOURCE}, `
  + `compare <case> --digest <digest> --revision <commit> ${SOURCE}, or self-check`
const text = { type: 'string' } as const
const OPTIONS = {
  attempts: text, fresh: { type: 'boolean' }, digest: text, revision: text, fault: text, out: text, workers: text, seed: text,
  cancel: text, reduce: text, 'case-id': text, 'slack-thread': text, headed: { type: 'boolean' },
} as const
/** More than the default seeds ever need. */
const MOST_SHRINK_RUNS = 20

const parse = (args: string[]) => readArguments(args, OPTIONS, USAGE)
type Options = ReturnType<typeof parse>['options']
interface Setup { options: Options; pool: Pool; driver: Driver; fault: FaultName; print: Print }

// Anything but our own message could quote a path, an argument or a typed value.
const describe = (error: unknown) => error instanceof Incomplete ? error.message : 'the arguments, files or dependencies are not usable'

/** The command line, described in docs/browser-trials.md. Returns an exit code from `EXIT`. */
export const main = (args: string[], playwright: () => Promise<Playwright>, print: Print = console.log): Promise<number> =>
  orIncomplete('browser trials', print, async () => {
    const { command, path, options } = parse(args)
    if (command === 'self-check' && path === undefined) return selfCheck(playwright, print)
    const setup: Setup = {
      options, print, fault: faultNamed(options.fault), driver: workshopDriver(playwright, { headed: options.headed ?? false }),
      pool: await openPool(options, playwright),
    }
    if (command === 'run' && path === undefined) return runTrials(setup)
    if (command === 'replay' && path !== undefined) return replay(setup, path)
    if (command === 'compare' && path !== undefined) return compare(setup, path)
    throw new Incomplete(USAGE)
  }, describe)

async function openPool({ fresh, attempts }: Options, playwright: () => Promise<Playwright>): Promise<Pool> {
  if (fresh && attempts === undefined) {
    const target = await demoTarget(REPO, 'journey-demo')
    // Checked before the first account is made.
    await playwright().catch(() => { throw new Incomplete('Playwright could not be loaded; use the documented command') })
    return freshPool(target)
  }
  if (fresh || attempts === undefined) throw new Incomplete(USAGE)
  return loadPool(fromRepo(attempts), requirePassword())
}

async function runTrials({ options, pool, driver, fault, print }: Setup): Promise<number> {
  const info = infoSchema.safeParse({
    caseId: options['case-id'] ?? 'local', linearId: 'FAC-569', slackThread: options['slack-thread'] ?? null, agentUnderTest: null,
  })
  if (!info.success) throw new Incomplete('the case ID or Slack thread has the wrong form')
  const trials = defaultTrials(wholeNumber(options.seed, 1))
  const left = pool.left('candidate')
  if (left < trials.length) throw new Incomplete(`five trials need ${trials.length} candidate manifests, and there are ${left}`)
  const choices = { workers: wholeNumber(options.workers, 2), cancel: roleNamed(options.cancel), reduce: roleNamed(options.reduce) ?? 'explorer' }
  const out = options.out === undefined ? newFolder() : fromRepo(options.out)
  requireEmpty(out)
  mkdirSync(out, { recursive: true })
  const { code } = await investigate({
    ...choices, info: info.data, surface: 'workshop', provision: pool.provision, driver, fault, trials, out, print,
    // Two are kept for the proof.
    shrinkRuns: () => Math.min(MOST_SHRINK_RUNS, pool.left('candidate') - 2),
  })
  return code
}

async function replay({ options, pool, driver, fault, print }: Setup, path: string): Promise<number> {
  const source = openFrozen(path, options.digest)
  // A planted fault is never switched on by a file alone.
  if (fault !== source.simulatedFault) throw new Incomplete(`this case was recorded with the fault ${source.simulatedFault}; pass the same --fault`)
  return showReplay(source, await replayCase(source, { provision: pool.provision, driver }), print)
}

async function compare({ options: { digest, revision }, pool, driver, fault, print }: Setup, path: string): Promise<number> {
  if (digest === undefined || revision === undefined || fault !== 'none') throw new Incomplete(USAGE)
  const comparison = await compareCase(openFrozen(path, digest), { provision: pool.provision, driver })
  printReplay(comparison.replay, print)
  const objections = objectionsTo(comparison, { digest, commit: revision, seen: new Set() })
  print(`comparison, not a reproduction: ${objections.length === 0 ? 'passed' : objections.join(', ')}`)
  if (objections.length === 0) return EXIT.passed
  return comparison.replay.status === 'failed' ? EXIT.failed : EXIT.incomplete
}

function openFrozen(path: string, digest: string | undefined): TrialCase {
  if (digest === undefined) throw new Incomplete(USAGE)
  const source = parseJson(readFileSync(fromRepo(path), 'utf8'), 'case')
  let found: TrialCase
  try {
    found = openCase(source, digest)
  } catch {
    throw new Incomplete('the case is not the one that was frozen, or its fixture or assertions have changed')
  }
  if (found.surface !== 'workshop') throw new Incomplete('this case was recorded on stand-in pages, not on a Workshop')
  return found
}

function faultNamed(text: string | undefined): FaultName {
  const fault = FAULTS.find((name) => name === text)
  if (text !== undefined && fault === undefined) throw new Incomplete('unknown fault')
  return fault ?? 'none'
}

function wholeNumber(text: string | undefined, otherwise: number): number {
  if (text === undefined) return otherwise
  if (!/^\d{1,6}$/.test(text)) throw new Incomplete('--seed and --workers take whole numbers')
  return Number(text)
}

function roleNamed(text: string | undefined) {
  const role = ROLES.find((name) => name === text)
  if (text !== undefined && role === undefined) throw new Incomplete(`the roles are ${ROLES.join(', ')}`)
  return role
}
