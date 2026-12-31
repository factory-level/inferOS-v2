import { expect, it } from 'vitest'
import { STAGES } from './stages.ts'

// Written out, so that dropping a check or moving it off the edit hook shows up as a changed test.
it('requires every check', () => {
  const ids = (set: 'fast' | 'full') => STAGES.filter((stage) => stage.set === set).map(({ id }) => id)
  expect(ids('fast')).toEqual(['types', 'strict-types', 'entry-points', 'duplicates', 'imports', 'protected-paths'])
  expect(ids('full')).toEqual([
    'lint', 'tests', 'contract-memory', 'contract-sqlite', 'generated', 'regressions', 'mutation', 'acceptance',
    'instructions', 'client-files', 'dependencies', 'sources', 'secrets',
  ])
})
