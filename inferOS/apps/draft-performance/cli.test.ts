import { execFile } from 'node:child_process'
import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readExport } from '../../infra/decision-trace/sinks.ts'
import { inTemporaryFolder } from '../../infra/performance/machine.ts'

const invoke = (...args: string[]) => new Promise<{ code: number | null; output: string }>((resolve) => {
  const child = execFile(process.execPath, args, (_error, stdout, stderr) =>
    resolve({ code: child.exitCode, output: stdout + stderr }))
})
const run = (...args: string[]) => invoke(join(import.meta.dirname, 'cli.ts'), ...args)

it('writes a record and a trace, and compares records by exit code', { timeout: 60_000 }, async () => {
  await inTemporaryFolder(async (folder) => {
    const out = join(folder, 'evidence')
    expect(await run('measure', '--out', out)).toMatchObject({ code: 0 })
    expect(readFileSync(join(out, 'trace.jsonl'), 'utf8')).toContain('"operation":"sqlite/save"')
    const events = readExport(join(out, 'events.jsonl'))
    const retries = events.filter((event) => event.event === 'operation.outcome' && event.retryOf !== null)
    expect(retries).toHaveLength(4)
    for (const retry of retries) {
      expect(events.some((event) => event.correlationId === retry.retryOf && event.reason === 'no_response')).toBe(true)
      expect(retry.counters.writes).toBe(0)
    }
    const record = join(out, 'run.json')
    expect(readFileSync(record, 'utf8')).toContain('measure --profile counts --out')
    const compared = await run('compare', '--candidate', record, '--baseline', record)
    // Equal counts, but this machine is shared and the samples are few.
    expect(compared.code).toBe(2)
    expect(compared.output).toContain('Decision: INCONCLUSIVE')
    expect((await run('compare', '--candidate', record)).output).toContain('no baseline')
    expect(await run('measure', '--out', out)).toMatchObject({ code: 2 })
  })
})

it('could not run with an unknown command, a bad seed or a shared machine for timings', { timeout: 60_000 }, async () => {
  for (const args of [[], ['unknown'], ['load', '--seed', 'x'], ['load', '--tasks', '25'], ['model', '--isolated'], ['measure', '--profile', 'timings', '--out', 'unused']]) {
    expect((await run(...args)).code).toBe(2)
  }
})

it('reports unavailable dependencies as incomplete before starting the selected workload', async () => {
  await inTemporaryFolder(async (folder) => {
    const standalone = join(folder, 'cli.mts')
    copyFileSync(join(import.meta.dirname, 'cli.ts'), standalone)
    expect(await invoke(standalone, 'check')).toMatchObject({ code: 2, output: expect.stringContaining('could not run') })
  })
})

it('makes fake-model evidence repeatable while keeping the default unavailable', { timeout: 30_000 }, async () => {
  expect(await run('model')).toMatchObject({ code: 2, output: expect.stringContaining('no local model is connected') })
  for (const [fixture, code] of [['reference', 0], ['slower', 0], ['other-hardware', 2], ['invalid', 1]] as const) {
    const result = await run('model', '--fixture', fixture)
    expect(result.code).toBe(code)
    expect(result.output).toContain(`model --fixture ${fixture}`)
    expect(result.output).toContain('simulated')
    if (fixture === 'slower') expect(result.output).toContain('OVER, proposed')
  }
})

it('replays the load case and records its reconciliation', { timeout: 30_000 }, async () => {
  await inTemporaryFolder(async (folder) => {
    const out = join(folder, 'load')
    const clean = await run('load', '--seed', '17', '--tasks', '2', '--out', out)
    expect(clean.code).toBe(0)
    expect(clean.output).toContain('Confirmed')
    expect(clean.output).toContain('Recovery batch: drained')
    expect(clean.output).toContain('Machine isolation declared: false')
    expect(readFileSync(join(out, 'run.json'), 'utf8')).toContain('"recoveryDrainMs"')
    const args = ['load', '--seed', '17', '--tasks', '2', '--store', 'memory']
    const wrong = await run(...args, '--mistake', 'new-key-after-lost-answer')
    expect(wrong.code).toBe(1)
    expect(wrong.output).toContain('saved twice')
    const corrected = await run(...args)
    expect(corrected.code).toBe(0)
    expect(corrected.output).toContain('for memory only')
  })
})
