// Reads the current source tree through Git: which files to index, and which have changed.

import { createHash } from "node:crypto";
import { join } from "node:path";
import { git } from "../../git.ts";
import { readIfPresent } from "../../shared/files.ts";
import { EXTRACTOR_ID, extractFunctions, syntaxError } from "./extract.ts";
import type { IndexedFunction } from "./matching.ts";
import { type FunctionInFile, IncompleteCheckError, type IndexStore } from "./ports.ts";

/** Fork-owned code. Only functions in here are checked; the rest of the tree is what they are compared with. */
const CHECKED_ROOT = "inferOS/";

const SOURCE_FILE = /\.(ts|tsx|mts|cts)$/;

const EXCLUDED = [
  // Declarations and generated or built code
  /\.d\.[mc]?ts$/,
  /\.gen\.tsx?$/,
  /(^|\/)(generated|dist|node_modules|\.wrangler)\//,
  // Code copied from elsewhere
  /(^|\/)(vendor|third_party)\//,
  /^packages\/bundled-blueprints\/blueprints\/[^/]+\/files\//,
  // Tests, whose cases are meant to resemble each other
  /\.(test|spec|eval|stories)\.tsx?$/,
  /(^|\/)(__tests__|__fixtures__|test|tests|fixtures|testdata)\//,
  // Deliberate duplicates, used to calibrate this tool
  /^inferOS\/tooling\/duplicates\/calibration\//,
  // Implementations that are broken on purpose, to prove that the tests can fail
  /^inferOS\/tooling\/deep-interfaces\/subjects\.ts$/,
];

/** A comment near the top of a file saying that a program wrote it. */
const GENERATED_HEADER = /^\s*(\/\/|\/?\*).*(@generated|do not edit)/im;

/** Whether a path belongs in the index. */
export function isIndexedPath(path: string): boolean {
  return SOURCE_FILE.test(path) && !EXCLUDED.some((pattern) => pattern.test(path));
}

/** Whether a file declares itself generated within its first ten lines. */
export function isMarkedGenerated(source: string): boolean {
  return GENERATED_HEADER.test(source.split("\n", 10).join("\n"));
}

/**
 * Whether a file in `inferOS/tooling/` holds test cases without being named as a test: it imports an
 * assertion library. Elsewhere that would be a way around the check. A change in tooling needs a
 * maintainer.
 */
export function isToolingTest(path: string, source: string): boolean {
  return (
    path.startsWith("inferOS/tooling/") && /^import .* from ["'](node:assert(\/strict)?|vitest)["']/m.test(source)
  );
}

/** Whether functions in this file are checked, rather than only compared with. */
export function isCheckedPath(path: string): boolean {
  return path.startsWith(CHECKED_ROOT);
}

function readGit(root: string, ...args: string[]): string {
  try {
    return git(root, args);
  } catch (error) {
    throw new IncompleteCheckError(`git ${args[0]} failed`, { cause: error });
  }
}

const paths = (output: string) => output.split("\0").filter((path) => path !== "");

/** The top folder of the worktree that contains `directory`. */
export function repositoryRoot(directory: string): string {
  return readGit(directory, "rev-parse", "--show-toplevel");
}

/** Files that differ from where this branch left `base`, including uncommitted and untracked ones. */
export function changedFiles(root: string, base: string): Set<string> {
  const commit = readGit(root, "rev-parse", "--verify", "--end-of-options", `${base}^{commit}`);
  const fork = readGit(root, "merge-base", commit, "HEAD");
  const changed = readGit(root, "diff", "--name-only", "-z", fork);
  const untracked = readGit(root, "ls-files", "-z", "--others", "--exclude-standard");
  return new Set([...paths(changed), ...paths(untracked)]);
}

/** Identifies what parsing a file depends on: its content, whether it may hold JSX, and the extractor. */
function contentId(file: string, source: string): string {
  return createHash("sha256").update(`${EXTRACTOR_ID} ${file.endsWith(".tsx")}\n`).update(source).digest("hex");
}

/**
 * Extracts every indexable function from the files as they are on disk now, so moved and deleted
 * functions need no clean-up. The store saves parsing files that have not changed.
 */
export function readTree(root: string, store: IndexStore): IndexedFunction[] {
  const listed = paths(readGit(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"));
  const sources: { file: string; source: string; content: string }[] = [];
  // A file with merge conflicts is listed once per side.
  for (const file of [...new Set(listed)].filter(isIndexedPath).toSorted()) {
    const source = readIfPresent(join(root, file)); // Git still lists a file whose deletion is not staged.
    if (source === undefined || isMarkedGenerated(source) || isToolingTest(file, source)) continue;
    if (isCheckedPath(file)) {
      const error = syntaxError(file, source);
      if (error) throw new IncompleteCheckError(`${file} does not parse: ${error}`);
    }
    sources.push({ file, source, content: contentId(file, source) });
  }

  const known = store.readFiles([...new Set(sources.map(({ content }) => content))]);
  const parsed = new Map<string, readonly FunctionInFile[]>();
  for (const { file, source, content } of sources) {
    if (!known.has(content) && !parsed.has(content)) parsed.set(content, extractFunctions(file, source));
  }
  if (parsed.size > 0) store.writeFiles(parsed);
  return sources.flatMap(({ file, content }) =>
    (known.get(content) ?? parsed.get(content) ?? []).map((fn) => ({ file, ...fn })),
  );
}
