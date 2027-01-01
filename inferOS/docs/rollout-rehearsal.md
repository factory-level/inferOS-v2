# Rehearsing a release

This shows, with fake people on one machine, that a flagged change can be watched, stopped and undone. It
releases nothing and there is no product flag. The rules are in
[`libs/rollout`](../libs/rollout/index.ts) and the rehearsal is in
[`apps/rollout-rehearsal`](../apps/rollout-rehearsal/canary.ts).

## Run it

Exit 0 is a recommendation to review, or a good rollback. 1 is a halt or a problem. 2 means it could not run.

```sh
node inferOS/apps/rollout-rehearsal/cli.ts canary healthy
# Broken on purpose: each exits 1
node inferOS/apps/rollout-rehearsal/cli.ts canary invariant-breach
node inferOS/apps/rollout-rehearsal/cli.ts canary error-regression
node inferOS/apps/rollout-rehearsal/cli.ts canary latency-regression
node inferOS/apps/rollout-rehearsal/cli.ts canary missing-telemetry
# The off switch, a restart and the same operation again
node inferOS/apps/rollout-rehearsal/cli.ts rollback
# A candidate that cannot be rolled back safely: exits 1
node inferOS/apps/rollout-rehearsal/cli.ts rollback trims-text
```

## The flag

- It is `off`, or a `canary` for 1 to 50 percent. A missing, unknown or malformed flag is off.
- The same person always gets the same path. Raising the percentage only adds people.
- It chooses a path and nothing else. Both paths ask the same permission and keep the same
  [checked rules](decision-trace.md).

## The plan

[`plan.json`](../apps/rollout-rehearsal/plan.json) is fixed before the run, and the record repeats it.
The rehearsal handles one complete round per virtual second. It refuses fractional rounds before
the first request. A complete trace runs from event one to the visible result with no gaps or repeats.

| Guard | Halts when |
|---|---|
| Invariants | one request on either path breaks a rule |
| Telemetry | one request on either path has an incomplete trace |
| Errors | the candidate's share of failed requests is over the current path's by more than 0.02 |
| Latency | the candidate's 95th percentile is over 1.5 times the current path's |
| Evidence | the window of 6 virtual seconds ends with fewer than 50 requests on a path |

Requests are counted where they are sent, so lost telemetry cannot hide itself. Errors and latency are
compared once both paths have 50 requests. The numbers suit this small rehearsal. They are not a proposal
for real traffic.

## Two separate decisions

1. **The change is ready to look at.** The best result of a run is `recommend_review`, and
   `releaseAuthorized` is always false. A run never raises the percentage. It can only turn the flag off.
2. **People get it.** A person decides that separately, under the [escalation rules](../../ESCALATION_RULES.md).

## Rolling back

1. Turn the flag off. The next request uses the current path.
2. Restart if needed. Nothing has to be migrated, because both paths store the same.
3. Send unconfirmed saves again with the same key. Finished ones return the first result.
4. Compare revisions with operations. They are equal when nothing was written twice.

**What a rollback does not undo:** saves made by the canary stay, their keys stay used, and people have seen
the answers. A candidate that stores anything in a new form, such as trimmed text, makes the current path
refuse an honest retry. Such a change needs its own migration and restore plan first.
