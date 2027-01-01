# Counter and Chromium handoff

FAC-567 and FAC-568. Recorded on 2027-01-01 with scripted clients and disposable local Workshops.
No provider was called. **The live final read is still unverified.**

## Revisions

| Revision | What it holds |
|---|---|
| `a36cc1eba953c4adcef05ab64a0ddadbf7bca80c` | The base |
| `d3e41cd8d92458981121e579fac61324eadc6e7b` | The uncommitted `m02-operators` changes, a separate reload proof, and the slow-read driver |
| `96f26920064ada8022d8f7772f4e4d6210a4244c` | The Gadget list read ends once the list is complete. **The tested candidate** |
| `6a1c7c3542741ebe94ecabbd44c8895183dfb9b5` | Two lint fixes in `infra/host-clients`. No Workshop run was repeated |

The other commits change only this file.

## What changed

- `workshop-journey/observer.ts`: the list read has 8 seconds instead of 3, and failures name a category
  without private text. Both come from `m02-operators`. The read now also stops at the CLI's `ready` event,
  which the API sends after every known Gadget. A list without `ready` is still refused.
- `host-demo/exercise.ts` and `main.ts`: the receipt for each save comes from `m02-operators`. New are
  `saved-reload.json`, and `verified` and `finalRead` in `failure.json`. A lint error already in the base
  was fixed in the turn loop.
- `host-demo/slow-read.ts` is new. It delays API connections to a real Workshop, never the browser's.
- Tests: `host-demo/exercise.test.ts` is new, `workshop-journey.test.ts` has new cases, and the scripted CLI
  moved to `workshop-counter/scripted-cli.ts` so both suites share it.
- [Host demo](../host-demo.md) describes the files and the slow-read command.

## Why the read failed

The CLI starts its `--timeout` before it connects and signs in. If that takes longer than the budget, the read
fails although the save is stored. This was reproduced below. That it also caused the failed live reads is
**inferred**: their output was not available here.

## Results on a real Workshop

Chromium 159.0.8154.6, built Workshop, clean start, fresh synthetic account for each run.

### At `96f26920`

| Case | Expected | Observed |
|---|---|---|
| 4 s delay, 3 s budget | Read fails | `deadline before subscription or reply` |
| 4 s delay, 8 s budget | Same head as before the delay | Same head |
| Demo, 4 s delay after the edit | Exit 0, three proofs | Passed in 91 s, all three |
| Demo, 12 s delay after the edit | Incomplete, final read unverified | `verified: create, edit`, `finalRead: unverified` |
| Demo, Codex choice, bridge dropped once | Exit 0 | Passed in 88 s |
| Demo, Claude Code choice, bridge dropped once | Exit 0 | Passed, command took 145 s |
| Browser journey | 1 new revision | Exit 0, `before` to `after`, 1 write |
| Browser journey, `accept-unbound` | Exit 1, 0 writes | Exit 1 at `accept once`, head unchanged |

Each save and the reload, read separately through the API:

| Choice | Create | Edit | After reload | Browser after reload |
|---|---|---|---|---|
| Codex | `2907a2a2`, 2 revisions | `ec28858c`, 3 revisions | `ec28858c`, 3 revisions | Add 2, 0 then 2 |
| Claude Code | `79f1dc06`, 2 revisions | `3c2e74f6`, 3 revisions | `3c2e74f6`, 3 revisions | Add 2, 0 then 2 |

In both, a replay returned the first answer, and an edit after revocation was refused with the head unchanged.
The first of the revisions is the empty one every new Gadget starts with.

### At `d3e41cd8`, before the early end

| Case | Observed |
|---|---|
| Demo, Codex choice | Passed in 231 s of the 240 s limit, on a busy machine |
| Demo, 4 s delay after the edit | **Failed.** The final read was verified, then the run passed the limit at 246 s |
| Demo, 12 s delay after the edit | Incomplete, final read unverified |

Every list read used its whole budget, seven times per demo. That cost 56 s and led to the second commit.
Machine load differed between the two revisions, so the times are not a benchmark.

## Scripted cases

| Case | Before the fix | After |
|---|---|---|
| Separate proof for the read after reload | Failed: only `create` and `edit` | Passes |
| Last read cannot finish | Passed | Both saves stand, no write is repeated |
| API head differs after reload | Passed | Refused, no reload proof |
| List read ends at `ready` | Failed: waited out the budget | Passes |

## Checks at `96f26920`

| Check | Result |
|---|---|
| Tests | 2,284 passed in 122 files |
| Types, strict types, import fences, critical domains, client files, instructions | Pass |
| Mutation report | Pass, every change was noticed |
| Duplicates | Pass for files changed since the base |
| Lint | **Fails**, 2 errors, both in base files this work did not change |

The lint errors were `infra/host-clients/channel.ts:24` (`no-useless-constructor`) and
`channel.test.ts:24` (`no-array-sort`). An earlier full test run, before the first commit and under heavy load,
had 16 failures in unrelated files, 12 of them 5 second timeouts. None recurred at the candidate.

## Checks at `6a1c7c35`

This commit sets the error's name and uses `toSorted()`. The providers branch has the same two lines, and a trial
merge with it had no conflicts. The constructor stays because its type allows only a fixed list of messages.

| Check | Result |
|---|---|
| Lint, types, strict types | Pass |
| Tests | **No clean full run.** Three runs on a busy machine, then stopped at the retry limit |
| Other checks | Not repeated |

| Run | Passed | Failed |
|---|---|---|
| 1 | 2,282 | 2 in `protected-files/approval` |
| 2 | 2,281 | 2 in `protected-files/approval`, 1 in `workshop-launch` |
| 3 | 2,283 | 1 in `strict-types/command`, a 5 second timeout |

No test failed in all three, and none is in a file this work changed. Load is the likely cause, not a proven one.

## Reproduce

Use Node 24.19.0 and pnpm 11.17.0 in a clean, installed Linux worktree at the candidate.

1. `pnpm --filter @inferos/core test:run apps/host-demo apps/workshop-counter apps/workshop-journey`
2. The scripted commands and the slow-read command in [host demo](../host-demo.md).
3. The two `demo` commands in [Workshop browser journey](../workshop-journey.md).

## Still unverified

- The final API read after a live Codex or Claude Code turn. No live turn was run.
- Two Workshops at once. Each choice ran alone, one after the other, in one worktree.
- Killing a host client while another continues, and its recovery instructions.
- A fault planted in a second worktree, and the journey with a second instance as control.
- Recordings exist locally and were not reviewed for sharing or attached.

## Decisions for a person

1. The release coordinator decides when to spend the live turns. Use a quiet machine: both model turns
   share the 240 s limit with the checks. If the last read fails, keep the `saved-*.json` files and do not
   repeat the turn.
2. Run the full tests once at the final revision on a quiet machine before merging.
