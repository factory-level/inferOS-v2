import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { implementations, knownBad } from '../deep-interfaces/subjects.ts'
import { checkRequirements, readRequirements, type AcceptanceTests } from './check.ts'
import { saveDraftTests } from './save-draft.ts'

const requirements = readRequirements(join(import.meta.dirname, '../../docs/requirements/save-draft.json'))

describe.each(Object.entries(implementations))('critical requirements on %s', (_name, open) => {
  it.each(requirements)('$id: $statement', async (requirement) => {
    const { [requirement.id]: test } = saveDraftTests
    expect(await checkRequirements([requirement], test ? { [requirement.id]: test } : {}, open))
      .toEqual([{ id: requirement.id, statement: requirement.statement }])
  })
})

/** Exactly the requirements each broken implementation violates. */
const violatedBy: Record<string, string[]> = {
  'bad-ignores-revision': ['DRAFT-001', 'DRAFT-003'],
  'bad-accepts-invalid': ['DRAFT-003'],
  'bad-partial-write': ['DRAFT-001'],
  'bad-forgets-key': ['DRAFT-001', 'DRAFT-002'],
  'bad-hides-conflict': ['DRAFT-002'],
  'bad-skips-permission': ['DRAFT-004'],
  'bad-replays-before-permission': ['DRAFT-004'],
}

describe('a broken implementation fails the requirement it violates', () => {
  it.each(Object.entries(knownBad))('%s', async (name, { open }) => {
    expect(await failures(saveDraftTests, open)).toEqual(violatedBy[name])
  })

  it('covers every requirement', () => {
    expect([...new Set(Object.values(violatedBy).flat())].toSorted()).toEqual(requirements.map(({ id }) => id))
  })
})

const openEmpty = () => ({ close() {} })

describe('requirements and tests must match', () => {
  const passing = Object.fromEntries(requirements.map(({ id }) => [id, async () => {}]))

  it('fails a requirement that lost its test', async () => {
    const { 'DRAFT-002': _removed, ...rest } = passing
    expect(await failures(rest, openEmpty)).toEqual(['DRAFT-002'])
  })

  it('fails a test whose requirement was removed', async () => {
    expect(await failures({ ...passing, 'DRAFT-999': async () => {} }, openEmpty)).toEqual(['DRAFT-999'])
  })
})

async function failures<Session extends { close(): void }>(
  tests: AcceptanceTests<Session>,
  open: () => Session,
): Promise<string[]> {
  const results = await checkRequirements(requirements, tests, open)
  return results.filter(({ failure }) => failure !== undefined).map(({ id }) => id)
}
