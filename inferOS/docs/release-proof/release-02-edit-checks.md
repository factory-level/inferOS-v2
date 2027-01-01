# Release proof: build and edit checks

For FAC-535 to FAC-539. Measured on 1 January 2027 (UTC) with Node 24.19.0 and pnpm 11.17.0, offline, with synthetic
data. The machine has 14 processors and was shared with other work, so every time here is advisory.

## Status

| Issue | Shown here | Still open |
|---|---|---|
| FAC-535 | Nothing new. The duplicate check passed in the full run | Replay across processors was not repeated |
| FAC-536 | The offline run reports the missing advisory answer as having no verdict | Two isolated checkouts, a live advisory result |
| FAC-537 | 80 timed edits, a planted slow stage, a planted regression, a missing tool | Agreed budgets, waits inside either client |
| FAC-538 | The proposal works after corrections, in a throwaway clone | **Not landed.** It needs a person's approval |
| FAC-539 | The migration works, and a retired call that comes back now fails a test | Migrating a real shared API |

## Revisions

- **A** is `0578a74b1c6bdb1533452bf85ecf8618a5e8e1a5`, the combined branch.
- **B** is A plus the change in this commit: `apps/api-migration/command.test.ts`,
  `infra/api-migration/api-migration.test.ts`, `docs/api-migrations.md` and this file.
- **C** is A plus the FAC-538 proposal (written on `802d877ba366`) and trial corrections. It existed only in a
  throwaway clone.

## Edit feedback (A)

`node inferOS/apps/edit-demo/cli.ts timings one-file 20`, then the same with `refactor`. Both exited 0.
Each row has 20 edits, all answered. "Cold" means the duplicate check met new content. No other stage is covered by
that word. Load is the one-minute average.

| Edit | Cache | Median | 95th percentile | Longest | Load from start to end |
|---|---|---|---|---|---|
| One file | cold | 13.2 s | 27.0 s | 51.1 s | 52 to 13 |
| One file | warm | 12.6 s | 28.5 s | 44.0 s | 52 to 13 |
| Rename in four files | cold | 11.6 s | 14.4 s | 26.5 s | 13 to 9 |
| Rename in four files | warm | 10.7 s | 14.2 s | 18.7 s | 13 to 9 |

- **A warm cache saves about 1 s at the median,** because the duplicate check does not decide the wait.
- **The two edits cannot be compared with each other.** The load was very different.
- **The proposed limits of 15 s and 25 s are not agreed.** One-file edits went over 25 s at the 95th percentile.

The other examples each exited 0, as described in the [guide](../edit-demo.md):

| Example | Observed |
|---|---|
| `one-file` | The wrong type failed at `title.ts:3`, its command repeated that, the correction passed |
| `refactor` | The unfinished rename named all three missed files, the finished one passed |
| `slow` | Median of `types` rose from 6.8 s to 12.9 s and was reported |
| `regression` | The six fast stages passed a lost permission check. `acceptance` failed it, and passed once restored |
| `unavailable` | Without the compiler: no verdict, and no attempt used up |

## The slowest check

`strict-types` was the slowest stage in all 80 edits, with medians of 9.9 to 12.9 s. To repeat it:

```sh
node inferOS/tooling/verify/cli.ts stage strict-types --base 0578a74b1c6bdb1533452bf85ecf8618a5e8e1a5
```

- **Why:** it type-checks all 386 files again on every edit, for 22 to 26 s of processor time. The `types` stage
  also checks them, with another compiler version, in about 3 s.
- **Effect under load:** with a load between 50 and 90 it passed its 60 s limit once in the edit hook. That edit got
  no verdict.
- **What does not help:** skipping its search for unresolved imports. In three paired runs the processor time
  stayed the same (22.0, 23.9 and 25.7 s with it, 23.4, 22.5 and 23.6 s without).
- **Not tried:** keeping the program between runs, or checking only affected files. Both change a protected check.

## Full run (B)

`node inferOS/tooling/verify/cli.ts full` took 468 s and exited 1: 20 stages passed, 1 failed, 1 had no verdict.
The slowest stages were `mutation` (429 s), `tests` (215 s) and `duplicates` (124 s).

- **`dependencies` had no verdict.** It needs the live registry, which was blocked. This is not a pass.
- **`tests` failed** on six cases in `rollout.test.ts`, `hook.test.ts` and `approval.test.ts`. On a second run the
  first two files passed. `approval.test.ts` failed on other cases, and did so on unchanged A too. With a limit of
  30 s in place of 5 s, all 32 of its cases passed. So its limit is probably too short for a busy machine. The file
  is protected and was not changed.
- **Repeat on a quieter machine:** the whole suite passed, 1,741 tests in 100 files, in 52 s at a load of 9 to 20.

## Stale API checks (A and B)

`node inferOS/apps/api-migration/demo.ts` exited 0 on A. It blocked an ambiguous reference, changed eight files,
deleted two, changed nothing on a second run, and rejected an old call until it was corrected. `check` and `plan` on
`inferOS/` found nothing stale.

**Gap closed in B.** Nothing in the pipeline ran `check` on the fork itself. With the retired file and one caller
planted, `types` still passed. A new test runs `check` on `inferOS/`:

| Case | Result of the new test |
|---|---|
| Retired file and old call planted | Failed. Named `format-price.ts:1`, `planted-caller.ts:1` and `formatMoney` |
| Both removed | Passed |

It adds about 20 s to the `tests` stage on a busy machine. The migration tests now have 30 s per case, as
other slow tests here do, because two passed 5 s at a load near 60. No assertion was changed.

## Formatting and unused code (C)

The proposal has one conflict with A, in `stages.test.ts`, where A had added `invariants`.

**Unused code as proposed** exits 1 on A, with 18 findings:

| Findings | Cause | Correction |
|---|---|---|
| 15 files | 13 documented commands are newer than its list, and 2 files are used only by one of them | List the 13 |
| 2 exports, `Judgement` and `Row` | A bug. A re-exported type counts as a value, though its guide says an unused type is a note | In `uses.ts`, follow the alias before deciding |
| 1 file, `apps/draft-fixture/lost-reply.ts` | No guide or test names this demo | Its owner names it in a guide, or removes it |

With the first two corrected and a trial exception for the third, it exits 0. Its five planted mistakes were then
each caught and named: an orphaned export, a dead file, an unused dependency, a stale exception and an unformatted
file. Public contracts and generated files were kept, and nothing was deleted.

**Formatting** failed on two unformatted files, fixed them, and a second fix changed nothing. Measured from
`main` (`0e70c2e61b7d`), 125 of 154 files fail, and fixing them changes 5,526 lines. So landing it means one
large formatting commit, at least 18 of whose files are protected.

**Also needed to land it:** `apps/edit-demo/handoff.ts` and `apps/feedback-evidence/stages.ts` each list the
stages, and a test in each fails until `formatting` and `unused` are added. `unused` took 21 to 29 s, so it
belongs in the full run only, as proposed.

`prove.ts` could not run: its package install needs to write to the shared package store, which was read-only. The
mistakes were planted from the same `seeds.ts` and judged by the same verifier instead.

## Decisions for a person

1. **Land FAC-538?** It changes `inferOS/tooling/` and `inferOS/vite.config.ts`. If yes, include the corrections above
   and choose when to make the formatting commit, because it will conflict with open branches.
2. **Speed up `strict-types`?** Its design or its 60 s limit would have to change. Both are protected.
3. **Give `approval.test.ts` a longer limit?** It is protected.
4. **Agree budgets** for edits, on a quiet machine.

## Not verified

- A live advisory result, and a full run in which every stage passed
- Two isolated checkouts with matching output
- Waits inside Codex or Claude Code, and edits through a client's shell tool
- The FAC-538 proposal in the full pipeline or in CI
