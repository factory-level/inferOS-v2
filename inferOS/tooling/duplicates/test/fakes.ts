import type { IndexedFunction } from "../src/matching.ts";
import type { Embedder, IndexStore } from "../src/ports.ts";

/** A store in memory that also records how often it was written. */
export function memoryStore(): IndexStore & { readonly rows: Map<string, Float32Array>; writes: number } {
  const rows = new Map<string, Float32Array>();
  return {
    rows,
    writes: 0,
    readFiles: () => new Map(),
    writeFiles() {},
    read: (modelId, fingerprints) =>
      new Map(
        fingerprints.flatMap((fingerprint) => {
          const vector = rows.get(`${modelId} ${fingerprint}`);
          return vector ? [[fingerprint, vector]] : [];
        }),
      ),
    write(modelId, vectors) {
      this.writes++;
      for (const [fingerprint, vector] of vectors) rows.set(`${modelId} ${fingerprint}`, vector);
    },
    [Symbol.dispose]() {},
  };
}

/** Embeds text as its word counts, hashed into a few dimensions: equal text scores 1, different text less. */
export function wordEmbedder(modelId = "words"): Embedder & { readonly seen: string[] } {
  const seen: string[] = [];
  return {
    modelId,
    seen,
    async embed(text) {
      seen.push(text);
      const vector = new Float32Array(256);
      for (const word of text.match(/\w+|[^\s\w]/g) ?? []) {
        let hash = 7;
        for (const character of word) hash = (hash * 31 + character.charCodeAt(0)) % 256;
        vector[hash] = (vector[hash] ?? 0) + 1;
      }
      const length = Math.hypot(...vector);
      return vector.map((value) => value / length);
    },
  };
}

/** A function record whose fingerprint is simply its text. */
export function fakeFunction(file: string, symbol: string, text: string, line = 1): IndexedFunction {
  return { file, symbol, text, line, endLine: line + 2, fingerprint: text };
}
