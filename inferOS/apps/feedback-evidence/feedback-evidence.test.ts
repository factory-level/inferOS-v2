import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compare } from './compare.ts'
import { clock, demonstrate, exampleSeries, pair } from './examples.ts'
import { FAST, FULL } from './stages.ts'
import { analyze } from './timing.ts'

describe('supplied reproduction records', () => {
  it('keeps the example aligned with every stage of the current verifier', () => {
    const cli = fileURLToPath(new URL('../../tooling/verify/cli.ts', import.meta.url))
    const listed = execFileSync(process.execPath, [cli, 'list'], { encoding: 'utf8' })
      .trim().split('\n').map(line => line.split(/\s+/))
    expect(listed.filter(([, set]) => set === 'fast').map(([id]) => id)).toEqual(FAST)
    expect(listed.map(([id]) => id)).toEqual(FULL)
  })

  it('normalizes timestamps and file order, retaining every payload byte', () => {
    const input = pair()
    input.b.cold.files.reverse()
    expect(compare(input, clock)).toMatchObject({ verdict: 'consistent', offline: 'matched' })
    const payload = input.b.cold.files.find(file => file.path === 'heading.js')
    if (!payload) throw new Error()
    payload.base64 = Buffer.from('another build').toString('base64')
    expect(compare(input, clock).failed).toEqual(['normalized build outputs differ'])
  })

  it('keeps other manifest fields and requires the independent inventory', () => {
    const input = pair()
    const manifest = input.a.warm.files.find(file => file.path === 'manifest.json')
    if (!manifest) throw new Error()
    const original = Buffer.from(manifest.base64, 'base64').toString()
    manifest.base64 = Buffer.from(original.replace('{', '{"extra":1,')).toString('base64')
    expect(compare(input, clock).offline).toBe('failed')
    manifest.base64 = Buffer.from(original.replace('"sample"', '"different"')).toString('base64')
    expect(compare(input, clock).offline).toBe('incomplete')
    for (const side of [input.a, input.b]) {
      side.cold.files.pop()
      side.warm.files.pop()
    }
    expect(compare(input, clock).offline).toBe('incomplete')
  })

  it('does not infer a valid setup from two identical mistakes or a relabelled copy', () => {
    const input = pair()
    input.a.inputs.base = input.b.inputs.base = 'a'.repeat(40)
    input.a.cleanBefore = input.b.cleanAfter = false
    input.b.run = input.a.run
    input.b.inputs.indexContent = 'd'.repeat(64)
    const result = compare(input, clock)
    expect(result.incomplete).toEqual(expect.arrayContaining([
      'a setup base', 'b setup base', 'b setup indexContent', 'a isolation or clean tree',
      'b isolation or clean tree', 'b checkout identity',
    ]))
    expect(result.verdict).toBe('incomplete')
  })

  it('names missing checks, repeated checks, inconsistent exits and attempted connections', () => {
    const input = pair()
    input.a.warm.stages = input.a.warm.stages.filter(stage => stage.id !== 'invariants')
    input.b.cold.stages.push({ id: 'types', exitCode: 2, status: 'passed', networkAttempts: 1, milliseconds: 1 })
    const result = compare(input, clock)
    expect(result.verdict).toBe('incomplete')
    expect(result.incomplete).toEqual(['a warm invariants missing', 'b cold types unexpected or repeated',
      'b cold types unavailable or inconsistent', 'b cold types network attempted or unobserved'])
  })

  it('names unavailable setup inputs without quoting malformed data', () => {
    const input = pair()
    input.a.inputs.modelFiles = 'sensitive value'
    expect(compare(input, clock).incomplete).toEqual(['a invalid inputs.modelFiles'])
    expect(compare({ ...input, b: null }, clock).incomplete).toContain('b invalid checkout')
    input.profile.inputs.indexEntries = 0
    expect(compare(input, clock).incomplete).toEqual(['invalid setup profile.inputs.indexEntries'])
  })

  it('requires changed input to miss and unchanged input to hit', () => {
    const input = pair()
    input.a.probe.changed.key = input.a.probe.cold.key
    input.b.probe.unchanged.hit = false
    expect(compare(input, clock).failed).toEqual(['a cache invalidation', 'b cache invalidation'])
  })

  it('keeps the offline comparison when the separate advisory cannot support it', () => {
    const input = pair()
    const advisory = input.advisory
    if (!advisory) throw new Error()
    for (const changed of [null, {}, { ...advisory, checkedAt: new Date(clock - 86_400_000).toISOString() },
      { ...advisory, checkedAt: new Date(clock + 1).toISOString() },
      { ...advisory, pins: { ...advisory.pins, acceptedAdvisories: '0'.repeat(64) } },
      { ...advisory, result: { ...advisory.result, status: 'incomplete', exitCode: 1 } }]) {
      expect(compare({ ...input, advisory: changed }, clock)).toMatchObject({ offline: 'matched', verdict: 'incomplete' })
    }
    advisory.result.status = 'failed'
    advisory.result.exitCode = 1
    expect(compare(input, clock).verdict).toBe('failed')
  })
})

describe('feedback demonstration', () => {
  it('detects a syntax error and a planted slowdown, then accepts the repair', () => {
    expect(demonstrate('positive').verdict).toBe('consistent')
    expect(demonstrate('negative')).toMatchObject({ verdict: 'failed',
      feedback: { codeFailure: true, observed: 'TS1109 expression expected' },
      stageChange: { slower: [{ stage: 'types', before: 2000, after: 8000 }] } })
    expect(demonstrate('corrected')).toMatchObject({ verdict: 'consistent', stageChange: { slower: [] } })
    expect(demonstrate('incomplete')).toMatchObject({ verdict: 'incomplete',
      feedback: { codeFailure: false }, stageChange: { missing: ['types'] } })
  })

  it('never pools a short series across clients or cache states', () => {
    const rows = exampleSeries()
    const row = rows.find(item => item.client === 'codex' && item.cache === 'warm' && item.scenario === 'one-file')
    if (!row) throw new Error()
    row.samples.pop()
    row.budget.agreed = true
    const report = analyze(rows)
    expect(report).toHaveLength(16)
    expect(report.filter(item => !item.complete)).toMatchObject([
      { client: 'codex', samples: 19, comparison: 'too few samples' },
    ])
    expect(report).toContainEqual(expect.objectContaining({ client: 'claude', cache: 'warm',
      scenario: 'one-file', median: 10109.5, p95: 10118, comparison: 'not agreed' }))
  })

  it('excludes a refused write, a missing batch, an incomplete full run and a missing stage', () => {
    const rows = exampleSeries()
    for (const row of rows) {
      const first = row.samples[0]?.batches[0]
      if (!first) throw new Error()
      if (row.scenario === 'one-file') first.permission = 'denied'
      if (row.scenario === 'shell') first.results.pop()
      if (row.scenario === 'refactor') first.changedFiles = ['edit', 'edit', 'edit', 'edit']
      if (row.scenario === 'full') first.verifierExit = 2
    }
    const result = analyze(rows)
    expect(result.every(item => 'unanswered' in item && item.unanswered === 1 && item.comparison === 'incomplete')).toBe(true)
    expect(result.filter(item => 'unauthorizedWrites' in item && item.unauthorizedWrites === 1)).toHaveLength(4)
  })

  it('looks at every refactor batch and distinguishes a code failure from a crash with the same exit', () => {
    const rows = exampleSeries()
    const row = rows.find(item => item.scenario === 'refactor')
    const first = row?.samples[0]?.batches[0]
    if (!row || !first) throw new Error()
    const next = structuredClone(first)
    first.changedFiles = ['title']
    next.changedFiles = ['edit', 'export', 'display']
    row.samples[0]?.batches.push(next)
    next.verifierExit = 1
    next.results[0] = { id: 'types', status: 'failed', exitCode: 1 }
    expect(analyze([row])).toContainEqual(expect.objectContaining({ samples: 20, violations: 1 }))
    next.results[0].status = 'incomplete'
    expect(analyze([row])).toContainEqual(expect.objectContaining({ samples: 19, violations: 0, unanswered: 1 }))
    expect(analyze([row, row]).every(item => !item.complete)).toBe(true)
  })

  it('needs a shell event for shell edits and independent attempts in each series', () => {
    const rows = exampleSeries()
    const shell = rows.find(item => item.scenario === 'shell')
    const first = shell?.samples[0]?.batches[0]
    if (!shell || !first || !shell.samples[1]) throw new Error()
    first.tool = 'edit'
    expect(analyze([shell])).toContainEqual(expect.objectContaining({ samples: 19, unanswered: 1 }))
    first.tool = 'shell'
    shell.samples[1].attempt = 1
    expect(analyze([shell])).toContainEqual(expect.objectContaining({ complete: false, reason: 'repeated attempt' }))
  })
})
