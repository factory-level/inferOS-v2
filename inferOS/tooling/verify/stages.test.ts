import { expect, it } from 'vitest'
import config from '../../vite.config.ts'
import { STAGES } from './stages.ts'

// Written out, so that dropping a check or moving it off the edit hook shows up as a changed test.
it('requires every check', () => {
  const ids = (set: 'fast' | 'full') => STAGES.filter((stage) => stage.set === set).map(({ id }) => id)
  expect(ids('fast')).toEqual(['types', 'strict-types', 'entry-points', 'domain-coverage', 'duplicates', 'imports'])
  expect(ids('full')).toEqual([
    'lint', 'tests', 'contract-memory', 'contract-sqlite', 'domain-contracts', 'invariants', 'generated', 'regressions',
    'mutation', 'acceptance', 'instructions', 'client-files', 'agent-policy', 'dependencies', 'sources', 'secrets',
  ])
})

it('runs our tests here and not in upstream\'s test job', () => {
  // Upstream's CI runs the `test` task of every package that declares one.
  expect(Object.keys(config.run.tasks)).toEqual(['build'])
})
