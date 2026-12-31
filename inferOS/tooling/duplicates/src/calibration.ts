// Counts what a threshold gets wrong on labelled pairs. Pure; `calibrate.ts` supplies the pairs.

/** The similarity of one labelled pair. */
export interface ScoredPair {
  readonly name: string;
  readonly duplicate: boolean;
  readonly similarity: number;
}

/** Pairs a threshold gets wrong. */
export interface Errors {
  /** Duplicates below the threshold. */
  readonly missed: readonly ScoredPair[];
  /** Unrelated pairs at or above it. */
  readonly falseAlarms: readonly ScoredPair[];
}

/** Applies a threshold to labelled pairs. */
export function errorsAt(threshold: number, pairs: readonly ScoredPair[]): Errors {
  return {
    missed: pairs.filter((pair) => pair.duplicate && pair.similarity < threshold),
    falseAlarms: pairs.filter((pair) => !pair.duplicate && pair.similarity >= threshold),
  };
}
