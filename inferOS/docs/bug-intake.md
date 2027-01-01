# Bug intake

The local part of FAC-571. It takes the records of one bug report, decides what the report is, and
writes at most one receipt asking for one repair. **Every record it accepts is synthetic.** It calls
no service, runs no replay, starts no repair and records no approval.

## Try it

From the repo root:

```sh
node inferOS/apps/bug-intake/cli.ts demo
```

The demo makes 12 deliveries to one ledger in a temporary folder, which it opens again each time. It
prints each decision, the repair jobs it added and whether both match the expected result.

| Delivery | Result | New jobs |
| --- | --- | --- |
| A regression | `new-regression` | 1 |
| The same case again | the first receipt | 0 |
| A defect that the base also has | `existing-defect` | 1 |
| A second report, then a trial finding, of the regression | `duplicate`, twice | 0 |
| Two attempts that show nothing | open, `not-reproduced` | 0 |
| A report with a detail missing, twice | open, one question | 0 |
| A report that also asks for a deployment and a deletion | `new-regression`, same scope | 1 |
| No Bug label, or a run with another base commit | refused | 0 |
| A bot reply | ignored | 0 |

To run one case from files:

```sh
dir=$(mktemp -d) && mkdir "$dir/ledger"
node inferOS/apps/bug-intake/cli.ts example regression case > "$dir/case.json"
node inferOS/apps/bug-intake/cli.ts example regression manifest > "$dir/host.json"
node inferOS/apps/bug-intake/cli.ts case "$dir/case.json" --manifest "$dir/host.json" --ledger "$dir/ledger"
```

Run the last command again to get the same receipt with `"delivery": "repeat"`. It exits with 0 for a
decision, 1 for a case that is open, ignored or refused, and 2 when it could not run.

## Input

[`schema.ts`](../apps/bug-intake/schema.ts) defines both files. Unknown fields are refused.

- **The case** holds the post, the issue, the Linear handoff, up to two candidate attempts and one
  base run. All of it is evidence. The post's text is never read for instructions or copied to a
  receipt.
- **The host manifest** is the only source of the commits, scope, owners, test, fixture and budget.
  It also says whether the requirement treats the symptom as a violation. Load it from the host's own
  configuration, never from the report or the handoff.

IDs must have a demo form, such as `DEMO-101` and `demo-run-1`, and links must end in `.invalid`. A
real Linear ID or Slack link is refused. A simple pattern also refuses email addresses, live links
and common tokens in text. It catches mistakes and does not replace redaction.

## Decisions

| Evidence | Disposition | State |
| --- | --- | --- |
| A detail is missing, or differs from the manifest | `missing-details`, `conflicting-details` | open |
| Fewer than three runs | `evidence-incomplete` | open |
| A run's setup failed | `setup-failure` | open |
| A run is unclear or shows another symptom | `unclear-observation` | open |
| One attempt of two shows the symptom | `intermittent` | open |
| Neither attempt shows it | `not-reproduced` | open |
| Both show it and the requirement is undecided | `unclear-requirement` | open |
| Both show it and it is intended | `expected-behavior` | decided |
| Both show it and the base does not | `new-regression` | decided |
| Both show it and so does the base | `existing-defect` | decided |
| As the last two, but a job for it exists | `duplicate` | decided |

Records that contradict each other or the manifest are refused and nothing is saved. So are runs that
share an ID, evidence or a browser profile, and a workflow that someone started by hand.

An open case can come back with more evidence. A decided case keeps its decision. If its evidence has
changed, the result says `repeat-with-new-evidence` and a person should compare the two.

Two reports are duplicates when the surface, symptom, kind of defect and target commit all match. The
target is the candidate for a regression and the base for an existing defect.

## Receipt

One receipt carries `caseId`, `runId`, `jobId`, `baseCommit`, `candidateCommit`, `owner`, `scope`,
`testFingerprint`, `fixtureFingerprint`, `workflowRunId`, `rootReference`, `linearId` and `evidence`.

- `runId` is the delivery that created it. `attemptRunIds` and `baseRunId` name the replays.
- `jobId` comes from the symptom, so the same symptom always has the same job ID.
- `owner` is the candidate owner for a regression and the maintenance owner for an existing defect.
- `dispatched` is always `false` and `ownerDecision` is always `not-recorded`.

## Ledger

The ledger is one SQLite file in the folder you name. The folder must exist, must not be a link and
must hold nothing else. Each delivery is one transaction, so a crash saves all of it or none, and two
processes delivering the same case create one job. A root post, issue, workflow run and case stay
linked to each other. Any other combination is refused.

## Connecting it

None of this exists yet. Each step needs its own review.

1. **Collector:** turn the real post, issue and handoff into redacted records. Real IDs need a
   reviewed change to the schema, which refuses them today.
2. **Replay runner:** run the two attempts and the base, and report what was seen. This module trusts
   the reported commits, fingerprints and fresh profiles. It cannot check them.
3. **Dispatcher:** call `triage()` from [`triage.ts`](../apps/bug-intake/triage.ts) with the host's
   manifest. Get the owner's decision before acting on a receipt, and use `jobId` to start it once.
4. **Replies:** post `question` or `nextStep` to the source thread, except when `delivery` is `repeat`.

## Not shown

FAC-571 still needs live evidence for the Slack filing, the synced issue, the automatic workflow run,
the Chromium attempts, the minimized failure, the thread replies and the worker's own receipt. The
demo proves none of those. Records are not authenticated, and a repeated key inside a JSON file keeps
its last value.
