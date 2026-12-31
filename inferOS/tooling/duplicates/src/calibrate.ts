#!/usr/bin/env node
// Scores the labelled pairs with every candidate model. For each it chooses a threshold on the
// `tune` pairs and then reports the errors on the `report` pairs, which played no part in the choice.
//
//   node src/calibrate.ts            compare the models already downloaded
//   node src/calibrate.ts --download  fetch the missing ones first

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cacheDirectory } from "./cache-directory.ts";
import { chooseThreshold, errorsAt, type ScoredPair } from "./calibration.ts";
import { extractFunctions } from "./extract.ts";
import { similarity } from "./matching.ts";
import { downloadModel } from "./model-files.ts";
import { CANDIDATES } from "./models.ts";
import { createOnnxEmbedder } from "./onnx-embedder.ts";
import type { Embedder } from "./ports.ts";

const FOLDER = join(import.meta.dirname, "..", "calibration");

/** Reads the pairs in one file. Each property of its `pairs` object holds two functions. */
async function readPairs(split: string, label: string): Promise<{ name: string; texts: [string, string] }[]> {
  const file = join(FOLDER, split, `${label}.ts`);
  const byPair = Map.groupBy(extractFunctions(file, await readFile(file, "utf8")), (fn) => fn.symbol.split(".")[1] ?? "");
  return [...byPair].map(([name, functions]) => {
    // Helpers nested inside a pair's functions are extracted too, with longer symbols.
    const [first, second, ...rest] = functions.filter((fn) => fn.symbol.split(".").length === 3);
    if (!first || !second || rest.length > 0) throw new Error(`${file}: ${name} must hold exactly two functions`);
    return { name, texts: [first.text, second.text] };
  });
}

async function score(split: string, embedder: Embedder): Promise<ScoredPair[]> {
  const scored: ScoredPair[] = [];
  for (const label of ["duplicate", "unrelated"]) {
    for (const { name, texts } of await readPairs(split, label)) {
      const [a, b] = [await embedder.embed(texts[0]), await embedder.embed(texts[1])];
      scored.push({ name, duplicate: label === "duplicate", similarity: similarity(a, b) });
    }
  }
  return scored;
}

const cache = cacheDirectory();
for (const [name, model] of Object.entries(CANDIDATES)) {
  if (process.argv.includes("--download")) await downloadModel(cache, model);
  const embedder = createOnnxEmbedder(cache, model);
  const tune = await score("tune", embedder);
  const report = await score("report", embedder);
  const threshold = chooseThreshold(tune);
  console.log(JSON.stringify({ model: name, threshold, tune, report, errors: errorsAt(threshold, report) }, null, 2));
}
