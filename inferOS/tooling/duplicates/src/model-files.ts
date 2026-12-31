// Downloads a pinned model once, and verifies its files every time they are used.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Model, type ModelFile, modelFiles } from "./models.ts";
import { hasCode } from "../../shared/files.ts";
import { IncompleteCheckError } from "./ports.ts";

async function sha256(path: string): Promise<string | undefined> {
  const hash = createHash("sha256");
  try {
    await pipeline(createReadStream(path), hash);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
  return hash.digest("hex");
}

/** Where a model's files live under the cache folder. */
export function modelDirectory(cache: string, model: Model): string {
  return join(cache, "models", model.repository.replaceAll("/", "--"), model.revision);
}

/** Checks every file of the model against its pinned checksum and returns the folder they are in. */
export async function verifiedModelDirectory(cache: string, model: Model): Promise<string> {
  const directory = modelDirectory(cache, model);
  for (const file of modelFiles(model)) {
    const actual = await sha256(join(directory, file.path));
    if (actual === undefined) {
      throw new IncompleteCheckError(`the embedding model is not on this device. Run the "download" command first.`);
    }
    if (actual !== file.sha256) {
      throw new IncompleteCheckError(`${file.path} of ${model.repository} does not match its pinned checksum`);
    }
  }
  return directory;
}

async function download(model: Model, file: ModelFile, target: string, fetcher: typeof fetch): Promise<void> {
  const url = `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.path}`;
  const response = await fetcher(url);
  if (!response.ok || !response.body) {
    throw new IncompleteCheckError(`downloading ${file.path} failed with status ${response.status}`);
  }
  await mkdir(dirname(target), { recursive: true });
  const partial = `${target}.${process.pid}.partial`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    const actual = await sha256(partial);
    if (actual !== file.sha256) {
      throw new IncompleteCheckError(`${file.path} of ${model.repository}: expected SHA-256 ${file.sha256}, got ${actual}`);
    }
    await rename(partial, target);
  } finally {
    await rm(partial, { force: true });
  }
}

/** Downloads whichever files are missing or wrong. A file is only put in place once its checksum matches. */
export async function downloadModel(cache: string, model: Model, fetcher: typeof fetch = fetch): Promise<void> {
  const directory = modelDirectory(cache, model);
  for (const file of modelFiles(model)) {
    const target = join(directory, file.path);
    if ((await sha256(target)) !== file.sha256) await download(model, file, target, fetcher);
  }
}
