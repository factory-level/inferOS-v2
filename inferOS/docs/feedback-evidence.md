# Offline evidence and edit feedback

FAC-536 and FAC-537 have a local example for reviewing records. It runs a TypeScript 6
syntax check on a string in memory and compares JSON. **Every example checkout, receipt,
pipeline verdict and timing is synthetic.** No client, build, verifier or live advisory runs
in the app. The comparator never authorizes a merge.

From the repo root with installed dependencies, run each command separately.

```sh
node inferOS/apps/feedback-evidence/cli.ts positive
node inferOS/apps/feedback-evidence/cli.ts negative
node inferOS/apps/feedback-evidence/cli.ts corrected
node inferOS/apps/feedback-evidence/cli.ts incomplete
```

| Example | Expected result | Exit |
| --- | --- | --- |
| positive | Four matching normalized digests and a current example receipt | 0 |
| negative | Missing expression TS1109 with a reproduction command. The example types stage rises from 2 s to 8 s | 1 |
| corrected | Restored expression and original timing | 0 |
| incomplete | Unavailable parser and expired receipt. No code retry | 2 |

The clock in these examples is fixed at noon UTC on 31 December 2026. The printed
`elapsedMs` measures the local app. `head` identifies its checkout and `sourceRevision`
is null for uncommitted work or a changed HEAD. `commit` belongs to the records under review.
For supplied records, `inputSha256` identifies the exact UTF-8 JSON input.
The app consumes no retries and leaves the [actual hooks](verification.md#hooks) unchanged.
The current [stop handler](../tooling/verify/turn-budget.ts) can still send a client back
on the first incomplete result. Fixing that behavior needs separate review.

## Collect a pair in a future trusted run

`example-pair` prints the input shape. Keep actual records and output bytes local to an
authorized runner. Never include credentials, raw tool logs, user content or client settings.
Share only reviewed summaries. Base64 encodes bytes and provides no confidentiality.

1. Establish `profile` independently of either checkout. Pin the reviewed HEAD, tree, comparison
   base, upstream commit, SHA-256 of the lockfile and accepted advisories, OS/architecture/libc
   and CPU features in one platform ID, and exact tool versions. Pin the [model](duplicates.md)
   revision and aggregate digest of its files, and the initial index format, matching model
   revision, entry count and content digest. For multi-file digests use SHA-256 of compact
   UTF-8 JSON listing pairs of relative path and lowercase SHA-256 in path order.
   Use the same reviewed release ID and expected
   relative file list for both builds. Include `manifest.json` and every payload.
2. Prepare two fresh detached worktrees at that HEAD on separate isolated runners. Assign slots
   `a` and `b` and distinct run UUIDs. Verify pins in each, including installed dependency
   integrity. Give each its own writable caches initialized from verified setup artifacts.
   Save observed inputs separately. Keep sources fixed and check Git status before and after.
   Keep reports outside the checkouts and never apply local patches to the recorded revision.
3. Deny network access after setup and monitor attempted connections for each step and cache probe.
   Record an unknown count as null. Capture a cold run and a warm repeat per tree. Read
   `node inferOS/tooling/verify/cli.ts list` for the current plan. An authorized collector
   must capture every full stage except `dependencies` offline and a separate `build`.
   To reproduce a single offline check use `node inferOS/tooling/verify/cli.ts stage <id> --base <sha>`.
   This command emits raw results. Classify crashes as incomplete even for exit 1.
   Record each status, original exit, duration and network observation. For each authorized
   build use the pinned ID, a fresh output location and the complete file bytes as base64.
   The comparator sorts file names, parses the manifest JSON and drops only its top-level
   `createdAt` field. It hashes all other payload bytes as supplied.
4. Probe one cache in a separate disposable fixture. Record input and key digests and hit state
   for an initial miss, a warm hit, a changed input miss with a new key and a hit for the original
   unchanged input. Include all four observations and the connection count.
5. Obtain a separate, trusted `dependencies` result with UTC timestamp and matching pins.
   A missing or mismatched receipt, outage, future date or age of 24 hours or more leaves
   the combined comparison incomplete. **24 hours is an example policy pending agreement.**
   The offline verdict remains visible.
6. Supply the object containing `profile`, `a`, `b` and `advisory` to the app. It uses the
   current clock and checks consistency. Keep a failed or incomplete required result blocking.

```sh
node inferOS/apps/feedback-evidence/cli.ts example-pair
node inferOS/apps/feedback-evidence/cli.ts compare < pair.json
```

This comparison cannot authenticate a profile or a runner, enforce isolation, observe a cache,
verify that bytes came from the build or establish advisory trust. No two-checkout reference
run is attached. The current [pipeline](verification.md) still includes live dependencies.
Its operational split and any hook or CI changes require separate review.

## Collect waits

`example-timings` prints the series format. For each client, scenario and cache state,
start each sample clean. Time setup separately. Start a monotonic timer before the first edit
request and stop when the client receives the final actionable answer. Include every policy
and post-edit batch. Assign each attempt a unique number in its series. Record the actual tool,
normalized verifier exit, distinct changed fixture roles and stage outcomes. A hook exit of 2
can deliver a message, so it cannot supply that verdict.
Stop immediately at a denial. A missing check, incomplete batch or unavailable tool gives
no usable answer. Confirmed violations count as answers and appear separately.

Use one title edit, the same edit through the shell, a rename across title, display, edit
and export files, and a clean full run with no edits. In the latter, time the request to
the final answer and include all 22 stages. Incremental edits require exactly the six fast
stages. Record cache misses and warm checks independently, keeping the fixture and toolchain
fixed. Keep the reviewed revision, client version, command and host conditions with the data.

```sh
node inferOS/apps/feedback-evidence/cli.ts example-timings
node inferOS/apps/feedback-evidence/cli.ts timings < timings.json
```

[Timing rules](../libs/feedback-timing/SPEC.md) require 20 usable answers per group for p95.
Missing, repeated, short or interrupted series leave sampling incomplete. A complete sample
can contain code failures. The example budgets of 15 s median and 25 s p95 for edits and
300 s for both full-run statistics are proposals. The slowdown example uses both 1.5 times
and 1 s of growth. Timings remain advisory. A maintainer must agree budgets on stable hardware
before later runs compare against them. Both clients still need real measurements.
