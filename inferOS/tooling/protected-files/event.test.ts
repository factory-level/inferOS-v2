import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EXIT } from './diff.ts'
import { rangeFromEvent } from './event.ts'
import { createFixture, type Fixture } from './fixture.ts'

const event = (over: { action?: string; labels?: string[]; from?: string; changes?: object } = {}) => ({
  action: over.action ?? 'labeled',
  changes: over.changes,
  repository: { full_name: 'owner/repo' },
  pull_request: {
    base: { sha: 'base' },
    head: { sha: 'head', repo: { full_name: over.from ?? 'owner/repo' } },
    labels: (over.labels ?? ['protected-change-approved']).map((name) => ({ name })),
  },
})

describe('rangeFromEvent', () => {
  it.each(['labeled', 'opened', 'reopened', 'edited'])('accepts the label on %s', (action) => {
    expect(rangeFromEvent(event({ action }))).toEqual({ base: 'base', head: 'head', approved: true })
  })

  it.each([
    ['there is no label', { labels: [] }],
    ['the label is a different one', { labels: ['protected-change-approved-not'] }],
    ['new commits were pushed', { action: 'synchronize' }],
    ['the base branch changed', { action: 'edited', changes: { base: { ref: { from: 'main' } } } }],
    ['it comes from a fork', { from: 'other/repo' }],
  ])('gives no approval when %s', (_, over) => expect(rangeFromEvent(event(over)).approved).toBe(false))

  it.each([undefined, {}, { pull_request: null }, []])('refuses %j', (value) => {
    expect(() => rangeFromEvent(value)).toThrow('not a pull_request event')
  })
})

describe('the command, given an event file', () => {
  let fixture: Fixture
  let head: string
  beforeEach(() => {
    fixture = createFixture()
    fixture.put('.github/workflows/check.yml', 'name: weaker\n')
    head = fixture.commit()
  })
  afterEach(() => fixture.remove())

  function run(action: string): number | null {
    const { pull_request: pull, ...rest } = event({ action })
    fixture.put('event.json', JSON.stringify({
      ...rest, pull_request: { ...pull, base: { sha: fixture.base }, head: { ...pull.head, sha: head } },
    }))
    return spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), '--event', 'event.json'], { cwd: fixture.root }).status
  }

  it('passes an approved change and fails it again after a push', () => {
    expect(run('labeled')).toBe(EXIT.clean)
    expect(run('synchronize')).toBe(EXIT.violation)
  })

  it('exits with 2 when the event cannot be read', () => {
    const { status } = spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), '--event', 'missing.json'], { cwd: fixture.root })
    expect(status).toBe(EXIT.incomplete)
  })
})
