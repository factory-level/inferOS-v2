// What the check needs from the outside world. The adapters in this folder implement these, and
// tests substitute their own, so storage or the model can be replaced without touching the rules.

import type { IndexedFunction } from "./matching.ts";

/** A function without the file it is in. */
export type FunctionInFile = Omit<IndexedFunction, "file">;

/**
 * Keeps parsed files and embeddings between runs. Everything is keyed by content and nothing by
 * path, so it can never report a function that has moved or gone.
 */
export interface IndexStore extends Disposable {
  /** Returns the functions of each known file content among `contents`. Absent ones are missing from the map. */
  readFiles(contents: readonly string[]): Map<string, readonly FunctionInFile[]>;
  /** Saves parsed files atomically. */
  writeFiles(files: ReadonlyMap<string, readonly FunctionInFile[]>): void;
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

/** Whether a file operation failed because the file does not exist. */
export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
