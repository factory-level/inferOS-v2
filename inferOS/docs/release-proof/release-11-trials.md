# Browser trials and replay: proof

FAC-569 and FAC-570, 1 January 2027. How it works: [browser trials](../browser-trials.md) and
[trial replay](../trial-replay.md). Everything is synthetic. No model or provider was called.

**Result.** Five roles ran in Chromium on a real local Workshop. They found a fault planted in the product, which was
reduced from 6 steps to 4, replayed, and passed after the repair. So was a simpler fault planted in the browser.
Neither issue is fully met: see [Not proved](#not-proved).

## Revisions

| Revision | What it is |
|---|---|
| `00a3eab61` | Base |
| `947b80ed6` | The preserved draft, committed byte for byte |
| `e656c849b` | Fixes the lost key press below. All results here are from this one unless marked |
| `292f8e80c` | Adds only this document. The healthy base of the product fault |
| `c33f08e3b` | `292f8e80c` plus the product fault. Local, on no branch, never to be merged |
| `44e75409f` | `c33f08e3b` plus its repair. The same |

Changed: `apps/browser-trials/` (new), `apps/trial-replay/` (new `runner.ts` and `proof.ts`, shared by both kinds of
trial), `apps/workshop-journey/` (`main`, `report`, `run`, `stand-in.html`, new `command-line.ts`) and their docs. No
protected file, dependency or upstream code changed.

**Overlap.** The counter work (FAC-567, FAC-568) has committed changes to `workshop-journey/observer.ts` and
`workshop-journey.test.ts`. This branch changes neither file. A trial merge with its `96f269200` had no conflicts. The
merged result was not tested.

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

## A fault in the product, on two revisions

The healthy base and the faulty candidate ran as two Workshops from two worktrees. The fault makes Accept keep the
connection it started with, so after a lost connection nothing is saved. The trials were told of no fault.

```diff
--- a/packages/workshop-frontend/src/ChatInterface.tsx
+  const acceptOn = useRef(overseer);
   const handleMergeChanges = async (through = acceptThrough(branchRequests)) => {
-      const result = await overseer.mergeChanges(selectedChatId, { through });
+      const result = await acceptOn.current.mergeChanges(selectedChatId, { through });
```

| Command, with `--attempts` in place of `--fresh` | Expected | Observed |
|---|---|---|
| `trials run` on `292f8e80c` | No finding, exit 0 | Five completed and isolated, exit 0 |
| `trials run` on `c33f08e3b` | A regression, exit 1 | `explorer` failed, the other four completed, all isolated, exit 1 |
| `trials replay` | Two equal failures, base passes | As expected, exit 0 |
| `trials replay` with one used workspace | No verdict | `unavailable`, exit 2 |
| `trials compare … --revision c33f08e3b…` | Still fails | Failed with the same signature, exit 1 |
| `trials compare … --revision 44e75409f…` | Passes | Passed, exit 0 |

- Original: reconnect, leave and return, edit, reconnect, accept by keyboard, reload
- Minimized: **edit, reconnect, accept by keyboard, reload**, in 7 fresh attempts, `minimal: true`, `regression`
- Expected and actual values are those of the table above. Digest
  `d2ddc345b98e3ae5281c7d814dc6ab88bdb463eebcb428325192aa4ee2a4ff47`

Only the explorer met the fault, because only its plan accepts right after a reconnect and then checks. `recovery` also
lost the connection, but its accept may go unsaved by rule, and it accepts again after a reload.

**A signature names the symptom, not the cause.** Both faults gave `e962c9bf03de…`. Two findings with one signature
may need two repairs.

The repaired Workshop needed a second start: another program took its port during the first build.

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
(40 tests), and the full suite passed once at `947b80ed6`. After three attempts it was not run again. Two causes:

- **5-second test limits** on a busy machine.
- **`ssh-keygen could not run`**: most likely a small fault in `tooling/protected-files/signature.ts`. It sends the
  statement to every `ssh-keygen` command, but `find-principals` does not need it and may end first. Node then reports
  `EPIPE` although the command succeeded, and the code takes that for a failure. A separate probe on a loaded machine
  saw this in 2 of 400 calls with input, and in none of 400 without. The check then refuses, so nothing is let through.
  Suggested repair: send no input to `find-principals`. The file is protected, so it was not changed.

The edit hook often ran out of time on duplicates and strict types. Both were then run directly, as above.

## Not proved

- **An undisclosed fault.** The trials were not told of the product fault, but whoever planted it also ran them.
- **Slack.** No trial was started from a Slack case. All five roles of a run shared one worktree, each with its own user,
  workspace and browser.
- **Refusal after a revocation, and a server restart.** Only the simulated trials cover them.
- **A model planner.** Only a scripted test covers it. Memory and subscription use are not measured.
- **Reused results.** `compare` on the command line cannot tell that a result was used before. The library can.
- **Later runs of the healthy trials on a busy machine** can end without a verdict, as one did here. The longer read
  time in the counter work's `observer.ts` may help. It was not tested here.

## Decisions

The maintainer left these to the author of this document.

1. **A product fault is required** before FAC-569 and FAC-570 close. It is shown above. The issues stay open for the rest
   of [Not proved](#not-proved).
2. **The unsteady tests get their own change**, apart from this branch, with the repair suggested above. It needs the
   usual approval for a protected file.
3. **The counter work merges first**, then this. Run the full suite on the merged result.
