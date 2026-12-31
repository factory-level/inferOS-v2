// The check itself: bring the embeddings up to date, then compare.

import {
  type Acceptance,
  type Finding,
  findDuplicates,
  type IndexedFunction,
  lapsedAcceptances,
} from "./matching.ts";
import { type Embedder, IncompleteCheckError, type VectorStore } from "./ports.ts";

/** Embeddings are saved in groups of this many, so an interrupted first index resumes near where it stopped. */
const SAVE_EVERY = 64;

/** Counts and durations of one indexing pass. */
export interface IndexStats {
  /** Distinct function bodies in the tree. */
  readonly distinct: number;
  /** How many of them had to be embedded this time. */
  readonly embedded: number;
  readonly milliseconds: number;
}

/** The verdict of a completed check. */
export interface CheckResult {
  readonly findings: readonly Finding[];
  readonly lapsed: readonly Acceptance[];
  readonly index: IndexStats;
  readonly compareMilliseconds: number;
}

/**
 * Makes sure every function in the tree has an embedding and returns them by fingerprint.
 *
 * @param maxNew Refuse, before embedding anything, when more than this many are missing. Edit hooks
 * set it so that a cold index is reported at once rather than built while an agent waits.
 */
export async function updateIndex(options: {
  readonly tree: readonly IndexedFunction[];
  readonly store: VectorStore;
  readonly embedder: Embedder;
  readonly maxNew?: number;
  readonly onProgress?: (done: number, total: number) => void;
}): Promise<{ vectors: Map<string, Float32Array>; stats: IndexStats }> {
  const { tree, store, embedder, maxNew = Infinity, onProgress } = options;
  const started = performance.now();
  if (tree.length === 0) throw new IncompleteCheckError("found no functions to compare with");

  const textOf = new Map(tree.map((fn) => [fn.fingerprint, fn.text]));
  const vectors = store.read(embedder.modelId, [...textOf.keys()]);
  const missing = [...textOf].filter(([fingerprint]) => !vectors.has(fingerprint));
  if (missing.length > maxNew) {
    throw new IncompleteCheckError(
      `${missing.length} functions are not indexed yet, more than the ${maxNew} allowed here. Run the "index" command first.`,
    );
  }

  let unsaved = new Map<string, Float32Array>();
  for (const [i, [fingerprint, text]] of missing.entries()) {
    const vector = await embedder.embed(text);
    vectors.set(fingerprint, vector);
    unsaved.set(fingerprint, vector);
    if (unsaved.size === SAVE_EVERY || i === missing.length - 1) {
      store.write(embedder.modelId, unsaved);
      unsaved = new Map();
      onProgress?.(i + 1, missing.length);
    }
  }
  return {
    vectors,
    stats: {
      distinct: textOf.size,
      embedded: missing.length,
      milliseconds: performance.now() - started,
    },
  };
}

/** Compares the functions that `isChecked` selects with the whole tree. */
export async function checkDuplicates(options: {
  readonly tree: readonly IndexedFunction[];
  readonly isChecked: (fn: IndexedFunction) => boolean;
  readonly store: VectorStore;
  readonly embedder: Embedder;
  readonly threshold: number;
  readonly acceptances: readonly Acceptance[];
  readonly maxNew?: number;
  readonly onProgress?: (done: number, total: number) => void;
}): Promise<CheckResult> {
  const { tree, isChecked, threshold, acceptances } = options;
  const { vectors, stats } = await updateIndex(options);
  const started = performance.now();
  const findings = findDuplicates({
    checked: tree.filter(isChecked),
    tree,
    vectorOf: (fingerprint) => {
      const vector = vectors.get(fingerprint);
      if (!vector) throw new IncompleteCheckError(`no embedding for ${fingerprint}`);
      return vector;
    },
    threshold,
    acceptances,
  });
  return {
    findings,
    lapsed: lapsedAcceptances(acceptances, tree),
    index: stats,
    compareMilliseconds: performance.now() - started,
  };
}
