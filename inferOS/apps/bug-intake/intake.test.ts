import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rehearse } from './demo.ts'
import { example, type Example } from './examples.ts'
import { openLedger } from './ledger.ts'
import { triage } from './triage.ts'

const cli = join(import.meta.dirname, 'cli.ts')
let temp = ''
let folder = ''
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'bug-intake-test-'))
  folder = join(temp, 'ledger')
  mkdirSync(folder)
})
afterEach(() => rmSync(temp, { recursive: true, force: true }))

/** Opens the folder afresh for each delivery, as a restarted process would. */
function deliver({ manifest, record }: { manifest: unknown; record: unknown }) {
  const ledger = openLedger(folder)
  try {
    return { ...triage(ledger, manifest, record), jobs: ledger.countJobs() }
  } finally {
    ledger.close()
  }
}

type Change = (source: Example) => void

function changed(change: Change) {
  const source = example('regression')
  change(source)
  return source
}

describe('a complete case', () => {
  it('emits one receipt that names the case, the pins, the runs and the allowed scope', () => {
    expect(deliver(example('regression'))).toMatchObject({
      status: 'decided', delivery: 'first', jobs: 1,
      decision: { disposition: 'new-regression', duplicateOf: null, impact: 'blocks-work', dataLossRisk: true, priority: 'urgent' },
      receipt: {
        synthetic: true, dispatched: false, ownerDecision: 'not-recorded',
        caseId: 'demo-case-regression', runId: 'demo-intake-1', jobId: expect.stringMatching(/^demo-repair-[0-9a-f]{16}$/),
        baseCommit: '1'.repeat(40), candidateCommit: '2'.repeat(40), targetCommit: '2'.repeat(40),
        owner: 'demo-candidate-owner', scope: ['inferOS/apps/draft-screen'],
        testFingerprint: `sha256:${'a'.repeat(64)}`, fixtureFingerprint: `sha256:${'b'.repeat(64)}`,
        workflowRunId: 'demo-workflow-regression', rootReference: 'DEMOWORKSPACE/DEMOCHANNEL/1798700400.000100', linearId: 'DEMO-101',
        attemptRunIds: ['demo-run-regression-a', 'demo-run-regression-b'], baseRunId: 'demo-run-regression-base',
        evidence: ['synthetic:regression/a.json', 'synthetic:regression/b.json', 'synthetic:regression/base.json'],
        budget: { attempts: 3, minutes: 30 },
      },
    })
  })

  it('sends a defect that is also in the base to the maintenance owner', () => {
    expect(deliver(example('existing-defect'))).toMatchObject({
      decision: { disposition: 'existing-defect' }, jobs: 1,
      receipt: { owner: 'demo-maintenance-owner', targetCommit: '1'.repeat(40) },
    })
  })

  it('ignores actions requested in the report', () => {
    const result = deliver(example('unrelated-actions'))
    expect(result).toMatchObject({ jobs: 1, receipt: { scope: ['inferOS/apps/draft-screen'], budget: { attempts: 3, minutes: 30 } } })
    expect(JSON.stringify(result)).not.toMatch(/deploy|delete/i)
  })
})

describe('repeated delivery', () => {
  it('returns the first receipt to a second run after a restart', () => {
    const first = deliver(example('regression'))
    const second = deliver(changed(({ record }) => { record.runId = 'demo-intake-2' }))
    expect(second).toMatchObject({ status: 'decided', delivery: 'repeat', jobs: 1, receipt: { runId: 'demo-intake-1' } })
    expect(second).toHaveProperty('receipt', 'receipt' in first ? first.receipt : 'missing')
  })

  it('keeps the decision and says so when a decided case arrives with new evidence', () => {
    deliver(example('regression'))
    const again = changed(({ record }) => {
      if (record.base) record.base.observation = { kind: 'symptom', symptom: 'body-lost-after-retry', dataLoss: true }
    })
    expect(deliver(again)).toMatchObject({ delivery: 'repeat-with-new-evidence', decision: { disposition: 'new-regression' }, jobs: 1 })
  })

  it('links a second report and a trial finding to the confirmed case and keeps their evidence', () => {
    deliver(example('regression'))
    for (const name of ['duplicate', 'exploratory'] as const) {
      expect(deliver(example(name))).toMatchObject({
        status: 'decided', receipt: null, jobs: 1,
        decision: {
          disposition: 'duplicate', duplicateOf: 'demo-case-regression',
          evidence: [`synthetic:${name}/a.json`, `synthetic:${name}/b.json`, `synthetic:${name}/base.json`],
        },
      })
    }
  })

  it('does not repeat an open question, and decides once the evidence arrives', () => {
    const incomplete = changed(({ record }) => { record.issue.details.impact = null })
    expect(deliver(incomplete)).toMatchObject({ status: 'open', delivery: 'first', jobs: 0 })
    expect(deliver(incomplete)).toMatchObject({ status: 'open', delivery: 'repeat', jobs: 0 })
    expect(deliver(example('regression'))).toMatchObject({ status: 'decided', delivery: 'updated', jobs: 1 })
  })

  it.each<[string, Change]>([
    ['issue', ({ record }) => { record.issue.linearId = record.handoff.linearId = 'DEMO-999' }],
    ['workflow run', ({ record }) => {
      for (const part of [record.handoff, ...record.attempts, ...(record.base ? [record.base] : [])]) part.workflowRunId = 'demo-workflow-other'
    }],
    ['root', ({ record }) => {
      record.post.rootReference = record.post.messageReference = record.issue.rootReference = record.handoff.rootReference =
        'DEMOWORKSPACE/DEMOCHANNEL/1798700499.000100'
    }],
    ['manifest', ({ manifest }) => { manifest.budget.attempts = 9 }],
  ])('refuses a recorded case that returns with another %s', (_, change) => {
    deliver(example('regression'))
    expect(deliver(changed(change))).toMatchObject({ status: 'refused', jobs: 1 })
  })

  it('refuses a second case for a root that is already recorded', () => {
    deliver(example('regression'))
    const other = example('duplicate')
    const { post, issue, handoff } = other.record
    post.rootReference = post.messageReference = issue.rootReference = handoff.rootReference = 'DEMOWORKSPACE/DEMOCHANNEL/1798700400.000100'
    expect(deliver(other)).toMatchObject({ status: 'refused', jobs: 1 })
  })

  it('creates one job when two processes deliver the same case together', async () => {
    const { manifest, record } = example('regression')
    writeFileSync(join(temp, 'manifest.json'), JSON.stringify(manifest))
    const runs = await Promise.all(['demo-intake-1', 'demo-intake-2'].map(async (runId) => {
      const path = join(temp, `${runId}.json`)
      writeFileSync(path, JSON.stringify({ ...record, runId }))
      const child = spawn(process.execPath, [cli, 'case', path, '--manifest', join(temp, 'manifest.json'), '--ledger', folder])
      let output = ''
      child.stdout.on('data', (chunk) => { output += String(chunk) })
      const code = await new Promise((resolve) => { child.on('close', resolve) })
      return { code, output }
    }))
    expect(runs.map(({ code }) => code)).toEqual([0, 0])
    const deliveries = runs.map(({ output }) => /"delivery": "([\w-]+)"/.exec(output)?.[1])
    expect(deliveries.toSorted()).toEqual(['first', 'repeat'])
    const ledger = openLedger(folder)
    expect(ledger.countJobs()).toBe(1)
    ledger.close()
  }, 30_000)
})

describe('no repair without complete evidence', () => {
  it.each<[string, Change]>([
    ['not-reproduced', ({ record }) => { for (const run of record.attempts) run.observation = { kind: 'no-symptom' } }],
    ['intermittent', ({ record }) => { for (const run of record.attempts.slice(1)) run.observation = { kind: 'no-symptom' } }],
    ['setup-failure', ({ record }) => { if (record.base) record.base.observation = { kind: 'setup-failed' } }],
    ['unclear-observation', ({ record }) => { for (const run of record.attempts.slice(1)) run.observation = { kind: 'unclear' } }],
    ['unclear-observation', ({ record }) => {
      if (record.base) record.base.observation = { kind: 'symptom', symptom: 'another-symptom', dataLoss: false }
    }],
    ['unclear-requirement', ({ manifest }) => { manifest.requirement.symptomIs = 'undecided' }],
    ['evidence-incomplete', ({ record }) => { record.attempts.pop() }],
    ['evidence-incomplete', ({ record }) => { record.base = null }],
    ['missing-details', ({ record }) => { record.issue.details.surface = null }],
    ['conflicting-details', ({ record }) => { record.issue.details.revision = '3'.repeat(40) }],
    ['conflicting-details', ({ record }) => { record.issue.details.symptom = 'another-symptom' }],
  ])('leaves the case open as %s', (disposition, change) => {
    const result = deliver(changed(change))
    expect(result).toMatchObject({ status: 'open', decision: { disposition }, jobs: 0 })
    expect('decision' in result && result.decision.nextStep).toBeTruthy()
  })

  it('asks one question when several details are missing', () => {
    const result = deliver(changed(({ record }) => { record.issue.details.surface = record.issue.details.impact = null }))
    expect('decision' in result && result.decision.question?.match(/\?/g)).toEqual(['?'])
  })

  it('closes a symptom that the requirement intends', () => {
    expect(deliver(changed(({ manifest }) => { manifest.requirement.symptomIs = 'intended' })))
      .toMatchObject({ status: 'decided', receipt: null, decision: { disposition: 'expected-behavior' }, jobs: 0 })
  })
})

describe('refused before anything is recorded', () => {
  function expectNothingRecorded(source: Example, status: string) {
    expect(deliver(source)).toMatchObject({ status, jobs: 0 })
    // A recorded case would make this a repeat or an update.
    expect(deliver(example('regression'))).toMatchObject({ status: 'decided', delivery: 'first' })
  }

  it.each<[string, Change]>([
    ['bot post', ({ record }) => { record.post.author = 'bot' }],
    ['reply', ({ record }) => { record.post.messageReference = 'DEMOWORKSPACE/DEMOCHANNEL/1798700401.000100' }],
    ['mirrored update', ({ record }) => { record.post.mirrored = true }],
  ])('ignores a %s', (_, change) => expectNothingRecorded(changed(change), 'ignored'))

  const baseRun = (change: (run: NonNullable<Example['record']['base']>) => void): Change =>
    ({ record }) => { if (record.base) change(record.base) }

  it.each<[string, Change]>([
    ['another base commit', baseRun((run) => { run.baseCommit = '3'.repeat(40) })],
    ['another candidate commit', baseRun((run) => { run.candidateCommit = '3'.repeat(40) })],
    ['another owner', baseRun((run) => { run.owner = 'demo-other' })],
    ['a wider scope', baseRun((run) => { run.scope.push('inferOS/infra') })],
    ['another test', baseRun((run) => { run.testFingerprint = `sha256:${'c'.repeat(64)}` })],
    ['another fixture', baseRun((run) => { run.fixtureFingerprint = `sha256:${'c'.repeat(64)}` })],
    ['a base run on the candidate', baseRun((run) => { run.testedCommit = '2'.repeat(40) })],
    ['a base run filed as an attempt', ({ record }) => { if (record.base) record.attempts[1] = record.base }],
    ['a run from another case', baseRun((run) => { run.caseId = 'demo-case-other' })],
    ['a run from another workflow', baseRun((run) => { run.workflowRunId = 'demo-workflow-other' })],
    ['a reused browser profile', baseRun((run) => { run.freshProfile = false })],
    ['one run ID used twice', baseRun((run) => { run.runId = 'demo-run-regression-a' })],
    ['one replay job used twice', baseRun((run) => { run.jobId = 'demo-replay-regression-a' })],
    ['runs sharing evidence', baseRun((run) => { run.evidence = ['synthetic:regression/a.json'] })],
    ['a manifest for another case', ({ manifest }) => { manifest.caseId = 'demo-case-other' }],
    ['a manual workflow run', ({ record }) => { record.handoff.trigger = 'manual' }],
    ['another workflow', ({ record }) => { record.handoff.workflow = 'Another workflow' }],
    ['another creation event', ({ record }) => { record.handoff.creationEventId = 'demo-event-other' }],
    ['a handoff for another issue', ({ record }) => { record.handoff.linearId = 'DEMO-999' }],
    ['another source post', ({ record }) => { record.issue.sourcePermalink = 'https://slack.invalid/demo/other' }],
    ['another project', ({ record }) => { record.issue.project = 'Another project' }],
    ['no Bug label', ({ record }) => { record.issue.labels = ['Feature'] }],
    ['an unlisted channel', ({ manifest }) => { manifest.origins = [{ source: 'slack', prefix: 'DEMOWORKSPACE/DEMOOTHER' }] }],
    ['a title without [DEMO]', ({ record }) => { record.issue.title = 'Draft body is lost' }],
    ['a live issue ID', ({ record }) => { record.issue.linearId = record.handoff.linearId = 'FAC-571' }],
    ['an email address', ({ record }) => { record.post.text += ' someone@example.com' }],
    ['a live link', ({ record }) => { record.post.text += ' https://example.com/x' }],
    ['an absolute scope', ({ manifest }) => { manifest.scope = ['/etc'] }],
    ['a scope that climbs out', ({ manifest }) => { manifest.scope = ['inferOS/../packages'] }],
  ])('refuses %s', (_, change) => expectNothingRecorded(changed(change), 'refused'))

  it('refuses unknown fields and records not marked synthetic, without repeating their values', () => {
    const { manifest, record } = example('regression')
    for (const extra of [{ command: 'PRIVATE' }, { synthetic: false }, { redacted: false }, { runId: 'PRIVATE' }]) {
      const result = deliver({ manifest, record: { ...record, ...extra } })
      expect(result).toMatchObject({ status: 'refused', jobs: 0 })
      expect(JSON.stringify(result)).not.toContain('PRIVATE')
    }
  })
})

describe('the ledger folder', () => {
  it('refuses a folder that holds something else, a link and a missing folder', () => {
    writeFileSync(join(folder, 'notes.txt'), 'mine')
    expect(() => openLedger(folder)).toThrow()
    expect(readdirSync(folder)).toEqual(['notes.txt'])
    const empty = join(temp, 'empty')
    mkdirSync(empty)
    symlinkSync(empty, join(temp, 'link'))
    expect(() => openLedger(join(temp, 'link'))).toThrow()
    expect(() => openLedger(join(temp, 'missing'))).toThrow()
  })

  it('refuses a database that it did not create', () => {
    const db = new DatabaseSync(join(folder, 'bug-intake.sqlite'))
    db.exec('CREATE TABLE notes (mine TEXT)')
    db.close()
    expect(() => openLedger(folder)).toThrow()
  })

  it('records neither the case nor the job when the job cannot be written', () => {
    openLedger(folder).close()
    const db = new DatabaseSync(join(folder, 'bug-intake.sqlite'))
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'disk full'); END")
    expect(() => deliver(example('regression'))).toThrow()
    db.exec('DROP TRIGGER stop')
    db.close()
    expect(deliver(example('regression'))).toMatchObject({ delivery: 'first', jobs: 1 })
  })
})

describe('the command', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' })
  const fixtures = join(import.meta.dirname, 'fixtures')

  it('shows every scenario with the expected result and job count', () => {
    const rows = rehearse(folder)
    expect(rows.filter(({ matches }) => !matches)).toEqual([])
    expect(rows.at(-1)?.totalJobs).toBe(3)
  })

  it('exits 0 for a decision, 1 for a held case and 2 when it cannot run', () => {
    writeFileSync(join(temp, 'host.json'), run('example', 'regression', 'manifest').stdout)
    const args = ['--manifest', join(temp, 'host.json'), '--ledger', folder]
    expect(run('case', join(fixtures, 'regression.case.json'), ...args).status).toBe(0)
    writeFileSync(join(temp, 'bad.json'), '{}')
    expect(run('case', join(temp, 'bad.json'), ...args).status).toBe(1)
    writeFileSync(join(temp, 'bad.json'), '{"PRIVATE"')
    const broken = run('case', join(temp, 'bad.json'), ...args)
    expect(broken.status).toBe(2)
    expect(broken.stderr).not.toContain('PRIVATE')
    expect(run('case', join(fixtures, 'regression.case.json')).status).toBe(2)
  }, 30_000)
})
