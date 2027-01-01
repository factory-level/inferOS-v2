# Browser trials and replay: proof

FAC-569 and FAC-570, 1 January 2027. How it works: [browser trials](../browser-trials.md) and
[trial replay](../trial-replay.md). Everything is synthetic. No model or provider was called.

**Result.** Five roles ran in Chromium on a real local Workshop. A planted browser fault was reduced from 6 steps
to 3 and replayed from fresh workspaces. Neither issue is fully met: see [Not proved](#not-proved).

## Revisions

| Revision | What it is |
|---|---|
| `00a3eab61` | Base |
| `947b80ed6` | The preserved draft, committed byte for byte |
| `e656c849b` | Fixes the lost key press below. All results here are from this one unless marked |

Changed: `apps/browser-trials/` (new), `apps/trial-replay/` (new `runner.ts` and `proof.ts`, shared by both kinds of
trial), `apps/workshop-journey/` (`main`, `report`, `run`, `stand-in.html`, new `command-line.ts`) and their docs. No
protected file, dependency or upstream code changed.

**Overlap.** The counter work (FAC-567, FAC-568) has uncommitted edits to `workshop-journey/observer.ts` and
`workshop-journey.test.ts`. This branch changes neither file.

## Real Workshop, Chromium 159.0.8154.6

`trials` is the shell function from [browser trials](../browser-trials.md#try-it-on-your-own-workshop). Node 24.19.0.

| Command | Expected | Observed |
|---|---|---|
| `trials run --fresh`, at `947b80ed6` | No finding, exit 0 | **False alarm** in `explorer`, exit 1 |
| `trials run --fresh`, first run | No finding, exit 0 | **No verdict**, exit 2. Four roles completed; the `regression` role's first API read failed before any action |
| `trials run --fresh`, second run | No finding, exit 0 | Five completed and isolated, exit 0 |
| `trials run --fresh --fault accept-unbound --cancel recovery` | Four fail, one cancelled, exit 1 | As expected. One finding, seen by four roles |
| `trials replay case.json --digest … --fresh --fault accept-unbound` | Two equal failures, control passes | As expected, exit 0 |
| `trials compare … --revision e656c849b…` | Passes without the fault | Passed, labelled a comparison, exit 0 |
| `trials compare … --revision 947b80ed6…` | Refused | `unrelated_revision`, exit 2 |
| `replay` without `--fault` | Refused | Exit 2 |
| `replay` with a changed expectation, or a changed fixture fingerprint | Refused | Exit 2 for each |

**Cancellation.** `recovery` was cancelled at its first action, whose outcome is recorded as `unknown`. Its browser
closed, and the other four went on to their own results. Every stored state was unchanged when read again at the end.

**Bounds.** 12 actions and 5 minutes per trial, 2 browsers per run. Stops at the action and time limits are shown by
unit tests only.

### The reduced case

- Original: reconnect, leave and return, edit, reconnect, accept by keyboard, reload
- Minimized: **edit, accept by keyboard, reload**, in 6 fresh attempts, `minimal: true`, `regression`

| | Page after reload | Stored |
|---|---|---|
| Expected | 11, nothing pending | 11, nothing pending, 1 new revision |
| Actual | 11, **pending** | **10, pending, 0 new revisions** |

Signature `e962c9bf03de…`, equal in all four failing proof and replay runs. Digest
`2bc74dcf1547b7f46a7ff342b496505f12ef9be3acbfd9e498dba872c42b81fd`. The five trials and three proof runs used eight
different workspaces. The case file is not committed; the command above makes a new one, with its own digest.

## The false alarm, and its fix

At `947b80ed6` the healthy `explorer` failed. Its replays failed twice and then passed on the same build, so the
reducer answered `same_build` and froze no case.

**Cause:** the driver, not the Workshop. Accept stays disabled for a moment after a reconnect. A click waits for that;
a key press does not. A probe saw the key go to another element, and nothing was saved 30 seconds later. A click in the
same place waited 0.8 seconds and saved.

**Fix:** the key press also waits until Accept is enabled. The same role and seed then completed in both healthy runs.

## Stand-in pages

`trials self-check` uses small stand-in pages. **It tests the driver and says nothing about the Workshop.** Its cases
cannot be replayed as Workshop cases.

| State | Result |
|---|---|
| `947b80ed6` | Passed, and missed the problem: the stand-in never disabled Accept |
| Stand-in corrected, driver not fixed | **Failed**: `healthy pages give no finding`. The reducer answered `intermittent` and gave no case |
| `e656c849b` | Passed, and so did the journey's own self-check |

## Checks at `e656c849b`

| Check | Result |
|---|---|
| Tests, all | **Red in all three full runs**: 5, 3 and 1 of 2,031 failed |
| Tests of the three apps | 129 passed |
| Types, strict types, import fences, lint, critical domains, client files, instructions | Passed |
| Duplicates | Passed. Near the limit: the two `compareCase` functions, 0.878 against 0.88, so CI may flag them |
| Mutation report | Passed: every change was noticed |

The failing tests changed from run to run and are all in `tooling/protected-files/approval.test.ts` and
`tooling/verify/hook-response.test.ts`. This branch does not change `tooling/`. Both files passed when run on their own
(40 tests), and the full suite passed once at `947b80ed6`. Some failures were 5-second test limits on a busy machine.
The last one was `ssh-keygen could not run`, whose cause is unknown. After three attempts it was not run again.

The edit hook often ran out of time on duplicates and strict types. Both were then run directly, as above.

## Not proved

- **A fault in the product.** The only fault was planted in the browser, and base and candidate were one Workshop. No
  run compared two revisions, and the fault is documented, not undisclosed.
- **Slack.** No trial was started from a Slack case. All five roles shared one worktree, each with its own user,
  workspace and browser.
- **Refusal after a revocation, and a server restart.** Only the simulated trials cover them.
- **A model planner.** Only a scripted test covers it. Memory and subscription use are not measured.
- **Reused results.** `compare` on the command line cannot tell that a result was used before. The library can.
- **Later runs of the healthy trials on a busy machine** can end without a verdict, as one did here. The pending
  longer read time in `observer.ts` may help. It was not tested here.

## Decisions for the maintainer

1. Whether a planted product fault in a second worktree is required before FAC-569 and FAC-570 can close.
2. Who looks into the two unsteady test files in `tooling/`, which are protected.
3. In which order to merge this and the counter work. They touch the same folder, but not the same files.
