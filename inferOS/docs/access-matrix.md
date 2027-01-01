# Draft access across accounts

FAC-557 uses two synthetic accounts, two disposable workspaces and the
[existing draft service](save-draft.md). The task owner chose the access rules below. Changes to the
expected permissions require [human review](../../ESCALATION_RULES.md).

## Read the matrix

Account A owns workspace one and saves draft `D-17` under `op-42`. Account B owns workspace two.
A can grant B access to an individual draft in workspace one. A grant never includes other drafts.
The replay column asks for **A’s original operation** in workspace one.

| Caller in workspace one | Read | List | Replay A’s save | Save | Share or revoke |
| --- | --- | --- | --- | --- | --- |
| Owner A | Draft | All drafts | First result | Yes | Yes |
| Reader B | Granted draft | Granted IDs | Denied | Denied | Denied |
| Writer B | Granted draft | Granted IDs | Denied | Yes | Denied |
| Unrelated B | No record | Empty | Denied | Denied | Denied |
| Revoked B | No record | Empty | Denied | Denied | Denied |

Only the original account with **current write access** can replay a completed operation. An explicit
replay without a matching receipt is denied. A normal save can start a separate operation with the
same key in another account or workspace. Within an account and workspace, keys still span all drafts.
An identical retry returns the original revision. Changing the contents under that key gives a conflict.

The [application fixture](../apps/draft-access/workspace.ts) checks the active grant on each request.
Only its host can open sessions, inspect disposable state and give out the reviewer handle. Owners,
readers and writers receive no audit access with their role. A reviewer sees each account’s redacted
decisions and [traces](decision-trace.md) separately. The audit covers all five actions. Domain traces
cover loads and saves, including retries. The [fixture](../infra/draft-access/storage.ts) opens a fresh
memory or SQLite service per workspace. Its in-memory index records the scoped key and draft ID
after each successful save. Grants and the index last for the lifetime of the fixture.

## Reproduce the local comparison

Run these commands from the repository root. The first prints a compact row for every role on each
store. Each check mark means actual visibility, results, stored effects and audit decisions matched
the displayed expectations. A denied read returns no record and a denied list is empty.

```sh
pnpm --filter @inferos/core test:run apps/draft-access/matrix.test.ts --reporter=verbose
pnpm --filter @inferos/core test:run apps/draft-access --reporter=verbose
pnpm --filter @inferos/core test:run apps/draft-access/sessions.test.ts -t 'planted cached success' --reporter=verbose
```

The [matrix](../apps/draft-access/matrix.test.ts) compares all 25 decisions per store. The
[session cases](../apps/draft-access/sessions.test.ts) also use the existing editor. The tests compare
drafts, the receipt index and grants around refusals and retries. SQLite also exposes stored rows
for direct comparison. The memory service exposes drafts through reads and verifies receipts by
replay and effect counters. No request text goes into the audit.

## Replay a revocation

B saves revision 2 while authorized. A revokes B’s grant before the retry. The last command runs
the following comparison in disposable workspaces on both adapters.

| Client on retry | Expected answer | Observed answer | Refusal events | Stored state |
| --- | --- | --- | --- | --- |
| Planted cache of earlier success | Denied | Saved | 0 | Unchanged |
| Corrected client | Denied | Denied | 1 | Unchanged |

The faulty client answered locally. The corrected client asks again. A fresh session also gets a
refusal. A reader grant lets B reload the draft but still prevents replay. After A restores write
access, B can resume by retrying the original request. The result is revision 2 even if A has since
saved revision 3. No new revision is written.

Revocation clears the fixture’s displayed view on the next access. The user may remember text
already seen. A save that passed its permission check can finish under the
[existing timing rule](save-draft.md#decide-who-may-save).

## Coverage and handoff

These are ordinary functional tests. They exercise the synthetic application and both registered
draft adapters. They do not cover live accounts, an upstream Gatekeeper or a browser.

For FAC-549, record the exact candidate SHA, reviewer, trigger, commands, elapsed time and result
for the PR matrix and the complete integration run on the merged SHA. Missing protected cases,
an adapter that did not run or a missing merged run mean **incomplete coverage**. The ordinary tests
alone cannot establish protected registration or merged verification. The table above is the
sanitized revocation example for FAC-550.
