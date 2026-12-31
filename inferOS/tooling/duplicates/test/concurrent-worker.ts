// One checking process for concurrency.test.ts: node concurrent-worker.ts <repository> <index> <ms per function>

import { setTimeout as sleep } from "node:timers/promises";
import { runCommand } from "../src/command.ts";
import { openSqliteStore } from "../src/sqlite-store.ts";
import { wordEmbedder } from "./fakes.ts";

const [directory = "", index = "", delay = "0"] = process.argv.slice(2);
const words = wordEmbedder();
process.exitCode = await runCommand(["check", "--all", "--json"], {
  directory,
  store: () => openSqliteStore(index),
  embedder: {
    modelId: words.modelId,
    async embed(text) {
      await sleep(Number(delay));
      return words.embed(text);
    },
  },
  threshold: 0.95,
  download: async () => {},
  print: (line) => console.log(line),
  progress: (line) => console.error(line),
});
