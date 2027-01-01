import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commits, scenes, type SceneName } from '../repair-evidence/examples.ts'
import { openLedger } from '../repair-evidence/ledger.ts'
import type { Receipt as Evidence } from '../repair-evidence/records.ts'
import { dispatchCase } from './dispatch.ts'
import { fakeServices, fakeThread, pin, readCalls, type Example } from './examples.ts'
import { followUp, type FollowUpThread } from './followup.ts'
import { openJournal } from './journal.ts'
import { isPostable } from './schema.ts'
import { asEvidence, filing, rehearseCase } from './trace.ts'

let folder = ''
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'case-follow-up-')) })
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** Joined here, so that the scan for real credentials does not stop on a made-up one. */
const fake = (...parts: string[]) => parts.join('')
const SLACK_TOKEN = fake('xoxb-', '1234567890-abcdef')

const calls = () => join(folder, 'services.jsonl')
const posts = () => readCalls(calls()).filter(({ kind }) => kind === 'status').map(({ request }) => request)
const AFTER = new Date('2026-12-02T09:45:00Z')
/** After the last receipt of every scene. */
const LATER = new Date('2026-12-02T10:00:00Z')

function changed(change: (source: Example) => void): Example {
  const source = filing()
  change(source)
  return source
}

function open() {
  const journal = openJournal(join(folder, 'journal.sqlite'))
  if (!journal) throw new Error('the journal is in use')
  return journal
}

async function dispatch(source = filing()) {
  const journal = open()
  try {
    return await dispatchCase(journal, pin(source.manifest), source.event, fakeServices(calls(), source), () => new Date('2026-12-02T09:00:00Z'))
  } finally {
    journal.close()
  }
}

/** Stores the scene's receipts for the dispatched case, in a ledger that checks each one. */
function prove(name: SceneName, change: (record: Evidence) => Evidence = (record) => record) {
  const ledger = openLedger(join(folder, 'ledger.sqlite'))
  try {
    return scenes[name].records.map((record) => ledger.append(change(asEvidence(record, filing().manifest, 'job-1')), LATER).status)
  } finally {
    ledger.close()
  }
}

type Options = { source?: Example; thread?: Partial<FollowUpThread>; head?: string; now?: Date }
async function report({ source = filing(), thread = {}, head = commits.second, now = AFTER }: Options = {}) {
  const journal = open()
  const ledger = openLedger(join(folder, 'ledger.sqlite'))
  try {
    return await followUp({ journal, ledger, pinned: pin(source.manifest), head, thread: { ...fakeThread(calls()), ...thread }, now: () => now })
  } finally {
    ledger.close()
    journal.close()
  }
}
const fail = async () => { throw new Error('private detail from a service') }

describe('the follow-up of one repaired case', () => {
  it('posts one result under the source post, tied to the job and the exact commits', async () => {
    await dispatch()
    prove('corrected')
    expect(await report()).toMatchObject({
      status: 'complete', delivery: 'first',
      receipt: {
        schema: 'case-dispatch.follow-up/1', liveProof: 'not-claimed', ownerDecision: 'not-recorded',
        caseId: 'case-regression', linearId: 'FAC-999001', job: 'job-1', stage: 'verified',
        candidateCommit: commits.faulty, revision: commits.second, statusReference: 'status-2',
      },
    })
    expect(posts()).toHaveLength(2)
    expect(posts()[1]).toMatchObject({
      root: { workspaceId: 'T0SYNTHETIC', channelId: 'C0D1BEG8UDS', rootTs: '1798700001.000100' },
      text: expect.stringContaining(`Key: case-regression:verified:${commits.second}`),
    })
  })

  it('returns the first receipt again without another post', async () => {
    await dispatch()
    prove('corrected')
    const first = await report()
    expect(await report({ now: LATER })).toEqual({ ...first, delivery: 'repeat' })
    expect(posts()).toHaveLength(2)
  })

  it('reports the merged revision as its own result', async () => {
    await dispatch()
    prove('corrected')
    await report()
    prove('merged')
    expect(await report()).toMatchObject({ status: 'complete', delivery: 'first', receipt: { stage: 'closed', revision: commits.merged } })
    expect(posts()).toHaveLength(3)
  })

  it.each<[SceneName, string]>([['recurrence', 'reopened'], ['exhausted', 'paused'], ['protected', 'needs-review']])(
    'tells the thread that a case is %s', async (scene, stage) => {
      await dispatch()
      prove(scene)
      expect(await report({ now: LATER })).toMatchObject({ status: 'complete', receipt: { stage } })
      expect(posts()[1]).toMatchObject({ text: expect.stringContaining('Not ready') })
    })

  it.each<SceneName>(['incomplete', 'unavailable'])('posts nothing while the proof is %s', async (scene) => {
    await dispatch()
    prove(scene)
    expect(await report()).toMatchObject({ status: 'pending', reason: 'no-result' })
    expect(posts()).toHaveLength(1)
  })

  it('posts nothing when the pull request has another commit', async () => {
    await dispatch()
    prove('corrected')
    expect(await report({ head: commits.third })).toMatchObject({ status: 'pending', reason: 'no-result' })
    expect(posts()).toHaveLength(1)
  })
})

describe('what links the proof to the dispatched job', () => {
  it('refuses a case that was never dispatched', async () => {
    prove('corrected')
    expect(await report()).toMatchObject({ status: 'refused' })
  })

  it('refuses a duplicate, because its repair belongs to another case', async () => {
    await dispatch()
    const second = filing('second', 2)
    await dispatch(second)
    expect(await report({ source: second })).toEqual({ status: 'refused', reasons: ['this case has no repair job'] })
  })

  it('refuses a defect of the base, which has no pinned healthy build', async () => {
    await dispatch(changed(({ replay }) => { replay.base.observation = { kind: 'symptom', symptom: 'body-lost-after-retry' } }))
    prove('corrected')
    expect(await report()).toEqual({ status: 'refused', reasons: ['the host manifest pins no healthy build for this defect'] })
  })

  it.each<[string, object]>([
    ['another job', { jobId: 'job-9' }],
    ['another faulty build', { candidateCommit: '9'.repeat(40) }],
    ['another healthy build', { baseCommit: '9'.repeat(40) }],
    ['another test', { testFingerprint: '9'.repeat(64) }],
    ['another fixture', { fixtureFingerprint: '9'.repeat(64) }],
    ['another root post', { rootReference: 'T0SYNTHETIC-C0D1BEG8UDS-1798700999.000100' }],
    ['another issue', { linearId: 'FAC-999999' }],
    ['another owner', { owner: 'someone-else' }],
    ['a wider scope', { scope: ['inferOS/apps/draft-screen', 'inferOS/tooling/verify'] }],
    ['more attempts than the host allowed', { limits: { attempts: 3, activeMs: 1_800_000, costUsd: 5 } }],
  ])('refuses proof for %s', async (name, change) => {
    const source = changed(({ manifest }) => { if (name.startsWith('more')) manifest.budget.attempts = 2 })
    await dispatch(source)
    const ledger = openLedger(join(folder, 'ledger.sqlite'))
    const [opened] = scenes.corrected.records
    if (!opened) throw new Error('the scene is empty')
    expect(ledger.append({ ...asEvidence(opened, filing().manifest, 'job-1'), ...change }, AFTER)).toEqual({ status: 'recorded' })
    ledger.close()
    expect(await report({ source })).toEqual({ status: 'refused', reasons: ['the repair evidence is about another job'] })
    expect(posts()).toHaveLength(1)
  })

  it('needs a current manifest with the same pins that allows the post', async () => {
    await dispatch()
    prove('corrected')
    expect(await report({ now: new Date('2026-12-03T10:00:00Z') })).toMatchObject({ status: 'refused' })
    expect(await report({ source: changed(({ manifest }) => { manifest.maintenanceOwner = 'other' }) })).toMatchObject({ status: 'refused' })
    expect(await report({ source: changed(({ manifest }) => { manifest.operations = ['reproduce'] }) }))
      .toMatchObject({ status: 'pending', reason: 'not-permitted' })
    expect(posts()).toHaveLength(1)
  })
})

describe('delivery', () => {
  it('finds a post whose answer was lost, and keeps its first text', async () => {
    await dispatch()
    prove('corrected')
    const { send } = fakeThread(calls())
    const lost = async (...input: Parameters<typeof send>) => { await send(...input); return fail() }
    expect(await report({ thread: { send: lost } })).toMatchObject({ status: 'pending', reason: 'status-uncertain' })
    expect(await report({ now: LATER })).toMatchObject({ status: 'complete', delivery: 'resumed', receipt: { statusReference: 'status-2' } })
    expect(posts()).toHaveLength(2)
  })

  it('waits until the post can be read back, without sending it again', async () => {
    await dispatch()
    prove('corrected')
    expect(await report({ thread: { read: fail } })).toMatchObject({ status: 'pending', reason: 'status-uncertain' })
    expect(await report()).toMatchObject({ status: 'complete', delivery: 'resumed' })
    expect(posts()).toHaveLength(2)
  })

  it.each([
    ['another thread', { root: { workspaceId: 'T0SYNTHETIC', channelId: 'C0D1BEG8UDS', rootTs: '1798700999.000100' } }],
    ['other words', { text: 'Verified.' }],
  ])('does not accept a post with %s', async (_, change) => {
    await dispatch()
    prove('corrected')
    const thread = fakeThread(calls())
    const read = async (reference: string) => Object.assign({}, await thread.read(reference), change)
    expect(await report({ thread: { read } })).toMatchObject({ status: 'pending', reason: 'status-mismatch' })
    expect(posts()).toHaveLength(2)
  })

  it('does not post a repair summary that holds a credential', async () => {
    await dispatch()
    prove('corrected', (record) => record.kind === 'fix' && record.outcome.status === 'candidate'
      ? { ...record, outcome: { ...record.outcome, summary: `Use ${SLACK_TOKEN}` } } : record)
    const result = await report()
    expect(result).toEqual({ status: 'refused', reasons: ['the follow-up holds text that may be private'] })
    expect(posts()).toHaveLength(1)
  })
})

describe('text that may leave this process', () => {
  it.each([
    SLACK_TOKEN, 'xapp-1-A0-abc', fake('ghp_', 'abcdefghij0123456789'), fake('github_pat_', 'abcdefghij0123456789'),
    fake('lin_api_', 'abcdefghij0123456789'), fake('sk-', 'ant-abcdefghij0123456789'), fake('AKIA', 'ABCDEFGHIJKLMNOP'),
    'eyJhbGciOi.eyJzdWIi.c2ln', 'ann@example.com', 'https://example.com/a', fake('see /home', '/ann/notes'), '<!channel>',
  ])('stops %s', (text) => { expect(isPostable(`Case one: ${text} is queued.`)).toBe(false) })

  it.each(['risk-based task-1', 'inferOS/apps/draft-screen', '| Expected | Saved | 2 |', 'job-1 and desk-2'])(
    'allows %s', (text) => { expect(isPostable(text)).toBe(true) })

  it('does not take a credential as the job ID that the thread would show', async () => {
    const source = filing()
    const services = fakeServices(calls(), source)
    const journal = open()
    try {
      const repairQueue = { ...services.repairQueue, send: async () => ({ reference: SLACK_TOKEN }) }
      const result = await dispatchCase(journal, pin(source.manifest), source.event, { ...services, repairQueue }, () => new Date('2026-12-02T09:00:00Z'))
      expect(result).toMatchObject({ status: 'pending', reason: 'job-uncertain' })
      expect(posts()).toEqual([])
    } finally {
      journal.close()
    }
  })
})

it('follows one filing to one job and one follow-up per revision', async () => {
  const steps = await rehearseCase(folder)
  expect(steps.filter(({ matches }) => !matches)).toEqual([])
  expect(steps).toHaveLength(12)
  expect(readCalls(calls()).filter(({ kind }) => kind === 'job')).toHaveLength(1)
})
