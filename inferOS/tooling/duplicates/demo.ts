#!/usr/bin/env node

// Shows law 2 working with the real model, one acceptance criterion at a time, in a throwaway
// repository that holds copies of real upstream files:
//   node inferOS/tooling/duplicates/demo.ts rename | stale | incomplete
// Output after a `$` line is real. Exits 1 if any step does not do what it should.
// Needs the model: node inferOS/tooling/duplicates/src/cli.ts download

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dirname, "src", "cli.ts");
const SOURCE = join(import.meta.dirname, "..", "..", "..");
const EXISTING = "packages/gatekeeper-google/src/auth-retry.ts";
/** More upstream code to compare with. Few files, so that the demo is quick on a device without an index. */
const OTHERS = ["text-budget", "positive-int", "http-errors", "cursors"].map((name) => `packages/gatekeeper-kit/src/${name}.ts`);
const EDITED = "inferOS/domains/sync/schedule.ts";

/** `backoffDelayMs` from auth-retry.ts with other names and another structure. */
const RESTRUCTURED = `
const FIRST_WAIT = 500;
const LONGEST_WAIT = 10_000;

export function pauseBeforeNextTry(tries: number, serverHint: string | null): number {
  const hinted = serverHint ? Number.parseInt(serverHint, 10) : Number.NaN;
  if (Number.isNaN(hinted)) {
    const ceiling = Math.min(LONGEST_WAIT, FIRST_WAIT * Math.pow(2, tries));
    return ceiling * Math.random();
  }
  return hinted * 1000 > LONGEST_WAIT ? LONGEST_WAIT : hinted * 1000;
}
`;

/** The same shape as `backoffDelayMs`, for a different job. */
const LOOKALIKE = `
const PAGE_ROWS = 50;
const MOST_ROWS = 1_000;

export function firstVisibleRow(page: number, anchor: string | null): number {
  if (anchor) {
    const row = parseInt(anchor, 10);
    if (!Number.isNaN(row)) return Math.max(row - PAGE_ROWS / 2, 0);
  }
  const last = Math.max(MOST_ROWS - PAGE_ROWS, 0);
  return Math.min(page * PAGE_ROWS, last);
}
`;

const sandbox = mkdtempSync(join(tmpdir(), "inferos-duplicates-demo-"));
const repo = join(sandbox, "repo");

function say(text: string): void {
  console.log(`\n# ${text}`);
}

function expect(what: string, ok: boolean): void {
  console.log(`${ok ? "ok" : "NOT OK"}: ${what}`);
  if (!ok) process.exitCode = 1;
}

function write(path: string, text: string): void {
  const target = join(repo, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

/** Runs the check, prints it with its output, and compares its exit code. */
function check(expected: number, env: Record<string, string> = {}): string {
  const args = ["check", "--changed", "HEAD", "--max-new", "1000"];
  const { status, stdout } = spawnSync(process.execPath, [CLI, ...args], {
    cwd: repo,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  console.log(`$ duplicates ${args.join(" ")}\n${stdout.trimEnd()}\n[exit ${status}]`);
  expect(`exit code is ${expected}`, status === expected);
  return stdout;
}

const demos: Record<string, () => void> = {
  rename() {
    say(`The existing helper, in ${EXISTING}`);
    console.log(/function backoffDelayMs[\s\S]*?\n}/.exec(readFileSync(join(repo, EXISTING), "utf8"))?.[0]);
    say(`An edit adds a renamed and restructured copy to ${EDITED}`);
    console.log(RESTRUCTURED.trim());
    write(EDITED, RESTRUCTURED);
    const output = check(1);
    expect("names both files and the existing function", [EDITED, EXISTING, "backoffDelayMs"].every((s) => output.includes(s)));
    say("Corrected: an unrelated function of similar shape instead");
    console.log(LOOKALIKE.trim());
    write(EDITED, LOOKALIKE);
    check(0);
  },
  stale() {
    write(EDITED, RESTRUCTURED);
    say("The copy is found where the existing function is now");
    check(1);
    const moved = "packages/gatekeeper-google/src/backoff.ts";
    say(`Move the existing file to ${moved}`);
    renameSync(join(repo, EXISTING), join(repo, moved));
    const output = check(1);
    expect("names the new place and not the old one", output.includes(moved) && !output.includes(EXISTING));
    say("Delete it. The remaining function must not match its old self, or itself");
    rmSync(join(repo, moved));
    check(0);
  },
  incomplete() {
    write(EDITED, RESTRUCTURED);
    say("With the index and the model available, the check reaches a verdict");
    check(1);
    say("With no index and no model on the device, it does not pass");
    check(2, { INFEROS_DUPLICATES_CACHE: join(sandbox, "empty") });
    say("With a damaged index, it does not pass either");
    mkdirSync(join(sandbox, "damaged"));
    writeFileSync(join(sandbox, "damaged", "index-v1.sqlite"), "not a database ".repeat(100));
    check(2, { INFEROS_DUPLICATES_CACHE: join(sandbox, "damaged") });
  },
};

const demo = demos[process.argv[2] ?? ""];
if (!demo) {
  console.error(`usage: demo.ts ${Object.keys(demos).join(" | ")}`);
  process.exitCode = 2;
} else {
  try {
    for (const file of [EXISTING, ...OTHERS]) write(file, readFileSync(join(SOURCE, file), "utf8"));
    write("inferOS/tooling/duplicates/accepted.json", '{ "accepted": [] }');
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
    git("init", "--quiet");
    git("add", ".");
    git("-c", "user.name=Demo", "-c", "user.email=demo@example.com", "commit", "--quiet", "--message=base");
    demo();
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}
