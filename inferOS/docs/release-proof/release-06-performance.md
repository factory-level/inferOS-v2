# M0.1 performance budgets: local proof

For FAC-551, FAC-552, FAC-553 and FAC-554. Recorded 2026-12-31 to 2027-01-01. How to run and read
everything is in [performance budgets](../performance.md).

**State:** counts and page sizes are measured and match the base. Browser times are measured but decide
nothing, because the machine was shared. Local-model inference was not measured. None of the four
issues is complete.

## Revisions

| Name | Revision | What it is |
|---|---|---|
| Base | `0578a74b1c6bdb1533452bf85ecf8618a5e8e1a5` | `m01-rollforward`. Already holds the FAC-551, 552 and 554 code of draft #40 (`8ba14746ff40`) |
| Candidate | `b3d02be40813144206bde50cac808c480422ae53` | Adds the FAC-553 page budgets. All results below are from here unless a row says otherwise |

The commit that adds this file changes documentation only. The candidate does not change the draft page, the
draft service or the lockfile, so any difference in a page time below is noise. The base has no page
measurement, so the candidate's `screen-performance` folder and `report.ts` were copied beside the base
page. Its page records therefore say "with uncommitted changes".

**Changed:** `inferOS/apps/screen-performance/` (new), `inferOS/apps/draft-performance/cli.ts` (`compare`
accepts the two new records), `inferOS/libs/performance-budget/report.ts` (names changed modules) and
`inferOS/docs/performance.md`. No protected file changed.

## What kind of evidence each result is

| Item | Evidence | Verdict |
|---|---|---|
| Draft storage and query counts, both revisions | Measured | Passed, no difference |
| Draft latency, CPU, memory against the base | 10 samples per path, too few | Inconclusive |
| Slow service, extra read and other draft faults (`demo`) | Simulated clock | Reporting example only |
| Load phases, 1 to 6 logical editors in one process | Measured, tiny, one event loop | Correctness passed, no timing verdict |
| Draft page sizes, both revisions | Measured | Within proposed limits, no difference |
| Draft page times in Chromium | Measured on a shared machine | Inconclusive |
| Workshop bundle sizes | Measured, candidate only | No limit exists |
| Local model | Fake model | Real result unavailable |

## Machine and stop rules

Intel Core Ultra 5 125U, 14 logical CPUs, 62 GiB, Linux 7.0.0-56, Node 24.19.0, pnpm 11.17.0, SQLite 3.53.3,
Vite 7.3.6, Chromium 159.0.8154.6 headless at 1280x800. Other work kept the one-minute load between about
24 and 73. The policy allows a load per CPU of 0.25, which is 3.5 here.

| Run | Concurrency | Stops at |
|---|---|---|
| Draft counts | 1 | 20 seconds |
| Load example | 1, 3, 6, 3, 1 logical editors | 20 seconds, 60 attempts per edit, 24 edits per phase |
| Browser | 1 page | 90 seconds, or the first broken journey |

## Results

Draft commands start with `node inferOS/apps/draft-performance/cli.ts`, page commands with
`node inferOS/apps/screen-performance/cli.ts`. The browser command is in the
[guide](../performance.md#draft-page-in-the-browser).

| Command | Expected | Observed |
|---|---|---|
| `check` | 0 | 0 |
| `compare`, draft counts, base and candidate | 2, counts equal | 2. All 35 count rows within, every difference 0. A save took 4 queries and 2 writes, a retry 0 writes |
| `demo` | 0 | 0. Each fault detected, corrected run clean |
| `load --seed 17 --tasks 2 --store memory --mistake new-key-after-lost-answer` | 1 | 1, an edit saved twice |
| `load --seed 17 --tasks 2 --store memory` | 0 | 0 |
| `load --seed 17 --tasks 24` | 0 | 0. At `d6d482f0c`: 24 of 24 edits confirmed and committed in all ten phases, recovery drained, 2.2 s in all |
| `model` | 2, unavailable | 2 |
| `model --fixture` `slower`, `reference`, `other-hardware`, `invalid`, `ignored-cancel` | 0, 0, 2, 1, 1 | 0, 0, 2, 1, 1 |
| Page `demo` | 0 | 0. Oversized page over on both script sizes, growth named as `planted/unused-padding.js`. Corrected page over on none |
| Browser | 2, journeys correct | 2. 20 of 20 journeys saved one revision by keyboard |
| Browser `--fault delayed` | 2, only `usableMs` of the first load high | 2. Median 1,620 ms against 1,000 ms. First paint 112 ms, reload control 86 ms |
| Browser `--fault unreachable-save` | 1 | 1, `the keyboard did not reach button "Save"` |

No threshold moved between a failing case and its correction. The first version of `delayed` also slowed the
reload and was stopped by the 90-second ceiling, reported as incomplete. Only the fault was shortened.

### Sizes

| Page | Initial JS | gzip | CSS | gzip | Lazy JS | gzip |
|---|---|---|---|---|---|---|
| Draft page, base and candidate | 4,822 B | 2,053 B | 571 B | 311 B | 0 | 0 |
| Draft page, proposed limit | 8,192 B | 3,072 B | 2,048 B | 1,024 B | – | 0 |
| Draft page, oversized | 29,426 B | 21,227 B | 571 B | 311 B | 0 | 0 |
| Workshop, no limit | 1,722,589 B | 519,272 B | 240,140 B | 36,841 B | 4,633,077 B in 73 files | 1,459,444 B |

### Browser medians, 20 samples each

The page bytes are the same in all four columns. `usableMs` moved by +57% in one pair and -7% in the next, so a
20% budget cannot be judged on this machine.

| Median, ms | Base, pair 1 | `d6d482f0c`, pair 1 | Base, pair 2 | Candidate, pair 2 |
|---|---|---|---|---|
| First load, first paint | 64 | 100 | 60 | 52 |
| First load, usable | 65 | 102 | 54 | 50 |
| Reload, usable | 44 | 68 | 40 | 29 |
| Save to confirmation | 34 | 33 | 22 | 20 |

Layout shift was 0, the median long-task time 0 ms, and each load made 3 requests in every run.

## Checks on the candidate

Passed: types, strict types, import fences, critical domains, mutation report, client files, instructions,
lint, and protected files between the two commits.

**Tests: no single clean full run.** The suite ran in two halves while the mutation check was also running.
1,738 of 1,746 tests passed and 8 failed, in five files this change does not touch: four 5-second timeouts, two
`ssh-keygen` pipe errors and two wrong exit codes in the signing tests. Rerun alone, those five files
had 1 failure on the candidate and 5 on the base, all in `approval.test.ts`. The third and last attempt, at a
lower load, passed all 90. That points to load, but the cause was not investigated.

## Smallest missing measurements

1. **Draft timings.** On an idle dedicated machine, once per revision. At most 10 minutes each. Not started here:
   the command refuses a machine that is not declared isolated.
   ```sh
   node inferOS/apps/draft-performance/cli.ts measure --profile timings --isolated --out ../baseline
   ```
2. **Page timings.** The browser command with `--isolated`, once per revision, about 20 seconds each.
3. **One real model request.** No model runtime was found, and the runner has no adapter for one.
   The smallest useful result is a cold load, then 20 short requests at concurrency 1, on a named model and machine.

## Decisions for a maintainer

1. Agree or change the proposed page limits. Until then a page that is too large is reported but exits 0.
2. Choose a Workshop bundle budget, and say whether FAC-553 needs a Workshop journey or the draft page is enough.
3. Name the dedicated machine for timings, and review the first baseline taken there.
4. Choose the local model, runtime and hardware for FAC-554.
5. Accept that `screen-performance/bundle.ts` imports Vite from the root `package.json`. Declaring it in
   `inferOS/package.json` is a protected change, so it was not made.

## Still unverified

- CI on pull requests, after merge and on a schedule. Nothing here adds a job.
- p95 and p99 anywhere, a soak, independent worker processes and a real queue.
- Times of the Workshop in a browser, other browsers, throttled devices and real users.
- The same candidate as FAC-549. These results belong to the revisions above only.

Screenshots, Playwright traces and raw records stayed in a temporary folder, because traces hold local paths.
Use `--out` to make them again. **Resume** at decision 1, then measurement 2.
