#!/usr/bin/env node
// Scores the labelled pairs with the model and shows what each threshold gets wrong. The threshold is
// chosen on the `tune` pairs and on real matches in this repository. The `report` pairs only measure it.
//
//   node src/calibrate.ts

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cacheDirectory } from "./cache-directory.ts";
import { errorsAt, type ScoredPair } from "./calibration.ts";
import { extractFunctions } from "./extract.ts";
import { similarity } from "./matching.ts";
import { MODEL } from "./models.ts";
import { createOnnxEmbedder } from "./onnx-embedder.ts";
import type { Embedder } from "./ports.ts";

const FOLDER = join(import.meta.dirname, "..", "calibration");

interface Pair {
  readonly name: string;
  readonly texts: readonly [string, string];
  /** Whether the check skips one of the two for its size, so that it can never report the pair. */
  readonly tooSmall: boolean;
}

/** Reads the pairs in one file. Each property of its `pairs` object holds two functions. */
async function readPairs(split: string, label: string): Promise<Pair[]> {
  const file = join(FOLDER, split, `${label}.ts`);
  const source = await readFile(file, "utf8");
  const indexed = new Set(extractFunctions(file, source).map((fn) => fn.fingerprint));
  const byPair = Map.groupBy(extractFunctions(file, source, 1), (fn) => fn.symbol.split(".")[1] ?? "");
  return [...byPair].map(([name, functions]) => {
    // Helpers nested inside a pair's functions are extracted too, with longer symbols.
    const [first, second, ...rest] = functions.filter((fn) => fn.symbol.split(".").length === 3);
    if (!first || !second || rest.length > 0) throw new Error(`${file}: ${name} must hold exactly two functions`);
    const tooSmall = !indexed.has(first.fingerprint) || !indexed.has(second.fingerprint);
    return { name, texts: [first.text, second.text], tooSmall };
  });
}

async function score(split: string, embedder: Embedder): Promise<ScoredPair[]> {
  const scored: ScoredPair[] = [];
  for (const label of ["duplicate", "unrelated"]) {
    for (const { name, texts, tooSmall } of await readPairs(split, label)) {
      if (tooSmall) {
        scored.push({ name: `${name} (too small to be checked)`, duplicate: label === "duplicate", similarity: 0 });
        continue;
      }
      const [a, b] = [await embedder.embed(texts[0]), await embedder.embed(texts[1])];
      scored.push({ name, duplicate: label === "duplicate", similarity: similarity(a, b) });
    }
  }
  return scored;
}

const THRESHOLDS = [0.86, 0.88, 0.9, 0.92, 0.94, 0.96];

const embedder = createOnnxEmbedder(cacheDirectory(), MODEL);
for (const split of ["tune", "report"]) {
  const pairs = await score(split, embedder);
  console.log(`\n${split}: ${pairs.length} pairs, half of them duplicates`);
  for (const pair of pairs.toSorted((a, b) => b.similarity - a.similarity)) {
    console.log(`  ${pair.similarity.toFixed(3)} ${pair.duplicate ? "duplicate" : "unrelated"} ${pair.name}`);
  }
  for (const threshold of THRESHOLDS) {
    const { missed, falseAlarms } = errorsAt(threshold, pairs);
    const mark = threshold === MODEL.threshold ? " <- in use" : "";
    console.log(`  at ${threshold.toFixed(2)}: ${missed.length} missed, ${falseAlarms.length} false alarms${mark}`);
  }
}
