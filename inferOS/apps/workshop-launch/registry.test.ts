import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openRegistry, type RunRecord } from './registry.ts'

it('lets startup finish during a stale claim probe without losing its port or registering a second owner', () => {
  const folder = mkdtempSync(join(tmpdir(), 'registry-race-'))
  try {
    using starter = openRegistry(folder)
    using contender = openRegistry(folder)
    const run: RunRecord = {
      worktree: '/fixture', worktreeId: 'one', owner: 'trial', runId: randomUUID(),
      candidateCommit: '0'.repeat(40), clean: true, mode: 'built', ports: { workshop: 8891, backend: 8891 },
      bootId: 'boot', pidNamespace: 'fixture', launcher: { pid: 8, startTime: '1' }, servers: [],
      startedAt: '2027-01-01T00:00:00Z', readyAt: null,
    }
    expect(starter.reserve(run, () => false)).toBe('reserved')
    const ready = { ...run, readyAt: '2027-01-01T00:00:01Z', servers: [{ pid: 9, startTime: '2' }] }
    const other = { ...run, runId: randomUUID(), worktreeId: 'two' }
    const result = contender.reserve(other, () => {
      expect(starter.update(ready)).toBe(true)
      return true
    })
    expect(result).toEqual({ taken: 8891 })
    expect(contender.list()).toEqual([ready])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
