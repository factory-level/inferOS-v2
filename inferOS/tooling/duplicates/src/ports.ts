// What the check needs from the outside world. The adapters in this folder implement these, and
// tests substitute their own, so storage or the model can be replaced without touching the rules.

/** Keeps embeddings between runs. Holds no paths or symbols, so it can never name a deleted function. */
export interface VectorStore extends Disposable {
  /** Returns the stored vectors among `fingerprints`. Absent ones are simply missing from the map. */
  read(modelId: string, fingerprints: readonly string[]): Map<string, Float32Array>;
  /** Saves vectors atomically: after an interruption either all or none of them are stored. */
  write(modelId: string, vectors: ReadonlyMap<string, Float32Array>): void;
}

/** Turns source text into a unit-length vector. */
export interface Embedder {
  /** Changes whenever the same text could produce a different vector. */
  readonly modelId: string;
  /** Must depend only on `text`, never on what was embedded before it. */
  embed(text: string): Promise<Float32Array>;
}

/**
 * The check could not reach a verdict. Reported as "incomplete" with its own exit code, because a
 * check that did not run must never look like one that passed.
 */
export class IncompleteCheckError extends Error {
  override readonly name = "IncompleteCheckError";
}
