# Trials and replayable failures

FAC-569 and FAC-570. [`apps/trial-replay`](../apps/trial-replay/trials.ts) runs five kinds of trial side by
side on one build, then reduces a failure to a short case that anyone can replay.

**What is simulated.** The only driver here is [`simulated.ts`](../apps/trial-replay/simulated.ts): the real
drafts service and editor on an in-memory database, with made-up builds, text and a planted fault. There is
no page and no Chromium. Its reports say `simulated: true` and `browserProof: false`. It shows that the
runner and the reducer work, and nothing about Workshop.

[Browser trials](browser-trials.md) use the same [`runner.ts`](../apps/trial-replay/runner.ts) and
[`proof.ts`](../apps/trial-replay/proof.ts) in Chromium, with their own actions and rules.

## Run it

From the repository root. Each command exits 0 for a pass, 1 if a case or step did not go as expected and 2
if it could not run.

```sh
# Every step below. Writes report.json and case.json to a new folder and prints the replay command
node inferOS/apps/trial-replay/cli.ts demo --out /tmp/trial-demo
# Twice on the candidate and once on the base, all from fresh state
node inferOS/apps/trial-replay/cli.ts replay /tmp/trial-demo/case.json --digest <digest>
```

The planted fault keeps the old body when title and body change in the same save. The page says that it
saved, and after a reload the old body is back, on screen and in storage.

## Trials

| Role | What its script does |
|---|---|
| `directed` | Edit, save, reload |
| `explorer` | Likely detours in an order that depends on the seed, then edit, save, reload |
| `randomized` | Random edits, clicks, keyboard saves, retries, reloads and changes of draft |
| `recovery` | Lost answer and retry, server restart, permission revoked and granted |
| `regression` | Past failures from the manifest, then the neighboring drafts |

- **Isolation.** Each trial has its own run ID, context and storage. A session that reuses either, or does
  not start with exactly the fixture, stops before its first action.
- **Budgets.** Each trial has an action and a time limit. The run limits workers, total actions and model
  calls. A manifest that could exceed the totals is refused, so one trial cannot use up another's share.
- **Cancelling.** `cancel(runId)` stops one trial, even if its driver hangs. The others carry on.
- **Cleanup.** If a session will not close, its worker opens no more sessions.
- **Actions** are recorded as they happen: `performed`, `unavailable` if the page did not offer it, or
  `unknown` if the run ended before the driver answered.

[`assertions.ts`](../apps/trial-replay/assertions.ts) works out what must be true from those actions: a saved
value survives a reload, a save and its retries write once, and nothing is saved after a revocation.

| Ending | Meaning |
|---|---|
| `completed` | At least one rule was checked and all held |
| `nothing_checked` | The actions gave no reason to check a rule. Not a pass |
| `failed` | A rule broke. Unconfirmed until it is reduced |
| `budget_stop`, `cancelled` | Stopped early |
| `mismatch` | Another build or fixture was running |
| `infrastructure_error` | A code for the part that failed, never the driver's own text |

Failures with the same rule and the same wrong fields become one finding, which keeps the evidence of every
trial. That is a guess that they share a cause: two faults can look alike.

## Reduce and replay

1. The recorded actions run twice on the candidate. Both must show the same failure, values included.
2. They run on the base. If it passes, this is a `regression`. If it fails alike, it is a `failing_base`.
3. Actions are left out while the failure stays the same, up to `maxReplays`. `minimal: false` means that the
   limit came first.
4. The shorter sequence goes through steps 1 and 2 again, and the case is frozen.

Anything else gives no case: `intermittent`, `not_reproduced`, `control_differs` or `unavailable`.

Keep the **digest** apart from the case. `openCase` refuses a case that no longer matches it. After a repair,
`compareCase` runs the same steps on the new build, labelled `comparison`, and `objectionsTo` lists why a
result does not count: changed case, expectation or fixture, unrelated revision, stale result or not passed.

## Plug in a browser

Implement `TrialDriver` from [`contract.ts`](../apps/trial-replay/contract.ts) and pass it to
`startTrials(manifest, driver)`, `reduceTrial` and `runCommand(args, print, driver)`.

- `open` makes a new browser context on new storage and puts the fixture in it.
- `identity` comes from the running build. Do not copy the requested revision into it.
- `perform` returns `unavailable` when the control is not offered. It stops when `signal` aborts.
- `observe` waits for the page to settle, then reads the screen from the page, and `persisted` and `writes`
  through a second database connection.
- Give the manifest the real revisions, build fingerprints and case references.

Everything returned is validated, and unknown fields are refused. Text that is not in the fixture is
described by its length and never copied.

For a model planner, set `planner` in the manifest to its client, model and effort and pass `modelPlanner`.
It may choose only actions that the fixture allows. Replays never call it.

## Not covered

- No Chromium run, Workshop build, worktree per trial or Slack event. The thread reference is made up.
- No model planner is included, and a model's price is reported as unknown.
- The manifest is checked for its format and limits. Nothing here checks who approved it.
- A driver states its own identity. A wrong driver could claim to be Chromium.
- The command line replays simulated cases only. A Chromium case needs `runCommand` with its driver.
