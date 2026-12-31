// Several worktrees share one index, so separate processes must be able to build it together.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "vitest";
import { z } from "zod";

const verdict = z.object({
  findings: z.array(z.object({ symbol: z.string(), matches: z.array(z.object({ symbol: z.string() })) })),
});

/** More than one saved group, so that processes interleave their writes. */
const HELPERS = 150;

let root: string;
let index: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "duplicates-shared-"));
  index = join(root, ".git", "index.sqlite");
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  mkdirSync(join(root, "packages"));
  mkdirSync(join(root, "inferOS/tooling/duplicates"), { recursive: true });
  writeFileSync(join(root, "inferOS/tooling/duplicates/accepted.json"), '{ "accepted": [] }');
  for (let i = 0; i < HELPERS; i++) {
    const words = Array.from({ length: 8 }, (_, n) => `this.w${i}x${n}(${i * n})`).join(" + ");
    writeFileSync(join(root, `packages/helper${i}.ts`), `export function helper${i}() { return ${words}; }`);
  }
  // Copies the last helper, so a verdict on partial data would miss it.
  const last = Array.from({ length: 8 }, (_, n) => `this.w${HELPERS - 1}x${n}(${(HELPERS - 1) * n})`).join(" + ");
  writeFileSync(join(root, "inferOS/copy.ts"), `export function renamed() { return ${last}; }`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function start(delay: number) {
  const child = spawn(process.execPath, [join(import.meta.dirname, "concurrent-worker.ts"), root, index, String(delay)]);
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  const firstSave = new Promise<void>((resolve) => child.stderr.once("data", () => resolve()));
  const done = new Promise<{ code: number | null; output: string }>((resolve) =>
    child.on("close", (code) => resolve({ code, output })),
  );
  return { child, firstSave, done };
}

function assertFoundCopy({ code, output }: { code: number | null; output: string }) {
  assert.equal(code, 1, output);
  const { findings } = verdict.parse(JSON.parse(output));
  const pairs = findings.map((finding) => [finding.symbol, finding.matches[0]?.symbol]); // best match first
  assert.deepEqual(pairs, [["renamed", `helper${HELPERS - 1}`]]);
}

function assertIndexIsSound() {
  const db = new DatabaseSync(index);
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get()?.["integrity_check"], "ok");
    // The copy has the same normalized text as the helper, so they share one row.
    assert.equal(db.prepare("SELECT count(*) AS n FROM vectors").get()?.["n"], HELPERS);
  } finally {
    db.close();
  }
}

test("processes indexing at the same time all reach the full verdict", async () => {
  const results = await Promise.all([start(2), start(3), start(4)].map(({ done }) => done));
  results.forEach(assertFoundCopy);
  assertIndexIsSound();
}, 30_000);

test("a killed process gives no verdict and leaves a usable index", async () => {
  const { child, firstSave, done } = start(5);
  await firstSave;
  child.kill("SIGKILL");
  const killed = await done;
  assert.notEqual(killed.code, 0);
  assert.equal(killed.output, "");

  assertFoundCopy(await start(0).done);
  assertIndexIsSound();
}, 30_000);
