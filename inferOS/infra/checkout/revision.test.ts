import { expect, it } from 'vitest'
import { beginEvidence } from './revision.ts'

it.each([
  [true, true, 'a', 'a'],
  [false, true, 'a', null],
  [true, false, 'a', null],
  [false, false, 'a', null],
  [true, true, 'b', null],
] as const)('checks provenance across the run (%s → %s, ending at %s)', (start, end, head, sourceRevision) => {
  let checkout = { head: 'a', clean: start }
  const finish = beginEvidence(() => checkout)
  checkout = { head, clean: end }
  expect(finish()).toEqual({ head: 'a', clean: sourceRevision !== null, sourceRevision })
})
