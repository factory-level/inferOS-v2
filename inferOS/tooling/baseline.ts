#!/usr/bin/env node
// Runs upstream's CI stages in a clean environment and records or compares the results.
// Exits 0 when they match, 1 on any regression and 2 when a check could not run.
// See inferOS/docs/local-development.md.

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compareInventories, parseInventory, parseTestLog, type Inventory, type StageResult, type TaskResult, type TestTask } from './inventory.ts'
import { readList, readRecord, readString } from './read-json.ts'

const { values: options } = parseArgs({
  options: {
    checkout: { type: 'string', default: '.' },
    compare: { type: 'string' },
    offline: { type: 'boolean', default: false },
    package: { type: 'string', multiple: true, default: [] },
    out: { type: 'string' },
  },
})

const COULD_NOT_RUN = 2

type Command = [program: string, ...args: string[]]
type Stage = { name: string; command: Command }

const checkout = resolve(options.checkout)
const out = options.out ? resolve(options.out) : mkdtempSync(join(tmpdir(), 'inferos-baseline-run-'))
/** With `--package`, only those packages' tests run and only they are compared. */
const partial = options.package.length > 0
const launcher: Command = ['node', 'scripts/vp/run.ts', '--fail-if-no-match', '--no-cache']
const INSTALL: Stage = { name: 'install', command: ['pnpm', 'install', '--frozen-lockfile'] }
const CHROMIUM: Stage = {
  name: 'chromium',
  command: ['pnpm', '--filter', '@gadgets/workshop-frontend', 'exec', 'playwright', 'install', 'chromium'],
}
/** Stages in one group write to different files, so they run together. Groups run in order. */
const GROUPS: Stage[][] = partial ? [] : [
  [
    { name: 'lint', command: ['pnpm', 'lint:check'] },
    { name: 'script-types', command: ['pnpm', 'types:scripts'] },
    { name: 'configs', command: ['pnpm', 'configs:check'] },
    { name: 'build', command: [...launcher, '--log', 'labeled', '--filter=!cloudflare-os', 'build'] },
  ],
  [{ name: 'release-build', command: ['node', 'scripts/release/build-release.ts', '--out', join(out, 'release')] }],
]

/** One leg of the test matrix in upstream's ci.yml. */
type TestGroup = { name: string; filters: string[]; task: string; workers: number }

const OWN_LEG = ['workshop-backend', 'workshop-frontend', 'integration-tests', 'google-gatekeeper'].map((name) => `@gadgets/${name}`)
/**
 * CI gives each leg its own machine. Here they run one after another: together they slow each other
 * past upstream's 60-second limit on silence, which kills healthy suites.
 */
const TEST_GROUPS: TestGroup[] = [
  { name: 'test-workshop-backend', filters: ['@gadgets/workshop-backend'], task: 'test', workers: 3 },
  { name: 'test-workshop-frontend', filters: ['@gadgets/workshop-frontend'], task: 'test', workers: 3 },
  { name: 'test-integration-tests', filters: ['@gadgets/integration-tests'], task: 'test', workers: 3 },
  { name: 'test-google-gatekeeper', filters: ['@gadgets/google-gatekeeper'], task: 'test:unit', workers: 3 },
  { name: 'test-google-gatekeeper-browser', filters: ['@gadgets/google-gatekeeper'], task: 'test:browser', workers: 3 },
  { name: 'test-other-packages', filters: ['cloudflare-os', ...OWN_LEG].map((name) => `!${name}`), task: 'test', workers: 2 },
]

const home = mkdtempSync(join(tmpdir(), 'inferos-baseline-'))
const env = cleanEnvironment(home)
mkdirSync(out, { recursive: true })
try {
  process.exitCode = await main()
} catch (error) {
  console.error(error)
  process.exitCode = COULD_NOT_RUN
} finally {
  rmSync(home, { recursive: true, force: true })
}

async function main(): Promise<number> {
  // Read first, so a bad file fails now and not after a full run.
  const baseline = options.compare === undefined ? undefined : parseInventory(readFileSync(options.compare, 'utf8'))
  if (existsSync(join(checkout, '.dev.vars'))) throw new Error('Move .dev.vars away first: a baseline runs without local settings.')
  const results: StageResult[] = []
  // Dependencies come from the network, so only the stages after this one can run offline.
  for (const stage of [INSTALL, CHROMIUM]) results.push(await run(stage, false))
  const ready = results.every(({ status }) => status === 'passed')
  for (const group of GROUPS) {
    results.push(...await Promise.all(group.map(async (stage) => ready ? run(stage, options.offline) : notRun(stage))))
  }

  const tests: Record<string, TaskResult> = {}
  for (const group of testGroups()) {
    if (!ready) {
      results.push(notRun(testStage(group)))
      continue
    }
    const { stage, tasks } = await runTests(group)
    results.push(stage)
    // Legs can share a dependency, such as the scripts' own tests. A failure in any of them counts.
    for (const [name, result] of Object.entries(tasks)) if (tests[name]?.status !== 'failed') tests[name] = result
  }

  const inventory: Inventory = {
    revision: capture(['git', 'rev-parse', 'HEAD']).trim(),
    tools: { node: process.version, pnpm: capture(['pnpm', '--version']).trim() },
    stages: results,
    tests,
  }
  writeFileSync(join(out, 'inventory.json'), `${JSON.stringify(inventory, null, 2)}\n`)
  console.log(`\nInventory: ${join(out, 'inventory.json')}`)

  const unfinished = !ready || Object.values(tests).some(({ status }) => status === 'incomplete')
  if (!baseline) return unfinished ? COULD_NOT_RUN : 0
  const { regressions, notes } = compareInventories(partial ? only(baseline, inventory) : baseline, inventory)
  for (const note of notes) console.log(`note: ${note}`)
  for (const regression of regressions) console.error(`REGRESSION: ${regression}`)
  const scope = partial ? `${options.package.join(', ')} only` : 'every stage and test'
  console.log(`${regressions.length === 0 ? 'Matches the baseline' : `${regressions.length} differences from the baseline`} (${scope}).`)
  if (unfinished) return COULD_NOT_RUN
  return regressions.length === 0 ? 0 : 1
}

/** The part of a full baseline that a `--package` run repeats, with the test tasks it depends on. */
function only(full: Inventory, current: Inventory): Inventory {
  return {
    ...full,
    stages: full.stages.filter(({ name }) => current.stages.some((stage) => stage.name === name)),
    tests: Object.fromEntries(Object.entries(full.tests)
      .filter(([task]) => task in current.tests || options.package.includes(splitTask(task).packageName))),
  }
}

function splitTask(name: string): { packageName: string; task: string } {
  const at = name.indexOf('#')
  return { packageName: name.slice(0, at), task: name.slice(at + 1) }
}

/** The legs to run: all of them, or those that hold the `--package` packages. */
function testGroups(): TestGroup[] {
  if (!partial) return TEST_GROUPS
  const rest = options.package.filter((name) => !OWN_LEG.includes(name))
  return TEST_GROUPS.flatMap((group) => {
    if (group.name === 'test-other-packages') return rest.length > 0 ? [{ ...group, filters: rest }] : []
    return group.filters.some((name) => options.package.includes(name)) ? [group] : []
  })
}

function testStage({ name, filters, task, workers }: TestGroup): Stage {
  return {
    name,
    command: ['env', `VITEST_MAX_WORKERS=${workers}`, ...launcher, '--log', 'labeled', '-v', ...filters.map((filter) => `--filter=${filter}`), task],
  }
}

/**
 * Runs one leg. The launcher stops at the first failure, so interrupted tasks are run again without
 * the failed ones until each has a result or a round adds none.
 */
async function runTests(group: TestGroup): Promise<{ stage: StageResult; tasks: Record<string, TaskResult> }> {
  const expected = testTasks(group)
  const first = testStage(group)
  const stage = await run(first, options.offline)
  const tasks = parseTestLog(readLog(first), expected)
  for (let round = 2; ; round++) {
    const rest = expected.filter(({ name }) => tasks[name]?.status === 'incomplete')
    const [next] = rest
    if (!next) break
    const { task } = splitTask(next.name)
    const filters = rest.filter(({ name }) => name.endsWith(`#${task}`)).map(({ name }) => splitTask(name).packageName)
    const again = testStage({ ...group, name: `${group.name}-${round}`, filters, task })
    stage.seconds += (await run(again, options.offline)).seconds
    const finished = Object.entries(parseTestLog(readLog(again), rest)).filter(([, { status }]) => status !== 'incomplete')
    if (finished.length === 0) break
    Object.assign(tasks, Object.fromEntries(finished))
  }
  return { stage, tasks }
}

function readLog({ name }: Stage): string {
  return readFileSync(join(out, `${name}.log`), 'utf8')
}

/** Only these variables reach a stage, and `HOME` is empty, so no login or API key can be used. */
function cleanEnvironment(directory: string): NodeJS.ProcessEnv {
  const bin = join(directory, 'bin')
  const cache = join(directory, '.cache')
  mkdirSync(bin)
  mkdirSync(cache)
  // Kept between runs, and apart from the user's own cache, from which Playwright removes browsers
  // that no installed version asks for.
  const browsers = join(tmpdir(), 'inferos-baseline-browsers')
  mkdirSync(browsers, { recursive: true })
  symlinkSync(browsers, join(cache, 'ms-playwright'))
  const node = dirname(process.execPath)
  // Corepack gives every machine the pnpm named in package.json, whatever is on its own PATH.
  execFileSync(join(node, 'corepack'), ['enable', '--install-directory', bin, 'pnpm'])
  const store = execFileSync('pnpm', ['store', 'path'], { cwd: checkout, encoding: 'utf8' }).trim()
  return {
    HOME: directory,
    PATH: [bin, node, '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    LANG: 'C.UTF-8',
    NO_COLOR: '1',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    pnpm_config_store_dir: dirname(store),
    FAST_CHECK_SEED: '1',
    // What upstream's CI machines run at once. The default grows with the machine.
    VP_RUN_CONCURRENCY_LIMIT: '4',
  }
}

function notRun(stage: Stage): StageResult {
  return { name: stage.name, command: display(stage), status: 'not-run', seconds: 0 }
}

function display({ command }: Stage): string {
  return command.join(' ').replace(out, '<out>')
}

function capture([command, ...args]: Command): string {
  return execFileSync(command, args, { cwd: checkout, env, encoding: 'utf8', maxBuffer: 1 << 28 })
}

function run(stage: Stage, offline: boolean): Promise<StageResult> {
  const [command, ...args]: Command = offline
    // A network namespace with only loopback: local servers work and nothing else is reachable.
    ? ['unshare', '-Un', '--map-current-user', '--keep-caps', 'sh', '-c', 'ip link set lo up && exec "$@"', 'sh', ...stage.command]
    : stage.command
  const started = Date.now()
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: checkout, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', fail)
    child.on('close', (code) => {
      writeFileSync(join(out, `${stage.name}.log`), Buffer.concat(chunks))
      const result: StageResult = {
        name: stage.name,
        command: display(stage),
        status: code === 0 ? 'passed' : 'failed',
        seconds: Math.round((Date.now() - started) / 1000),
      }
      console.log(`${result.status.padEnd(7)} ${stage.name} (${result.seconds}s)`)
      done(result)
    })
  })
}

/** Every test task a leg plans to run, named as the log labels them. */
function testTasks(group: TestGroup): TestTask[] {
  const plan = capture([...launcher, '--dry-run', '--json', ...group.filters.map((filter) => `--filter=${filter}`), group.task])
  const json: unknown = JSON.parse(plan.slice(plan.indexOf('{"$schema"')))
  return Object.values(readRecord(readRecord(json, 'plan')['plan'], 'plan tasks')).flatMap((item) => {
    const task = readRecord(item, 'plan task')
    const name = readString(task['name'], 'task name')
    const steps = task['steps'] === undefined ? 0 : readList(task['steps'], `${name} steps`).length
    if (!name.startsWith('test') || steps === 0) return []
    const file = join(readString(task['package'], `${name} package`), 'package.json')
    const manifest: unknown = JSON.parse(readFileSync(join(checkout, file), 'utf8'))
    return [{ name: `${readString(readRecord(manifest, file)['name'], `${file} name`)}#${name}`, steps }]
  })
}
