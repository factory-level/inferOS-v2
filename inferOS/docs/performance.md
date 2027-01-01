# Performance budgets and offline examples

FAC-551 covers saving, retrying and reloading a draft. FAC-552 adds a small concurrency example. FAC-554
tests local-model reports with a fake. FAC-553 weighs and times the synthetic draft page. They use synthetic inputs and local, disposable stores. The
[M0 inventory](baseline/README.md) and developer feedback time in FAC-537 are separate.

**Factory Level maintainer** owns these budgets. A human must review changes to the limits or baseline.
There is no reviewed timing baseline yet. This checkout supplies no controlled-runner, real-model or
post-merge evidence. These commands work on a shared laptop using Node 24.19.0 at the repository root.

```sh
node inferOS/apps/draft-performance/cli.ts check
node inferOS/apps/draft-performance/cli.ts demo
node inferOS/apps/draft-performance/cli.ts load --seed 17 --tasks 2
node inferOS/apps/draft-performance/cli.ts model --fixture reference
pnpm --filter @inferos/core test:run apps/draft-load apps/draft-performance apps/model-performance apps/screen-performance libs/performance-budget
node inferOS/apps/screen-performance/cli.ts demo
```

Exit 0 means the selected checks passed. Exit 1 means a correctness check or approved blocking limit failed.
Exit 2 means the result is inconclusive or the command could not run. Read the reported scope and evidence.
A count check covers the code paths only. A simulated pass validates the reporting example. The demo exits
0 when each planted fault produced the expected finding and the corrected run passed.

## Draft limits

[Draft budget v2](../apps/draft-performance/budget.json) records the owner, comparison policy and sample
floors. The table separates the reviewed limits from proposals.

| Decision | Metric | Limit |
|---|---|---|
| Blocking | Error rate | 0 |
| Blocking | Storage writes on a retry or refusal, including a key conflict | 0 |
| Blocking | SQLite calls on a successful save | At most 4 |
| Advisory | End-to-end median, p95, p99 | 50 ms, 100 ms, 250 ms respectively |
| Advisory | Process peak memory | 512 MiB |
| Proposed | Other absolute budgets and all relative changes | See each budget file |

A logical save must create exactly one revision. The draft and the replay record are separate storage writes.
A lost acknowledgment followed by a retry must keep the first saved revision. Reload must preserve the ID,
title and body. Changed content with the same key must return `operation_conflict`. A revoked caller must
receive a denial without opening storage. The harness checks the stored state directly. A broken guarantee
fails even when a call gets faster.

The [workload](../apps/draft-performance/workload.ts) uses one editor, draft `D-17`, keys starting at `op-42`,
20 preloaded drafts and 2,000-character bodies on memory and SQLite. Each repetition starts fresh.

| Profile | Warm-up calls per path | Repetitions | Samples per path per repetition | SQLite | Time ceiling |
|---|---|---|---|---|---|
| counts | 1 | 2 | 5 | temporary file | 20 seconds |
| simulated | 0 | 20 | 50 | in memory | 60 seconds |
| timings | 50 | 20 | 100 | temporary file | 10 minutes |

End-to-end time covers an editor action through its reply. Handler time covers the service calls inside it.
The trace supplies storage reads, writes and SQLite queries. CPU time includes tracing. Calls per second
uses sequential calls. Peak memory covers the whole process. The nearest-rank median needs 20 samples,
p95 needs 200 and p99 needs 1,000. CPU and throughput contribute one sample each per repetition.
Bump the workload version in code and the matching budget when the dataset or method changes.

### Read the demo

The extra read after each successful save raises the SQLite count above four. An extra 60 simulated ms per
call exceeds the advisory median. The remaining examples return a saved answer after revocation, store a
second revision or hide a key conflict. Read the reported operation and budget, fix the affected path and
repeat the same command. The last line shows the corrected version.

## Capturing and comparing evidence

```sh
result=$(mktemp -d)
node inferOS/apps/draft-performance/cli.ts measure --profile counts --out "$result/check"
node inferOS/apps/draft-performance/cli.ts compare --candidate "$result/check/run.json"
```

The final command exits 2 because there is no baseline. `measure` creates a new directory only. It saves
`run.json` and the last [decision trace](decision-trace.md) for each path. The grouped `trace.jsonl`
labels each event with its benchmark path. Use `readExport` from the [trace adapter](../infra/decision-trace/sinks.ts)
on `events.jsonl` for the original event format. Both exports include the lost response named by each retry.
Only the retried call contributes to its timing and counts. The record contains
the full Git revision, tracked and untracked change status for measured code, owner, trigger, elapsed time,
reproduction command, workload, samples, CPU model and count, memory, kernel, Node and SQLite versions,
temporary filesystem and load observations. The reproduction command uses a new output location.

**Dedicated runner only.** The following commands describe future work. Run the first command on the clean
reviewed baseline revision and the second on the clean candidate revision, on the same otherwise idle machine.
Each capture alone lacks a baseline and normally returns 2 after writing the files. Compare them on the candidate.

```sh
node inferOS/apps/draft-performance/cli.ts measure --profile timings --isolated --out ../baseline
node inferOS/apps/draft-performance/cli.ts measure --profile timings --isolated --out ../candidate
node inferOS/apps/draft-performance/cli.ts compare --baseline ../baseline/run.json --candidate ../candidate/run.json
```

`--isolated` is an operator declaration. The program cannot reserve hardware. Never set it on a shared laptop.
The preliminary noise policy asks for a load per CPU at or below 0.25 at both ends and a spread of at most
15% among repetition medians relative to the smallest. It still needs calibration. Missing or incomplete data,
a different profile, shared or busy hardware, uncommitted code and excess noise prevent timing approval.
Matching records with missing machine details or model identifiers are also inconclusive.
A detected correctness failure still takes priority. Fix the reported cause before collecting fresh evidence.

## Bounded concurrency example

[Load budget v2](../apps/draft-load/budget.json) checks one in-process simulation. The default seed is 17.
The memory store and two SQLite connections to one temporary file run separately. Within each store,
five batches use 1, 3, 6, 3 and 1 logical editors for light, expected, peak, sustained and recovery demand.
Each batch has up to 24 edits across two drafts. A seeded pause varies the editor order, and each reply has
a 25% chance of getting lost. The client retries a lost reply with the same key. It reloads after a collision.
The fixture allows 60 attempts per edit and checks a 20-second deadline while it runs.

The following two commands reproduce the smallest failing memory case at seed 17 and its correction.
The first exits 1 because a new key can commit the same edit twice. The second exits 0 for memory only.
The last command checks both stores and saves the full phase record in a new directory.

```sh
node inferOS/apps/draft-performance/cli.ts load --seed 17 --tasks 2 --store memory --mistake new-key-after-lost-answer
node inferOS/apps/draft-performance/cli.ts load --seed 17 --tasks 2 --store memory
node inferOS/apps/draft-performance/cli.ts load --seed 17 --tasks 24 --out "$(mktemp -d)/load"
```

`--mistake gives-up` drops work after a collision. `--mistake retries-stale-save` wastes retries and can
exceed proposed collision limits. Use the default 24 edits for these examples. The unit test uses
`findSmallestReplay` to find the first failing batch size for one seed and store. A shortened rerun only
tests that smaller batch. A comparison against the full budget still requires both stores.

The phase report reconciles confirmed edits with committed revisions. It checks each line exactly once
and looks for revision gaps, missing confirmations and work left unfinished. It reports lost replies,
queue depth, edits per second, elapsed and CPU time, resident memory growth and process peak memory. Raw
samples align dispatch timestamps, queue depth, latency, attempts and collisions by dispatch order.
Comparison checks the recorded totals again. Missing task samples or recovery evidence make it
inconclusive. Conflicting confirmation and commit totals fail the candidate and disqualify a baseline.
A deadline stops the run and identifies the incomplete phase.
The recovery time covers a fresh light batch draining after the previous batch finishes.
These observations come from one event loop with a finite array of pending edits. The sustained phase
is one more small batch. There are too few observations for p95 or p99.

## Local-model reporting example

[Local-model budget v2](../apps/model-performance/budget.json) compares each named fake with the same
synthetic reference profile. Run each example separately to see the decision.

| Command after `node inferOS/apps/draft-performance/cli.ts` | Expected result |
|---|---|
| `model` | Unavailable model, exit 2 |
| `model --fixture slower` | Proposed relative limits exceeded, exit 0 |
| `model --fixture reference` | Corrected simulated result, exit 0 |
| `model --fixture other-hardware` | Hardware mismatch, exit 2 |
| `model --fixture invalid` | Fast answer with a blank title, exit 1 |
| `model --fixture ignored-cancel` | Continued generation after cancellation, exit 1 |

The fake uses a fixed four-word task, a 2,002-word context, 20 requests for each, and 20 pairs of parallel
requests. The synthetic clock advances as each request consumes simulated work. Tokens here are pieces of
a fixed response split on spaces. The fixture records a cold load, first-token waits, token rates, total
latency, output counts, cancellation after the second token and one recovery request. The response must
contain only a nonblank title of at most 200 characters. More than 64 output pieces fails the fixture.
The report marks peak RAM and VRAM unavailable. No hardware or model resource limit has been reviewed.

## Draft page in the browser

Both budgets cover the [draft page](browser-journey.md) after an optimized Vite build, not the Workshop.
Every limit in the [bundle](../apps/screen-performance/bundle.budget.json) and
[browser](../apps/screen-performance/browser.budget.json) budgets is a proposal. A row that is over says
`OVER, proposed` and does not fail the command until a maintainer makes it blocking.

```sh
node inferOS/apps/screen-performance/cli.ts bundle                     # sizes of the page, seconds
node inferOS/apps/screen-performance/cli.ts bundle --fault oversized   # 24 KiB that nothing uses
node inferOS/apps/screen-performance/cli.ts demo                       # names the module that grew, then the corrected page
```

Sizes depend on the code and the locked bundler alone, so they suit a pull request. `bundle --out` saves a
record for the `compare` command above. Compressed bytes are calculated. The fixture server sends plain files.

The browser run needs the Chromium from [local development](local-development.md). It takes about half a
minute, opens one page at a time and stops after 90 seconds. It is no load test.

```sh
out=$(mktemp -d)/browser
(cd packages/workshop-frontend && node --input-type=module -e "
import { chromium } from 'playwright'
import { run } from '../../inferOS/apps/screen-performance/browser.ts'
process.exitCode = await run(chromium, process.argv.slice(1))" -- --out "$out")
```

Add `--fault delayed` for a page whose first load waits 1.5 seconds, or `--fault unreachable-save` for one whose Save
button the keyboard cannot reach. The second fails with exit 1, however fast the page is.

- **Each of 20 journeys** starts with a new database and browser context. It opens the page, types and
  saves with the keyboard, checks the stored revision through a second connection and reloads. Four
  browser starts each discard one warm-up journey.
- **`usableMs`** ends when the fields and Save accept input. **`confirmMs`** runs from the click that the
  keyboard causes on Save until `Saved.` is in the page. Both use the page's own clock.
- **`reload`** is warm only in the browser process, because the server forbids caching.
- **The folder** holds `run.json`, a screenshot and a Playwright trace of one more journey, which is not
  measured. Traces contain local paths, so keep them out of Git.

These are lab times. Without `--isolated`, a baseline and a quiet machine the run exits 2. Before a
time may block: agree the limits, capture both revisions on the same dedicated machine, and repeat a run that is
over once. Only two runs over the limit count as a regression.

To weigh the Workshop itself, build it and read the folder. This has no budget, so it exits 2. `initial`
is what `index.html` links. The first route can load some `lazy` scripts right away.

```sh
pnpm exec vp run --no-cache -F @gadgets/workshop-frontend build:assets
node inferOS/apps/screen-performance/cli.ts folder --dist packages/workshop-frontend/dist
```

## Remaining sign-off work

- A maintainer needs to agree the page limits, choose a budget for the Workshop and decide whether
  FAC-553 also needs a Workshop journey in the browser.

- A maintainer needs to review a real baseline, establish noise limits and repeat the comparison on the
  clean merged FAC-549 revision. Retain the exact command, revisions, owner, trigger, elapsed time, traces,
  decision and next step. Baseline review is a human process here.
- Exercise independent workers, real queue behavior and recovery after load subsides in an isolated
  environment. Set resource ceilings for that environment. The representative load, scheduled soak,
  time-series analysis and automated promotion pause remain open. A confirmed regression needs human
  review and a replay before promotion resumes.
- Choose the M1 model, approved reference hardware, runtime and resource limits. Use actual latency, memory,
  output correctness and cancellation results to decide which contexts and concurrency the product can
  support. Real inference, device monitoring and scheduled comparisons remain open.
- These examples and unit tests add no CI jobs or deployment behavior. A maintainer still needs to confirm
  pull-request and post-merge scheduling and collect sanitized FAC-550 examples on the sign-off revision.
