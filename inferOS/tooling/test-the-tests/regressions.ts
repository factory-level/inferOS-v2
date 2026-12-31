import type { Step } from './steps.ts'

export interface Regression {
  /** The broken implementation in ../deep-interfaces/subjects.ts it was found on. */
  foundOn: string
  seed: number
  /** As fast-check minimized it. Add what `search` prints; do not write one by hand. */
  steps: Step[]
}

export const regressions: Regression[] = [
  {
    foundOn: 'bad-ignores-revision',
    seed: 1,
    steps: [
      {
        kind: 'save',
        input: { draftId: 'draft-1', expectedRevision: 1, operationKey: 'key-1', title: 'A', body: '' },
      },
    ],
  },
  {
    foundOn: 'bad-accepts-invalid',
    seed: 1,
    steps: [{ kind: 'invalid', name: 'empty draftId' }],
  },
  {
    foundOn: 'bad-skips-permission',
    seed: 1,
    steps: [
      { kind: 'deny' },
      {
        kind: 'save',
        input: { draftId: 'draft-1', expectedRevision: 0, operationKey: 'key-1', title: 'A', body: '' },
      },
    ],
  },
]
