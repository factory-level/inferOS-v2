# M0.1 evidence handoff

FAC-542, FAC-549 and FAC-550. **The candidate does not pass.** The full pipeline failed on a test that ran
out of time on a busy machine. Save, lost answer, refusal and recovery work in a real browser, with one write.

| | |
|---|---|
| Tested revision | `0f7d4b504d29cf74fff4bcbe86648393af3db52b` |
| Built on | `0578a74b1c6bdb1533452bf85ecf8618a5e8e1a5`. Only the files listed below differ |
| Base on main | `0e70c2e61b7d907898b5f94a3a7bb63c906e64b5` |
| Tools | Node 24.19.0, pnpm 11.17.0, Chromium 159.0.8154.6, one Linux x64 machine |
| Matrix | 18 pass, **1 fail**, 16 pending. [Every item](matrix.md) |

Made-up data only. No provider was called, and nothing was pushed, merged or deployed.

## What changed

- `inferOS/apps/draft-journey/`: the feature map and the Playwright journey, with tests
- `inferOS/apps/evidence/`, `inferOS/libs/evidence/`: the runner and the rules for its verdicts, with tests. Brought
  over from an uncommitted proposal, then updated for this candidate
- `inferOS/docs/browser-journey.md`: how to run the journey
- `inferOS/docs/release-proof/`: this evidence

No protected file changed. After the tested revision, only this folder and the wording of one line in
`inferOS/libs/evidence/index.ts` changed. That line is about the settings of main and affects no verdict.

## The browser journey

The [one command](../browser-journey.md#run-the-journey-in-chromium) with `all --client claude-code`, in a clean
checkout of the tested revision. Exit 0, 27 s.

| Run | Expected | Observed |
|---|---|---|
| Save button does nothing | Fails at `lost-answer` | Failed there. The page still said "Not saved yet.", with 0 requests and 0 writes |
| Late answer is not dropped | Fails at `late-answer-ignored` | Failed there. An empty draft had replaced the open one |
| The real page | 16 steps pass | 16 passed: 6 save requests, 2 writes, 36 key presses plus typing, 10.6 s |

The steps that matter most, in the real page:

| Step | Shown | Focus | Requests | Writes | Receipts | Revision |
|---|---|---|---|---|---|---|
| Answer lost | No answer. Your draft may or may not be saved. | Try again | 1 | 1 | 1 | 1 |
| Retry, access revoked | You may not save this draft. Your text is still here. | Try again | 2 | 1 | 1 | 1 |
| Retry, access restored | Saved. | Save | 3 | 1 | 1 | 1 |
| Browser reload | Opened. Revision 1. | page | 3 | 1 | 1 | 1 |

The second write, later in the run, is a deliberate save from elsewhere. It makes the next save stale.

Screenshots and videos are in the ignored folder `inferOS/reports/draft-journey/claude-code/` of the worktree.
They are not in Git. `corrected/refused.png` has SHA-256 `ad0763364fd1…`.

## The failure

| Run of the full pipeline | Result |
|---|---|
| Clean `0f7d4b504`, [L11](matrix.md#l11) | **Failed**, exit 1, 492 s. The stage was not recorded |
| The same again | **Failed**: 21 stages passed, `tests` failed, 223 s |
| `tests` beside `mutation`, to find the cause | 1,774 of 1,775 tests passed. The same one failed: **timed out in 5000 ms** |
| That test file alone, three times | Passed each time, 10 of 10 tests |
| An earlier run by somebody else, on `0578a74b1` | Failed in `tests`, on another test, which passed alone |

The test is "distinguishes the checkout HEAD…" in `inferOS/apps/agent-evaluation/evaluation.test.ts`. It starts
several programs and has Vitest's default limit of 5 s. Other work kept the machine busy, with a load of 13 to
50 on 14 processors. Git status stayed clean throughout, so a changed checkout is not the cause.

I stopped after three attempts, as the rules ask. I did not change the limit, because the test belongs to
FAC-548 and a longer limit is its owner's decision.

## Other findings

- **A caught violation is reported as "could not run".** Remove the permission check, and the runtime guard
  stops the save and names `DRAFT-004`. But the `invariants` stage and `draft-performance` then exit with 2, not 1. It
  still blocks. The `acceptance` stage reports it correctly. See `A9-stopped` in [A9](matrix.md#a9).
- **My first two planted cases had this problem.** On `7cf28ba52`, `A9-permission` and `P1-skips-permission`
  ended without a verdict. I replaced them with mistakes that those tools can judge, and ran everything again
  on `0f7d4b504`. The runs on `7cf28ba52` are kept and not counted.
- **The videos and the diagram tell the same story, but several figures are old.** [What to say differently](walkthrough.md#what-to-say-differently).

## Recovery, one failure per group

| Group | Planted failure | What to do | Rerun on `0f7d4b504` |
|---|---|---|---|
| Laws | [A store keeps half of a failed save](matrix.md#l05) | Repair the store | passed |
| Follow-ups | [The Save button does nothing](matrix.md#a7) | Bind the button again | passed |
| Performance | [A save reads the draft twice](matrix.md#p1) | Remove the extra read | passed |
| Security | [A revoked caller replays an earlier save](matrix.md#s3) | Check permission before the key | passed |

## The eight results

P1 to P4 and S1 to S4 each have their own [entry in the matrix](matrix.md#performance-and-security), with owner,
trigger, budget, result and what to do on failure. Only S3 passes.

| | What was seen | Why it is not a pass |
|---|---|---|
| P1 | Operation counts are within limits | No agreed time budget and no baseline |
| P2 | One write per operation, in one process with 2 tasks | No long run, no separate workers |
| P3 | Nothing | No command exists |
| P4 | A fake model only | No model has been chosen |
| S1 | Nothing | The CodeQL work is on `ffb1f1edb`, not here |
| S2 | Made-up packages are judged correctly | No inventory or provenance of a real build |
| S4 | A made-up schedule is judged correctly | No schedule is active |

## Not verified

- **Codex.** It has not run the journey on this revision, because I was told not to start another client. Both
  clients passed a shorter journey on `d6a4e6f19`, which does not count here.
- **Normal permissions.** This session ran in auto mode inside a sandbox.
- **GitHub.** No CI run of this commit exists. The [settings of main](main-settings.json) are a saved copy.
  It does not say whether a review or an up-to-date branch is required.
- **TLC, Z3, Coq, other processors and the Workshop itself.** None was run.

## Decisions for a person

1. **The failing test:** raise its limit, or make it start fewer programs? Then run the pipeline again on a
   quiet machine. Until it passes, the candidate fails.
2. **Exit 2 for a caught violation:** should `invariants` report it as a violation? That file is protected.
3. **Playwright:** may `inferOS/package.json` list it? It is protected, so for now the journey starts from
   `workshop-frontend`, and the import check does not see that command. A job could then run it too.
4. **Codex:** run the same command with `--client codex` on the same revision.
5. **Screenshots:** look at `refused.png` and the rest, and say if they are acceptable.
6. **Videos and diagram:** record them again, or publish them with the corrections?
7. **Budgets for P1 to P4,** and who provides the reference machine.
8. **The candidate itself.** No decision is recorded.

## Repeat it

```sh
pnpm install --offline --frozen-lockfile
B=0e70c2e61b7d907898b5f94a3a7bb63c906e64b5
node inferOS/apps/evidence/cli.ts run --candidate 0f7d4b504 --base $B      # about 30 minutes
node inferOS/apps/evidence/cli.ts report --candidate 0f7d4b504 --base $B   # exits 1 today
```

Use exactly Node 24.19.0. With another version, `report` counts none of the saved runs.
