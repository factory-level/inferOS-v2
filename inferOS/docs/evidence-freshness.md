# Rehearse evidence freshness

From the repository root, replay the FAC-558 timeline with a simulated UTC clock.

```sh
node inferOS/apps/evidence-freshness/cli.ts timeline
```

The command prints a short timeline followed by the proposed matrix, a synthetic
finding and the evidence history grouped by suite. It reads Git HEAD and runs
entirely in memory. **All live schedules are inactive.** The example makes no
changes to jobs, exceptions, approvals or promotion.

## Proposed checks and owners

Run each suite once on a merged candidate and refresh daily at the time below.
The timeout also sets the deadline from the merge or daily start. The proposed
ceilings apply to one isolated run at a time per suite. Owners are example roles.

| Suite | Work | Owner | Daily UTC | Timeout | CPU cores | RAM |
| --- | --- | --- | --- | --- | --- | --- |
| FAC-551 | Draft timings on a matched runner | Performance | 01:00 | 15 min | 2 | 4 GiB |
| FAC-552 | Load after merge and endurance overnight | Reliability | 02:00 | 45 min | 4 | 8 GiB |
| FAC-553 | Browser and bundle budgets | Frontend | 03:00 | 20 min | 4 | 8 GiB |
| FAC-554 | Local model on reference hardware when available | Inference | 04:00 | 30 min | 8 | 32 GiB |
| FAC-555 | Static report refresh | Source review | 05:00 | 10 min | 1 | 2 GiB |
| FAC-556 | Dependency and artifact review | Supply chain | 06:00 | 15 min | 2 | 4 GiB |
| FAC-557 | Authorization matrix | Access review | 07:00 | 10 min | 2 | 4 GiB |

A result must match the revision, artifact and trigger. A manual rehearsal cannot
fill a merge or daily slot. The latest daily slot after merge requires new evidence.
Receipts stay in arrival order. The latest completed attempt decides a slot,
so a delayed earlier pass cannot clear a later failure. A non-pass wins a tie.
Blank revision, artifact, owner or evidence fields cannot establish a pass.
Evidence expires 24 hours after completion. A slot is pending until its deadline
and missed at the deadline. Cancelled, incomplete, stale and inactive results
cannot satisfy it. A retry can fill the slot, with all attempts retained.

The report suggests a retry five minutes after detection for missing, cancelled,
stale or incomplete evidence. Failed, confirmed or inactive runs need a human
decision. No retry is dispatched. Keep the [retry limits](retry-limits.md) and
[escalation rules](../../ESCALATION_RULES.md) in force.

## Walkthrough for FAC-550

The clock starts on 2 December 2026. Each row can be replayed separately by
replacing `timeline` with the scene name.

| Scene | UTC | What the reviewer sees |
| --- | --- | --- |
| `missed` | 07:10 | A manual rehearsal cannot satisfy FAC-552. The 02:45 deadline passed. |
| `failed` | 07:12 | Reliability sees the first failed run. Promotion pauses. |
| `handoff` | 07:14 | A second failure stays in the same record. The reliability lead takes over. |
| `retry` | 07:16 | A clean rerun arrives. The finding is due for review. |
| `late` | 07:18 | Confirmation of the earlier regression arrives. The exception expires. Promotion stays paused. |
| `corrected` | 07:22 | All seven merge results match fixture-B and build-B. FAC-552 names the failed evidence. FAC-556 verifies removal for the exact finding and scope. The simulated promotion review can resume. |

A confirmed regression requires a passing merge on a new revision and artifact
that names the original evidence and starts after confirmation. Keep that repair
in the history for subsequent builds. Returning to the affected artifact pauses
the rehearsal again.

Run `check` for an independent clean example and `inactive` for missing local-model
hardware. Exit 0 means ready in this simulation, 1 means paused or under review
and 2 means incomplete. The timeline exits with the last scene's result.

The inherited example covers only `offline-helper/v1/repository`. Its history
names the owner, reason, fixture reviewer, review deadline, expiry and target
revision. It warns within 24 hours, reopens on scope change or expiry and never
renews itself. An extension needs a distinct, later decision with a rationale and
an end date within seven days of that decision. These bounds are proposals.
An exception cannot change a failed result. Only fresh, scoped remediation
evidence on the target revision demonstrates closure.

## Integration still needed

Run `node inferOS/tooling/verify/cli.ts list` to inspect the checks registered
in this checkout. The seven suites above are proposed integrations. FAC-551
and FAC-552 plan to use the draft performance check and load modes. FAC-556
references the dependency evidence walkthrough and FAC-557 the draft access
tests. Those entry points belong to separate work and need verification on
the combined candidate. The rehearsal invokes none of them.

FAC-553, FAC-554 and FAC-555 need browser, model and approved report sources.
[Security evidence](security-evidence.md) feeds these rules from FAC-555 and FAC-556 records.
The existing [verification pipeline](verification.md) documents related checks.
A maintainer still needs to approve owners, limits and any operational changes.
This example has no scheduler, resource enforcement, persistent evidence store,
authenticated decisions or live promotion control.

For FAC-549 run the command on the clean candidate and keep `sourceRevision`,
owner, trigger, command, Node version, elapsed milliseconds and decision together.
The CLI records the starting Git HEAD separately. Uncommitted or untracked
changes, or a change of HEAD during replay, leave `sourceRevision` null.
Such a rehearsal can check the example but cannot stand for a committed revision. The
`fixture://` references identify synthetic records in that output. Separate
runner evidence tied to the same candidate is needed for real sign-off.
