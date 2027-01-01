/** Replays every fixture twice in clean processes, and every regression with and without its fault. */
import { execFile } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { findDivergence } from '../../libs/replay/index.ts'
import { audit, formatProblem } from './audit.ts'
import { readFixture } from './fixture.ts'
import { describeDivergence, readRegression } from './regression.ts'
import { replay, STORES, type StoreName } from './run.ts'

export interface Result {
  name: string
  /** Empty when it passed. */
  problems: string[]
}

/** What `run` prints in a new process. `zone` differs between runs, because it must not matter. */
async function runClean(path: string, store: StoreName, zone: string): Promise<string[]> {
  const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'cli.ts'), 'run', path, '--store', store], {
    env: { ...process.env, TZ: zone }, timeout: 30_000,
  })
  return stdout.split('\n')
}

async function checkFixture(file: string, path: string, store: StoreName): Promise<Result> {
  const fixture = readFixture(path)
  const problems = audit(fixture, await replay(fixture, { store })).map(formatProblem)
  // A run that breaks a rule exits with 1, so there is nothing to compare.
  if (problems.length === 0) {
    const [first, second] = await Promise.all([runClean(path, store, 'UTC'), runClean(path, store, 'Asia/Tokyo')])
    const difference = findDivergence(first, second)
    if (difference) problems.push(`two clean runs differ from line ${difference.index + 1}`)
  }
  return { name: `${file} on ${store}`, problems }
}

/** Throws when there is nothing to check, which is not a pass. */
export async function checkAll(root = import.meta.dirname): Promise<Result[]> {
  const [fixtures = [], regressions = []] = ['fixtures', 'regressions'].map((folder) =>
    readdirSync(join(root, folder)).toSorted().map((file) => `${folder}/${file}`))
  if (fixtures.length === 0 || regressions.length === 0) throw new Error('there are no fixtures or no regressions')
  const results: Result[] = []
  for (const file of fixtures) {
    const path = join(root, file)
    results.push(...await Promise.all(STORES.map((store) => checkFixture(file, path, store))))
  }
  for (const file of regressions) {
    const { foundOn, firstDivergence, fixture } = readRegression(join(root, file))
    const problems = audit(fixture, await replay(fixture)).map(formatProblem)
    const now = await describeDivergence(fixture, foundOn)
    if (now !== firstDivergence) problems.push(`${foundOn} is no longer noticed in the same place: ${now}`)
    results.push({ name: file, problems })
  }
  return results
}
