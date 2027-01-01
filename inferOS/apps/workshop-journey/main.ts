import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { FAULTS, type Playwright } from './browser.ts'
import { loadRun, type Manifest } from './manifest.ts'
import { cliObserver, PASSWORD_VARIABLE, workshopCli } from './observer.ts'
import { describeError, EXIT, Incomplete } from './outcome.ts'
import { demoTarget, newFixtureSpace } from './prepare.ts'
import { newFolder, reportLines } from './report.ts'
import { runJourneys } from './run.ts'
import { seedFixture } from './seed.ts'
import { selfCheck } from './self-check.ts'

const USAGE = 'use: check|seed|observe <manifest>, demo or run <manifest> [--control <manifest>] [--fault accept-unbound] [--headed] [--out <folder>], or self-check'
/** `pnpm exec` changes folder, so relative paths start at the repository root. */
const REPO = join(import.meta.dirname, '../../..')
async function noPlaywright(): Promise<Playwright> {
  throw new Error('not supplied')
}

/**
 * The command line. Only `demo`, `run` and `self-check` need Playwright. Returns an exit code from `EXIT`.
 */
export async function main(
  args: string[], playwright: () => Promise<Playwright> = noPlaywright, print: (line: string) => void = console.log,
): Promise<number> {
  try {
    const { command, path, options } = readArguments(args)
    if (command === 'self-check') return await selfCheck(playwright, print)
    const fault = FAULTS.find((name) => name === options.fault)
    if (options.fault !== undefined && fault === undefined) throw new Incomplete(`unknown fault; ${USAGE}`)
    let demo
    if (command === 'demo') {
      if (path !== undefined || options.control !== undefined) throw new Incomplete(USAGE)
      const dir = options.out && resolve(REPO, options.out)
      if (dir && existsSync(dir) && readdirSync(dir).length > 0) throw new Incomplete('the evidence folder is not empty')
      const target = await demoTarget(REPO, 'journey-demo')
      const browser = await playwright()
      playwright = async () => browser
      demo = await newFixtureSpace(target)
      await seedFixture(demo.manifest, demo.run)
    }
    const manifest = demo?.manifest ?? (path === undefined ? undefined : loadRun(resolve(REPO, path)))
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
    const control = options.control === undefined ? undefined : loadRun(resolve(REPO, options.control))
    if (control !== undefined) requireSeparate(manifest, control)
    const out = options.out === undefined ? newFolder() : resolve(REPO, options.out)
    const result = await runJourneys({
      manifest, password, playwright, fault, out, surface: 'workshop', headed: options.headed ?? false,
      observer: cliObserver(manifest, run),
      // The launcher checked that the worktree was clean when it started this server. Ask again that it is the same one.
      confirmBuild: demo && (async () => {
        const now = await demoTarget(REPO, 'journey-demo')
        return now.runId === manifest.runId && now.candidateCommit === manifest.candidateCommit
      }),
      control: control && cliObserver(control, workshopCli(control, password)),
    })
    for (const line of reportLines(result, out)) print(line)
    return EXIT[result.status]
  } catch (error) {
    print(`workshop journey: incomplete: ${error instanceof Incomplete ? error.message : describeError(error)}`)
    return EXIT.incomplete
  }
}

function readArguments(args: string[]) {
  try {
    const { values, positionals: [command, path, ...rest] } = parseArgs({
      args, allowPositionals: true,
      options: { control: { type: 'string' }, fault: { type: 'string' }, out: { type: 'string' }, headed: { type: 'boolean' } },
    })
    if (rest.length === 0) return { command, path, options: values }
  } catch { /* The parser's message can quote an argument. */ }
  throw new Incomplete(USAGE)
}

function requirePassword(): string {
  const password = process.env[PASSWORD_VARIABLE]
  if (password === undefined || password.length < 8) {
    throw new Incomplete(`set ${PASSWORD_VARIABLE} to the throwaway password of the synthetic user`)
  }
  return password
}

/** The second instance must be another server, or "unaffected" would mean nothing. */
function requireSeparate(manifest: Manifest, control: Manifest): void {
  if (new URL(manifest.url).port === new URL(control.url).port || manifest.worktreeId === control.worktreeId) {
    throw new Incomplete('the second instance needs its own port and worktree')
  }
}
