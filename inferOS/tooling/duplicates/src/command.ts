// The command line: parses arguments and connects the adapters to the check.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseAcceptances } from "./acceptances.ts";
import { cacheDirectory } from "./cache-directory.ts";
import { checkDuplicates, updateIndex } from "./check.ts";
import { downloadModel } from "./model-files.ts";
import { MODEL } from "./models.ts";
import { createOnnxEmbedder } from "./onnx-embedder.ts";
import { type Embedder, IncompleteCheckError, type IndexStore } from "./ports.ts";
import { formatIncomplete, formatJson, formatText } from "./report.ts";
import { changedFiles, isCheckedPath, readTree, repositoryRoot } from "./source-tree.ts";
import { openSqliteStore } from "./sqlite-store.ts";

/** What the exit code says. Anything but `clean` must block. */
export const EXIT = { clean: 0, duplicates: 1, incomplete: 2 } as const;

const USAGE = `usage:
  duplicates check --all              check every inferOS function (CI)
  duplicates check --changed <base>   check inferOS files changed since <base> (hooks)
  duplicates index                    embed whatever is missing, without checking
  duplicates download                 fetch and verify the embedding model
options:
  --json            machine-readable result
  --max-new <n>     with check: refuse to embed more than n functions (default 200 with --changed)`;

const ACCEPTED_FILE = "inferOS/tooling/duplicates/accepted.json";

/** Enough for a large edit; a cold index has thousands. */
const HOOK_MAX_NEW = 200;

/** The parts of the outside world that tests replace. */
export interface Environment {
  readonly directory: string;
  readonly store: () => IndexStore;
  readonly embedder: Embedder;
  readonly threshold: number | null;
  readonly download: () => Promise<void>;
  readonly print: (line: string) => void;
  readonly progress: (line: string) => void;
}

/** The real environment. */
export function deviceEnvironment(): Environment {
  const cache = cacheDirectory();
  return {
    directory: process.cwd(),
    store: () => openSqliteStore(join(cache, "index-v1.sqlite")),
    embedder: createOnnxEmbedder(cache, MODEL),
    threshold: MODEL.threshold,
    download: () => downloadModel(cache, MODEL),
    print: (line) => console.log(line),
    progress: (line) => console.error(line),
  };
}

function parseCount(value: string): number {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0) throw new IncompleteCheckError(`--max-new needs a whole number, not "${value}"`);
  return count;
}

async function execute(args: readonly string[], env: Environment): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      all: { type: "boolean", default: false },
      changed: { type: "string" },
      json: { type: "boolean", default: false },
      "max-new": { type: "string" },
    },
  });
  const [command] = positionals;
  const onProgress = (done: number, total: number) => env.progress(`embedded ${done} of ${total}`);

  if (positionals.length !== 1) throw new IncompleteCheckError(USAGE);
  if (command === "download") {
    await env.download();
    return EXIT.clean;
  }

  const root = await repositoryRoot(env.directory);
  if (command === "index") {
    using store = env.store();
    const { stats } = await updateIndex({ tree: await readTree(root, store), store, embedder: env.embedder, onProgress });
    env.print(`indexed ${stats.distinct} functions, ${stats.embedded} new, in ${Math.round(stats.milliseconds)} ms`);
    return EXIT.clean;
  }

  if (command !== "check" || values.all === (values.changed !== undefined)) throw new IncompleteCheckError(USAGE);
  if (env.threshold === null) throw new IncompleteCheckError("the model has not been calibrated");
  const changed = values.changed === undefined ? undefined : await changedFiles(root, values.changed);
  const maxNew = values["max-new"] === undefined ? undefined : parseCount(values["max-new"]);
  const acceptances = parseAcceptances(await readFile(join(root, ACCEPTED_FILE), "utf8"));
  using store = env.store();
  const tree = await readTree(root, store);
  const result = await checkDuplicates({
    tree,
    isChecked: ({ file }) => isCheckedPath(file) && (changed === undefined || changed.has(file)),
    store,
    embedder: env.embedder,
    threshold: env.threshold,
    acceptances,
    maxNew: maxNew ?? (changed ? HOOK_MAX_NEW : Infinity),
    onProgress,
  });
  env.print(values.json ? formatJson(result) : formatText(result));
  return result.findings.length === 0 ? EXIT.clean : EXIT.duplicates;
}

/** Runs one command and returns its exit code. Any failure to reach a verdict is `incomplete`. */
export async function runCommand(args: readonly string[], env: Environment): Promise<number> {
  try {
    return await execute(args, env);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    env.print(formatIncomplete(reason, args.includes("--json")));
    return EXIT.incomplete;
  }
}
