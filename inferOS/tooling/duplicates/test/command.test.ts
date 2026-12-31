// Runs the whole command on a small real Git repository, with only the model replaced.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";
import { type Environment, EXIT, runCommand } from "../src/command.ts";
import { IncompleteCheckError } from "../src/ports.ts";
import { openSqliteStore } from "../src/sqlite-store.ts";
import { wordEmbedder } from "./fakes.ts";

const HELPER = "export function clamp(n: number, low: number, high: number) { if (low > high) throw new RangeError(); return Math.min(Math.max(n, low), high); }";
const RENAMED = "export function limit(x: number, a: number, b: number) { if (a > b) throw new RangeError(); return Math.min(Math.max(x, a), b); }";
const UNRELATED = "export function label(user: User) { return `${user.first} ${user.last}`.trim().toLowerCase().normalize().replaceAll(\"-\", user.separator); }";

// These start Git and Node many times, which is slow while other agents keep the machine busy.
vi.setConfig({ testTimeout: 30_000 });

let root: string;
let printed: string[];

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { cwd: root });

function put(path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function run(args: string[], overrides: Partial<Environment> = {}): Promise<number> {
  printed = [];
  return runCommand(args, {
    directory: root,
    store: () => openSqliteStore(join(root, ".git", "index.sqlite")),
    embedder: wordEmbedder(),
    threshold: 0.95,
    download: async () => {},
    print: (line) => printed.push(line),
    progress: () => {},
    ...overrides,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "duplicates-repo-"));
  git("init", "--quiet", "--initial-branch=main");
  put("inferOS/tooling/duplicates/accepted.json", '{ "accepted": [] }');
  put("packages/kit/src/clamp.ts", HELPER);
  put("inferOS/domains/label.ts", UNRELATED);
  git("add", ".");
  git("commit", "--quiet", "--message=base");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("passes a clean tree and blocks a renamed copy, naming both places", async () => {
  assert.equal(await run(["check", "--all"]), EXIT.clean);

  put("inferOS/domains/limit.ts", RENAMED); // still untracked, as after an agent's edit
  assert.equal(await run(["check", "--changed", "HEAD"]), EXIT.duplicates);
  assert.match(printed.join("\n"), /inferOS\/domains\/limit\.ts:1 limit\n {2}resembles packages\/kit\/src\/clamp\.ts:1 clamp /);
});

test("follows a moved function and forgets a deleted one", async () => {
  put("inferOS/domains/limit.ts", RENAMED);
  assert.equal(await run(["check", "--all"]), EXIT.duplicates);

  renameSync(join(root, "packages/kit/src/clamp.ts"), join(root, "packages/kit/src/range.ts"));
  assert.equal(await run(["check", "--all"]), EXIT.duplicates);
  assert.match(printed.join("\n"), /range\.ts/);
  assert.doesNotMatch(printed.join("\n"), /clamp\.ts/);

  rmSync(join(root, "packages/kit/src/range.ts"));
  assert.equal(await run(["check", "--all"]), EXIT.clean);
});

test("with --changed, checks only files changed since the base", async () => {
  put("inferOS/domains/limit.ts", RENAMED);
  git("add", ".");
  git("commit", "--quiet", "--message=copy");
  assert.equal(await run(["check", "--changed", "HEAD"]), EXIT.clean);
  assert.equal(await run(["check", "--changed", "HEAD~1"]), EXIT.duplicates);
});

test("reports incomplete whenever it cannot reach a verdict", async () => {
  const unavailable = async (): Promise<Float32Array> => {
    throw new IncompleteCheckError("the embedding model is not on this device");
  };
  const cases: [string, string[], Partial<Environment>][] = [
    ["missing model", ["check", "--all"], { embedder: { modelId: "none", embed: unavailable } }],
    ["not calibrated", ["check", "--all"], { threshold: null }],
    ["cold index in a hook", ["check", "--changed", "HEAD", "--max-new", "1"], {}],
    ["unknown base", ["check", "--changed", "no-such-branch"], {}],
    ["no scope", ["check"], {}],
    ["both scopes", ["check", "--all", "--changed", "HEAD"], {}],
    ["unknown option", ["check", "--al"], {}],
  ];
  for (const [name, args, overrides] of cases) {
    assert.equal(await run(args, overrides), EXIT.incomplete, name);
    assert.match(printed.join("\n"), /incomplete/, name);
  }

  put("inferOS/domains/broken.ts", "export function broken( {");
  assert.equal(await run(["check", "--all", "--json"]), EXIT.incomplete);
  assert.match(printed.join(), /"status":"incomplete"/);
});

test("the program itself exits with 2, not 1, when it cannot run", () => {
  const cli = join(import.meta.dirname, "..", "src", "cli.ts");
  const { status } = spawnSync(process.execPath, [cli, "check", "--all"], { cwd: tmpdir(), encoding: "utf8" });
  assert.equal(status, EXIT.incomplete);
});
