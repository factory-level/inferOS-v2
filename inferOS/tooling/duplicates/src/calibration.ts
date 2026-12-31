// Chooses the similarity threshold from labelled pairs. Pure; `calibrate.ts` supplies the pairs.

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

/**
 * Picks the threshold with the fewest errors. Among equals it takes the middle of the widest gap, to
 * leave the most room for the small differences between devices.
 */
export function chooseThreshold(pairs: readonly ScoredPair[]): number {
  if (!pairs.some((pair) => pair.duplicate) || pairs.every((pair) => pair.duplicate)) {
    throw new RangeError("calibration needs both duplicate and unrelated pairs");
  }
  const scores = [...new Set(pairs.map((pair) => pair.similarity))].toSorted((a, b) => a - b);
  let best = { threshold: 1, errors: Infinity, gap: 0 };
  let below: number | undefined;
  for (const above of scores) {
    if (below === undefined) {
      below = above;
      continue;
    }
    const threshold = (below + above) / 2;
    const { missed, falseAlarms } = errorsAt(threshold, pairs);
    const errors = missed.length + falseAlarms.length;
    const gap = above - below;
    if (errors < best.errors || (errors === best.errors && gap > best.gap)) best = { threshold, errors, gap };
    below = above;
  }
  return best.threshold;
}
