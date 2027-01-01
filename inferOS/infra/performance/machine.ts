import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, statfsSync } from 'node:fs'
import { cpus, loadavg, platform, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import type { Facts, RunRecord } from '../../libs/performance-budget/index.ts'

const ROOT = join(import.meta.dirname, '../../..')
/** What can change the result of a run. Notes cannot. */
const MEASURED = ['inferOS/apps', 'inferOS/infra', 'inferOS/domains', 'inferOS/libs', 'pnpm-lock.yaml']

/** Two runs are comparable only when all of this is equal. It holds no host or user name. */
export function profileMachine(): Facts {
  const processors = cpus()
  return {
    cpu: processors[0]?.model ?? 'unknown', cpus: processors.length, memoryGiB: Math.round(totalmem() / 2 ** 30),
    platform: platform(), kernel: release(), node: process.version, sqlite: process.versions['sqlite'] ?? 'unknown',
    temporaryFileSystem: `0x${statfsSync(tmpdir()).type.toString(16)}`,
  }
}

/** The one-minute load average as a share of the processors. Always 0 on Windows. */
export const readLoadPerCpu = (): number => (loadavg()[0] ?? 0) / Math.max(1, cpus().length)

export function readRevision(): RunRecord['revision'] {
  const ask = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', ROOT, ...args], { encoding: 'utf8' }).trim()
  return { commit: ask('rev-parse', 'HEAD'), clean: ask('status', '--porcelain', '--', ...MEASURED) === '' }
}

/** Runs `work` in a folder that is gone afterwards, whatever happened. */
export async function inTemporaryFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), 'inferos-performance-'))
  try {
    return await work(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

type Given = Omit<RunRecord, 'schema' | 'revision' | 'startedAt' | 'elapsedMs' | 'machine' | 'conditions'>

/**
 * Starts the record of a run: call the result with what was measured, right afterwards. Made-up times
 * belong to a made-up machine, which nothing can disturb.
 */
export function startRecord(isolated: boolean): (given: Given, simulatedMachine?: Facts) => RunRecord {
  const initial = readRevision()
  const startedAt = new Date()
  const loadPerCpuBefore = readLoadPerCpu()
  return (given, simulatedMachine = { simulated: true }) => {
    const real = given.evidence !== 'simulated'
    const after = readRevision()
    const changed = after.commit !== initial.commit || after.clean !== initial.clean
    return {
      ...given, schema: 'performance-run/v1', revision: initial,
      reason: given.reason ?? (changed ? 'checkout changed during the run' : null),
      startedAt: startedAt.toISOString(), elapsedMs: Math.max(0, Date.now() - startedAt.getTime()),
      machine: real ? profileMachine() : simulatedMachine,
      conditions: real
        ? { isolated, loadPerCpuBefore, loadPerCpuAfter: readLoadPerCpu() }
        : { isolated: false, loadPerCpuBefore: 0, loadPerCpuAfter: 0 },
    }
  }
}
