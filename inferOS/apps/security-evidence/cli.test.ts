import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { DETAIL, REVISION, writeScan, type ScanOptions } from '../../infra/static-analysis/fixtures.ts'

vi.setConfig({ testTimeout: 30_000 })

const root = join(import.meta.dirname, '../../..')
const pin: unknown = JSON.parse(readFileSync(join(root, 'inferOS/upstream.json'), 'utf8'))
const { commit: baseline } = z.object({ commit: z.string() }).parse(pin)

const scans: { remove(): void }[] = []
afterAll(() => scans.forEach((scan) => scan.remove()))

const run = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['inferOS/apps/security-evidence/cli.ts', ...args], { cwd: root, encoding: 'utf8' })
  return { status, stdout, stderr }
}
function read(options: ScanOptions, revision = REVISION) {
  const scan = writeScan({ baseline, scannedAt: new Date(Date.now() - 60_000).toISOString(), ...options })
  scans.push(scan)
  return run(
    'read', '--input', join(scan.root, 'scan'), '--policy', join(scan.root, 'policy'), '--revision', revision, '--trigger', 'push',
    '--run', 'https://example.invalid/run', '--details', 'https://example.invalid/restricted',
  )
}

it('reads saved reports for the named revision and exits as every other check does', () => {
  const clean = read({})
  expect(clean.status).toBe(0)
  expect(clean.stdout).toContain('## Static analysis: pass')
  const blocked = read({ findings: 1 })
  expect(blocked.status).toBe(1)
  expect(blocked.stdout).toContain('## Static analysis: FAIL')
  expect(blocked.stdout + blocked.stderr).not.toContain(DETAIL)
  const foreign = read({}, '2'.repeat(40))
  expect(foreign.status).toBe(2)
  expect(foreign.stdout).toContain('a report is for another revision')
})

it.each([[], ['other'], ['reports', 'extra'], ['read'], ['read', '--revision', 'HEAD']])('exits 2 for %j', (...args) => {
  const result = run(...args)
  expect(result.status).toBe(2)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('could not run')
})
