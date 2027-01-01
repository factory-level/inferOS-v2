# Repair evidence and budget

FAC-572 and FAC-573 need proof that a repair fixed a confirmed bug, within one budget. This is the
local record of that proof. It checks receipts, keeps the count across restarts and writes the text
for a pull request or a thread.

**It starts nothing and sends nothing.** No client, browser, test, merge or message runs from here.
The examples are synthetic.

## See it work

```sh
node inferOS/apps/repair-evidence/cli.ts demo
```

It exits with 0 if every scene ends as written by hand in
[`examples.ts`](../apps/repair-evidence/examples.ts), and 1 if not. Each receipt opens the file again,
as after a restart.

| Scene | What happens | Ends |
| --- | --- | --- |
| `incomplete` | The page and stored text look right, but the repair saves twice | `awaiting-fix` |
| `corrected` | A second repair passes on the same budget | `verified` |
| `merged` | The merged revision passes the same case | `closed` |
| `recurrence` | The failure returns after the merge | `reopened` |
| `exhausted` | Three repairs failed and a fourth is refused | `paused` |
| `protected` | A repair edits a requirement | `needs-review` |
| `stale` | The pull request has another commit | `awaiting-verification` |
| `unavailable` | The verifier could not run | `awaiting-verification` |

## Use your own receipts

Receipts are JSON, one per line. `example <scene>` prints a set to copy. The exact fields are in
[`records.ts`](../apps/repair-evidence/records.ts).

```sh
node inferOS/apps/repair-evidence/cli.ts example corrected > receipts.jsonl
node inferOS/apps/repair-evidence/cli.ts record --ledger repairs.sqlite < receipts.jsonl
node inferOS/apps/repair-evidence/cli.ts status --ledger repairs.sqlite --case case-draft-1
node inferOS/apps/repair-evidence/cli.ts handoff --ledger repairs.sqlite --case case-draft-1 --target pr
```

- `--head <commit>` names the current pull request commit. Without it, the output says that the
  commit was not compared.
- `--at <time>` uses another clock, for a replay. `status` then reports the clock as `supplied`. The
  examples are dated 2 December 2026, so without `--at 2026-12-02T09:20:00Z` their proof is stale.
- `--target thread` gives a shorter text with the thread's root. The `pr` text leaves the root out.

`record` stops at the first receipt it cannot accept. Receipts before it stay recorded, and sending
them again changes nothing.

| Exit | Meaning |
| --- | --- |
| 0 | Recorded, `verified` or `closed` |
| 1 | Refused, `triage`, `needs-review`, `reopened` or `paused` |
| 2 | Any other status, a malformed receipt, or the command could not run |

## Use a real browser run

The [Workshop journey](workshop-journey.md) can supply a `verification`. Give the case what `browser-case`
prints: the two fingerprints, the expected result and the neighbors. Once the `fix` is recorded, run the
journey's `demo --out <folder>` without a fault, in a clean worktree of each build: once on the faulty one,
once on the healthy one and twice on the repair. Then run this from the root of the repository that has the commits:

```sh
node inferOS/apps/repair-evidence/cli.ts browser-case
node inferOS/apps/repair-evidence/cli.ts browser --ledger repairs.sqlite --case <id> --run verify-1 \
  --actor <id> --session <id> --worktree <id> --check m0=passed \
  --faulty <folder> --healthy <folder> --repair <folder> --repair <folder> > verification.json
node inferOS/apps/repair-evidence/cli.ts record --ledger repairs.sqlite < verification.json
```

It reads the changed files and trees from Git and runs the protected files check itself. It makes no receipt for:

- a planted browser fault or stand-in pages
- another commit, test or fixture, or a plan that does not match its digest
- one run or workspace used twice
- a repair that is not built on the failing test, or builds whose journey code differs

A run without a verdict gives an `unavailable` receipt. A repair that still fails is recorded as failed. Only `demo` confirms the build with the launcher, so results of `run <manifest>` get no verdict.
`--check` results, the actor and the cost are what the caller says. Another journey needs its own mapping in
[`browser.ts`](../apps/repair-evidence/browser.ts).

## The receipts

| `kind` | Written by | Shows |
| --- | --- | --- |
| `case` | Triage | The confirmed failure, its neighbors, scope, owner and limits |
| `before-test` | Repairer | The frozen test failing on a checkpoint that adds only that test |
| `fix-start` | Repairer | An attempt, recorded before the client starts |
| `fix` | Repairer | The repair, cause and rollback, or that it failed or was interrupted |
| `verification` | Verifier | The same case on the faulty, healthy and repaired builds |
| `post-merge` | Verifier | The same case on the merged revision |

Three commits are easy to mix up:

- `baseCommit`: the healthy build, used as a control
- `candidateCommit`: the faulty build in which the failure was confirmed
- `repairCommit`: the proposed fix

Every receipt repeats the case, job, both builds and both fingerprints, and has its own `runId`. A
`fix` shares the `runId` of its `fix-start`.

## What counts as proof

- **Both observations.** What the page shows, and the stored value, revision and write count, must
  all match. The repair is replayed at least twice.
- **A valid comparison.** The verifier must see the original failure on the faulty build and the
  expected result on the healthy one. If not, the run says nothing about the repair.
- **Neighbors.** At least one adjacent case and one denied action must still behave as before.
- **Required checks.** A missing or unavailable one gives no verdict. Others are only reported.
- **Separate roles.** The verifier is read-only and shares no agent, session or worktree with the
  repairer.
- **Freshness.** A verification lasts 24 hours and covers one commit.
- **A real repair.** The healthy build, the faulty build and an earlier repair are refused.

A passing repair still gets `needs-review` if it changes a protected file, leaves the approved scope
or edits the failing regression. Later receipts cannot clear that, because **the ledger has no way to
record an approval**. The maintainer decides on the pull request.

For `boundary`, run the [protected files check](import-fences.md#protected-files) with the regression
checkpoint as `--base` and the repair as `--head`. Exit 0 is `clear`, 1 is `protected` and 2 is
`unavailable`.

## The budget

[`nextStep`](../domains/agent-budget/index.ts) decides, as it does for [retry limits](retry-limits.md):
3 attempts, 30 minutes, a stop when the same failure comes back, and an optional cost cap. A case can
lower the attempts and time, never raise them.

- The before-test, repairs and verifications share the time and cost. Merged runs do not count.
- An interrupted attempt counts. An open one uses time until its end is recorded.
- A pass that arrives after the time ran out does not count.
- An unknown cost is reported as unknown. It cannot trigger the cap, but attempts and time still apply.
- A failed verification or a recurrence returns to the same budget.
- A case under a new name is refused if it has the same issue, thread, or faulty build and test.

There is no command to extend a budget here. A paused case keeps its receipts, and the maintainer
decides what happens next.

## What it cannot tell

- **Whether a receipt is true.** Nothing is signed, and only `browser` looks commits up in Git. One writer
  could invent both roles, or edit a `result.json` before it is read.
- **Whether the budget is the only one.** The count lives in the ledger file. A new file starts again,
  so keep one outside the worktrees.
- **Whether a runner obeyed.** It refuses the next receipt, but cannot stop a client. Its record is
  also separate from the one that `tooling/agent-task` keeps.
- **Whether a repair only undid a planted fault.** It compares whole builds, not patches.
- **Whether text is private.** It refuses links, paths, addresses, markup and long tokens. It cannot
  recognize a name or a customer's words, so read the handoff before you post it.

Still open in FAC-572 and FAC-573: starting the repair and verifier sessions, a Chromium run for a real
reported bug, posting to and reading back from Slack, and a run on a really merged commit.
