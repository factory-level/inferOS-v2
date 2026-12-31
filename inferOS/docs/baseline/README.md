# Upstream baseline

[`upstream.json`](upstream.json) is the reviewed result of upstream's CI stages on
the pinned commit, `f34832987`, with nothing of ours in the tree. Compare a run
with it as described in [Local development](../local-development.md#the-baseline).

**Inherited failures: none.** 29,350 tests passed, none failed, 94 were
skipped and 5 are todo.

## How it was recorded

2026-12-30, Node 24.19.0, pnpm 11.17.0, Linux, 14 cores, 62 GB of memory.

- Two runs, one after the other, the second with outside network access blocked.
  All 13 stages and every test count matched.
- In both, `test-google-gatekeeper` was killed by upstream's 60-second limit on
  silence. No test in it failed. Rerun on its own, it passed, and that result is the
  one in `upstream.json`.
- Other work was using the machine: a video render, an index build and other test
  suites. **Durations are not comparable with a quiet machine.** Passes, failures and
  skips are.

### Why the groups run one at a time

Running every suite at once is not reproducible. Earlier full runs of the same commit:

- 14 tasks at once: one run passed everything, the next lost
  `@gadgets/google-gatekeeper` to the silence limit.
- 4 tasks at once: lost the same suite the same way.

On a quiet machine that suite's longest silence was 37 seconds, so any heavy load can
push it over. `@gadgets/workshop-backend` is the other one to watch: one of its
commands took 708 of its 900 seconds in the 14-task run.

If a group fails only with `with-timeout: no output for 60s`, rerun it alone with
`--package` before treating it as a regression. Do not raise the limit.

## Known flaky

These fail now and then without a code change. Rerun them; do not skip or relax them.

- **`@gadgets/google-gatekeeper`, unit tests**: the silence limit, as above.
- **`@gadgets/bundled-blueprints`, "answers FACT past 170 at once, and MAX/MIN over
  ranges too big to spread"**: 5,036 ms against a 5-second limit in one CI run,
  passed in the CI run before it.
- **`@gadgets/workshop-frontend-experimental`, "SplitLayout, with something beside the
  page > lays it out at the width it will have while it opens, and lets it follow its
  card once open"**: failed once in CI, timing out after 5.2 seconds with `expected
  "668px" not to match /px/`, on a change that did not touch it.

## Skipped by upstream

- **`google-gatekeeper`, 75 skipped and 5 todo**: 53 do not apply to one kind of
  binding, 22 are the wider tables that `GOOGLE_DOCS_WIDER_TESTS=1` turns on, and 5
  name recordings not made yet.
- **`microsoft-gatekeeper`, 12**: 9 need a real Microsoft 365 account and 3 only
  write sample files.
- **`workshop-backend`, 4**: a suite upstream turned off for timing out in CI.
- **`gatekeeper-scheduler`, 3**: can hang the test runner (cloudflare/workers-sdk#14180).

Separate live-vendor suites and the model evals are not part of `pnpm test`, so they
are not in the baseline.
