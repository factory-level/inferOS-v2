import type { Step } from './steps.ts'

export interface Regression {
  /** The broken implementation in ../deep-interfaces/subjects.ts it was found on. */
  foundOn: string
  seed: number
  /** As fast-check minimized it. Add what `search` prints; do not write one by hand. */
  steps: Step[]
}

export const regressions: Regression[] = []
