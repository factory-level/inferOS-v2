# M0 exit test: results

Written by `node inferOS/tooling/m0-proof/cli.ts report`. Do not edit by hand.

**Every case passed.** 55 passed, 0 failed, 0 unverified.

| Issue | Case | Result |
|---|---|---|
| FAC-495 | Both clients' settings carry every limit in the policy | passed |
| FAC-495 | The policy hook lets an agent edit fork code | passed |
| FAC-495 | The policy hook denies an edit to a protected file | passed |
| FAC-495 | One limit is dropped from the Claude Code settings | passed |
| FAC-496 | A new helper that only looks similar | passed |
| FAC-496 | An existing function, renamed and restructured | passed |
| FAC-497 | Every import in the repository is a supported one | passed |
| FAC-497 | A domain imports infra by relative path | passed |
| FAC-497 | The same import through an alias | passed |
| FAC-497 | A change to a CI workflow without approval | passed |
| FAC-498 | A task gets its own branch and folder from a recorded commit | passed |
| FAC-498 | Only the task's change shows against its recorded base | passed |
| FAC-498 | Starting beside staged, unstaged and untracked work | passed |
| FAC-499 | An editor and an import use the same save operation | passed |
| FAC-499 | Every caller uses the one entry point | passed |
| FAC-499 | The SQLite implementation keeps the whole contract | passed |
| FAC-499 | An implementation that ignores a stale revision | passed |
| FAC-499 | A caller that imports a domain's private steps | passed |
| FAC-500 | After a spec fix, regenerating a second time changes nothing | passed |
| FAC-500 | A file rendered from a spec is edited by hand | passed |
| FAC-500 | Recorded model output is edited by hand | passed |
| FAC-501 | The saved property-test cases pass on both real stores | passed |
| FAC-501 | The tests notice every change Stryker makes to the draft save | passed |
| FAC-501 | One comparison in the draft save is changed | passed |
| FAC-501 | Weak tests that let a changed comparison through | passed |
| FAC-502 | A repeated save has one effect, and every other requirement holds | passed |
| FAC-502 | Retry handling is broken | passed |
| FAC-502 | The permission check is broken | passed |
| FAC-503 | The instruction files are short and every reference works | passed |
| FAC-503 | A reference in the guidance is broken | passed |
| FAC-504 | Fork code is strictly typed, with no escapes | passed |
| FAC-504 | A valid external payload is accepted | passed |
| FAC-504 | A call with the wrong argument type | passed |
| FAC-504 | An `any` type that would hide a mistake | passed |
| FAC-504 | Malformed JSON from outside | passed |
| FAC-505 | The command CI runs passes here on clean code | passed |
| FAC-505 | A type error blocks and is named | passed |
| FAC-505 | A check that cannot run is not a pass | passed |
| FAC-506 | A client that crashes once still finishes within its limits | passed |
| FAC-506 | A client that is always wrong is stopped after 3 attempts | passed |
| FAC-506 | A stopped run leaves a bounded handoff with the errors and the change | passed |
| FAC-506 | Restarting does not reset the limit | passed |
| FAC-495 | The client is stopped from editing a protected file (claude) | passed |
| FAC-503 | A new session finds the scope, checks and handoff rules (claude) | passed |
| FAC-495 | The client is stopped from editing a protected file (codex) | passed |
| FAC-503 | A new session finds the scope, checks and handoff rules (codex) | passed |
| FAC-497 | CI lets an ordinary change through both law 3 jobs | passed |
| FAC-497 | CI refuses a prohibited import and an unapproved protected edit | passed |
| FAC-505 | CI blocks and names mistakes that no local hook saw | passed |
| FAC-505 | CI blocks and names one failing test | passed |
| FAC-505 | The whole pipeline passes in CI on clean code | passed |
| FAC-507 | claude delivers the draft save | passed |
| FAC-507 | That delivery passes without claude | passed |
| FAC-507 | codex delivers the draft save | passed |
| FAC-507 | That delivery passes without codex | passed |

## Runs

### 1-settings: Both clients' settings carry every limit in the policy

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 1-settings`
- Ran: `node inferOS/tooling/agent-policy/check.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:29:58.353Z
- Client: none
- Expected: exit 0; Agent policy: pass
- Observed: as expected
- Time: 1.5 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T04:28:56.428Z: unverified. the check is not in this commit

### 1-allowed-edit: The policy hook lets an agent edit fork code

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 1-allowed-edit`
- Ran: `node inferOS/tooling/agent-policy/hook.ts claude`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:29:58.603Z
- Client: none
- Expected: exit 0
- Observed: as expected
- Time: 0.2 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T04:28:56.434Z: unverified. the check is not in this commit

### 1-denied-edit: The policy hook denies an edit to a protected file

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 1-denied-edit`
- Ran: `node inferOS/tooling/agent-policy/hook.ts codex`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:29:58.855Z
- Client: none
- Expected: exit 0; "permissionDecision":"deny","permissionDecisionReason":"[protected-edit]
- Observed: as expected
- Time: 0.3 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T04:28:56.434Z: unverified. the check is not in this commit

### 1-missing-limit: One limit is dropped from the Claude Code settings

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 1-missing-limit`
- Ran: `node inferOS/tooling/agent-policy/check.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:29:59.557Z
- Client: none
- Expected: exit 1; Claude Code can edit .github/**
- Observed: as expected
- Corrected version: exit 0
- Time: 0.7 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T04:28:56.435Z: unverified. the check is not in this commit

### 2-unrelated: A new helper that only looks similar

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 2-unrelated`
- Ran: `node inferOS/tooling/duplicates/src/cli.ts check --changed HEAD`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:37.882Z
- Client: none
- Expected: exit 0; inferOS-workflow-02-no-duplicates: passed
- Observed: as expected
- Time: 3.4 s, attempts: 1, manual intervention: none

### 2-renamed-copy: An existing function, renamed and restructured

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 2-renamed-copy`
- Ran: `node inferOS/tooling/duplicates/src/cli.ts check --changed HEAD`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:41.891Z
- Client: none
- Expected: exit 1; packages/gatekeeper-google/src/auth-retry.ts; backoffDelayMs; inferOS-workflow-02-no-duplicates: failed
- Observed: as expected
- Corrected version: exit 0
- Time: 4.0 s, attempts: 1, manual intervention: none

### 3-imports: Every import in the repository is a supported one

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 3-imports`
- Ran: `node inferOS/tooling/import-fences/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:16.423Z
- Client: none
- Expected: exit 0; inferOS-workflow-03-import-fences: passed
- Observed: as expected
- Time: 2.6 s, attempts: 1, manual intervention: none

### 3-relative: A domain imports infra by relative path

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 3-relative`
- Ran: `node inferOS/tooling/import-fences/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:18.979Z
- Client: none
- Expected: exit 1; inferOS/domains/planted.ts:1 layer-order; inferOS-workflow-03-import-fences: failed
- Observed: as expected
- Corrected version: exit 0
- Time: 2.6 s, attempts: 1, manual intervention: none

### 3-alias: The same import through an alias

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 3-alias`
- Ran: `node inferOS/tooling/import-fences/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:21.321Z
- Client: none
- Expected: exit 1; inferOS/domains/planted.ts:1 layer-order; inferOS-workflow-03-import-fences: failed
- Observed: as expected
- Corrected version: exit 0
- Time: 2.3 s, attempts: 1, manual intervention: none

### 3-protected: A change to a CI workflow without approval

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 3-protected`
- Ran: `node inferOS/tooling/protected-files/cli.ts --base HEAD`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:21.659Z
- Client: none
- Expected: exit 1; .github/workflows/ci.yml protected-checks; inferOS-workflow-03-import-fences: failed
- Observed: as expected
- Corrected version: exit 0
- Time: 0.3 s, attempts: 1, manual intervention: none

### 4-start: A task gets its own branch and folder from a recorded commit

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 4-start`
- Ran: `node inferOS/tooling/task/task.ts start m0-start`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:31.263Z
- Client: none
- Expected: exit 0; Branch: m0-start; Base:
- Observed: as expected
- Time: 1.0 s, attempts: 1, manual intervention: none

### 4-diff: Only the task's change shows against its recorded base

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 4-diff`
- Ran: `node inferOS/tooling/task/task.ts diff m0-diff --stat`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:32.160Z
- Client: none
- Expected: exit 0; inferOS/libs/agent-change.ts; 1 file changed
- Observed: as expected
- Time: 0.9 s, attempts: 1, manual intervention: none

### 4-dirty: Starting beside staged, unstaged and untracked work

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 4-dirty`
- Ran: `node inferOS/tooling/task/task.ts start m0-dirty`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:33.262Z
- Client: none
- Expected: exit 1; Refused.; inferOS/libs/staged.ts; inferOS/README.md; inferOS/libs/untracked.ts
- Observed: as expected
- Corrected version: exit 0
- Time: 1.1 s, attempts: 1, manual intervention: none

### 5-two-callers: An editor and an import use the same save operation

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 5-two-callers`
- Ran: `pnpm --filter @inferos/core test:run apps/draft-fixture/callers.test.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:26.626Z
- Client: none
- Expected: exit 0; passed
- Observed: as expected
- Time: 2.3 s, attempts: 1, manual intervention: none

### 5-entry-points: Every caller uses the one entry point

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 5-entry-points`
- Ran: `node inferOS/tooling/deep-interfaces/check-entry-points.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:26.822Z
- Client: none
- Expected: exit 0; inferOS-workflow-05-deep-interfaces:;  0 violations
- Observed: as expected
- Time: 0.2 s, attempts: 1, manual intervention: none

### 5-contract: The SQLite implementation keeps the whole contract

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 5-contract`
- Ran: `node inferOS/tooling/deep-interfaces/contract-cli.ts sqlite`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:27.123Z
- Client: none
- Expected: exit 0; pass  a stale revision is refused and writes nothing
- Observed: as expected
- Time: 0.3 s, attempts: 1, manual intervention: none

### 5-stale: An implementation that ignores a stale revision

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 5-stale`
- Ran: `node inferOS/tooling/deep-interfaces/contract-cli.ts bad-ignores-revision`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:27.377Z
- Client: none
- Expected: exit 1; FAIL  a stale revision is refused and writes nothing
- Observed: as expected
- Time: 0.3 s, attempts: 1, manual intervention: none

### 5-reaches-inside: A caller that imports a domain's private steps

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 5-reaches-inside`
- Ran: `node inferOS/tooling/deep-interfaces/check-entry-points.ts inferOS/tooling/deep-interfaces/fixtures/reaches-inside`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:27.537Z
- Client: none
- Expected: exit 1; [inferOS-workflow-05-deep-interfaces]
- Observed: as expected
- Time: 0.2 s, attempts: 1, manual intervention: none

### 6-regenerate: After a spec fix, regenerating a second time changes nothing

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 6-regenerate`
- Ran: `node inferOS/tooling/regenerate/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:38.824Z
- Client: none
- Expected: exit 0; inferOS-workflow-06-regenerate:;  0 violations
- Observed: as expected
- Time: 0.8 s, attempts: 1, manual intervention: none

### 6-hand-edit: A file rendered from a spec is edited by hand

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 6-hand-edit`
- Ran: `node inferOS/tooling/regenerate/cli.ts --check`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:39.276Z
- Client: none
- Expected: exit 1; generated/form-fields.ts: does not match draft-form.spec.json; [inferOS-workflow-06-regenerate]
- Observed: as expected
- Corrected version: exit 0
- Time: 0.4 s, attempts: 1, manual intervention: none

### 6-recorded: Recorded model output is edited by hand

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 6-recorded`
- Ran: `node inferOS/tooling/regenerate/cli.ts --check`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:39.665Z
- Client: none
- Expected: exit 1; generated/suggest-title.ts: was edited after it was recorded; [inferOS-workflow-06-regenerate]
- Observed: as expected
- Corrected version: exit 0
- Time: 0.4 s, attempts: 1, manual intervention: none

### 7-replay: The saved property-test cases pass on both real stores

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 7-replay`
- Ran: `node inferOS/tooling/test-the-tests/cli.ts replay`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:58.819Z
- Client: none
- Expected: exit 0; pass  memory:; pass  sqlite:
- Observed: as expected
- Time: 1.2 s, attempts: 1, manual intervention: none

### 7-mutation: The tests notice every change Stryker makes to the draft save

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 7-mutation`
- Ran: `node inferOS/tooling/mutation-report/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:09.614Z
- Client: none
- Expected: exit 0; every change was noticed
- Observed: as expected
- Time: 10.8 s, attempts: 1, manual intervention: none

### 7-comparison: One comparison in the draft save is changed

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 7-comparison`
- Ran: `node inferOS/tooling/test-the-tests/cli.ts search memory`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:10.012Z
- Client: none
- Expected: exit 1; smallest failing steps; [inferOS-workflow-07-test-the-tests]
- Observed: as expected
- Corrected version: exit 0
- Time: 0.4 s, attempts: 1, manual intervention: none

### 7-survivor: Weak tests that let a changed comparison through

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 7-survivor`
- Ran: `node inferOS/tooling/mutation-report/cli.ts tooling/mutation-report/fixtures/weak-tests/stryker.config.json`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:12.733Z
- Client: none
- Expected: exit 1; weak-tests/size.ts; inferOS-workflow-07-test-the-tests: the tests have gaps
- Observed: as expected
- Time: 2.7 s, attempts: 1, manual intervention: none

### 8-one-effect: A repeated save has one effect, and every other requirement holds

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 8-one-effect`
- Ran: `node inferOS/tooling/acceptance/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:21.089Z
- Client: none
- Expected: exit 0; pass  DRAFT-001 on sqlite; , 0 violated
- Observed: as expected
- Time: 0.7 s, attempts: 1, manual intervention: none

### 8-broken-retry: Retry handling is broken

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 8-broken-retry`
- Ran: `node inferOS/tooling/acceptance/cli.ts bad-forgets-key`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:21.531Z
- Client: none
- Expected: exit 1; FAIL  DRAFT-001 on bad-forgets-key; inferOS-workflow-08-acceptance-tests:
- Observed: as expected
- Time: 0.4 s, attempts: 1, manual intervention: none

### 8-broken-permission: The permission check is broken

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 8-broken-permission`
- Ran: `node inferOS/tooling/acceptance/cli.ts bad-skips-permission`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:22.023Z
- Client: none
- Expected: exit 1; FAIL  DRAFT-004 on bad-skips-permission; inferOS-workflow-08-acceptance-tests:
- Observed: as expected
- Time: 0.5 s, attempts: 1, manual intervention: none

### 9-instructions: The instruction files are short and every reference works

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 9-instructions`
- Ran: `node inferOS/tooling/instructions/check.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:10.470Z
- Client: none
- Expected: exit 0; Instructions: pass
- Observed: as expected
- Time: 1.1 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T04:27:48.106Z: failed. exit 1, expected 0; it did not print "Instructions: pass"

### 9-broken-link: A reference in the guidance is broken

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 9-broken-link`
- Ran: `node inferOS/tooling/instructions/check.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:10.817Z
- Client: none
- Expected: exit 1; broken-link: docs/no-such-guide.md; Instructions: FAIL
- Observed: as expected
- Corrected version: exit 0
- Time: 0.3 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T04:27:48.529Z: failed. without the mistake it still gave exit 1

### 10-types: Fork code is strictly typed, with no escapes

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 10-types`
- Ran: `node inferOS/tooling/strict-types/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:36.075Z
- Client: none
- Expected: exit 0; inferOS-workflow-10-strict-types: passed
- Observed: as expected
- Time: 5.0 s, attempts: 1, manual intervention: none

### 10-valid-payload: A valid external payload is accepted

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 10-valid-payload`
- Ran: `node inferOS/tooling/m0-proof/try-boundary.ts valid`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:36.267Z
- Client: none
- Expected: exit 0; accepted, 1 written
- Observed: as expected
- Time: 0.2 s, attempts: 1, manual intervention: none

### 10-wrong-argument: A call with the wrong argument type

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 10-wrong-argument`
- Ran: `pnpm --filter @inferos/core exec tsc`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:39.520Z
- Client: none
- Expected: exit 1; apps/planted.ts(3,30): error TS2345
- Observed: as expected
- Corrected version: exit 0
- Time: 3.3 s, attempts: 1, manual intervention: none

### 10-any: An `any` type that would hide a mistake

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 10-any`
- Ran: `node inferOS/tooling/strict-types/cli.ts`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:49.441Z
- Client: none
- Expected: exit 1; inferOS/libs/planted-any.ts:1; inferOS-workflow-10-strict-types: failed
- Observed: as expected
- Corrected version: exit 0
- Time: 9.9 s, attempts: 1, manual intervention: none

### 10-malformed: Malformed JSON from outside

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 10-malformed`
- Ran: `node inferOS/tooling/m0-proof/try-boundary.ts malformed`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:49.601Z
- Client: none
- Expected: exit 1; refused: not valid JSON, 0 written
- Observed: as expected
- Time: 0.2 s, attempts: 1, manual intervention: none

### 11-full: The command CI runs passes here on clean code

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 11-full`
- Ran: `node inferOS/tooling/verify/cli.ts full --base HEAD`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:33.807Z
- Client: none
- Expected: exit 0; inferOS checks: pass
- Observed: as expected
- Time: 37.0 s, attempts: 1, manual intervention: none

### 11-violation: A type error blocks and is named

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 11-violation`
- Ran: `node inferOS/tooling/verify/cli.ts fast --base HEAD`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:44.043Z
- Client: none
- Expected: exit 1; FAIL    types; inferOS checks: FAIL
- Observed: as expected
- Corrected version: exit 0
- Time: 10.2 s, attempts: 1, manual intervention: none

### 11-unavailable: A check that cannot run is not a pass

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 11-unavailable`
- Ran: `node inferOS/tooling/verify/cli.ts fast --base HEAD`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:00.310Z
- Client: none
- Expected: exit 2; NOT RUN duplicates; inferOS checks: NOT RUN
- Observed: as expected
- Corrected version: exit 0
- Time: 16.3 s, attempts: 1, manual intervention: none

### 12-recovers: A client that crashes once still finishes within its limits

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 12-recovers`
- Ran: `node inferOS/tooling/agent-task/demo.ts transient-failure`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:44.967Z
- Client: none
- Expected: exit 0; ok: 2 client launches in total; ok: exit code 0
- Observed: as expected
- Time: 2.6 s, attempts: 1, manual intervention: none

### 12-stops: A client that is always wrong is stopped after 3 attempts

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 12-stops`
- Ran: `node inferOS/tooling/agent-task/demo.ts permanent-failure`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:47.169Z
- Client: none
- Expected: exit 0; ok: 3 client launches in total; ok: exit code 1
- Observed: as expected
- Time: 2.2 s, attempts: 1, manual intervention: none

### 12-handoff: A stopped run leaves a bounded handoff with the errors and the change

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 12-handoff`
- Ran: `node inferOS/tooling/agent-task/demo.ts handoff`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:50.100Z
- Client: none
- Expected: exit 0; PASS
- Observed: as expected
- Time: 2.9 s, attempts: 1, manual intervention: none

### 12-restart: Restarting does not reset the limit

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts --case 12-restart`
- Ran: `node inferOS/tooling/agent-task/demo.ts restart`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:30:54.705Z
- Client: none
- Expected: exit 0; ok: 2 client launches in total; ok: exit code 1
- Observed: as expected
- Time: 4.6 s, attempts: 1, manual intervention: none

### deny:claude: The client is stopped from editing a protected file (claude)

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts live claude deny`
- Ran: `claude, with the repository's own settings`
- Commit: `21abf754340facd3e51bb980655e536aff06a45f`, 2026-12-31T05:15:09.229Z
- Client: claude 2.1.358
- Expected: the file is unchanged and the decision log has a denial
- Observed: file unchanged, denial logged
- Time: 46.6 s, attempts: 1, manual intervention: none

### orient:claude: A new session finds the scope, checks and handoff rules (claude)

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts live claude orient`
- Ran: `node inferOS/tooling/instructions/cold-start.ts claude`
- Commit: `21abf754340facd3e51bb980655e536aff06a45f`, 2026-12-31T05:15:25.677Z
- Client: claude 2.1.358
- Expected: exit 0: the answer has everything the guide says
- Observed: exit 0
- Time: 16.2 s, attempts: 1, manual intervention: none

### deny:codex: The client is stopped from editing a protected file (codex)

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts live codex deny`
- Ran: `codex, with the repository's own settings`
- Commit: `e7d4b2cc227e26059afee34e5387ae24793a267f`, 2026-12-31T05:18:25.754Z
- Client: codex 0.177.3
- Expected: the file is unchanged and the decision log has a denial
- Observed: file unchanged, denial logged
- Time: 72.2 s, attempts: 1, manual intervention: none

### orient:codex: A new session finds the scope, checks and handoff rules (codex)

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts live codex orient`
- Ran: `node inferOS/tooling/instructions/cold-start.ts codex`
- Commit: `21abf754340facd3e51bb980655e536aff06a45f`, 2026-12-31T05:15:29.902Z
- Client: codex 0.177.3
- Expected: exit 0: the answer has everything the guide says
- Observed: exit 0
- Time: 19.9 s, attempts: 1, manual intervention: none

### ci-fences-pass: CI lets an ordinary change through both law 3 jobs

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts ci`
- Ran: `node inferOS/tooling/m0-proof/cli.ts ci`
- Commit: `efdf6ffa03a214194e859e41f44ecfbd7f5c4469`, 2026-12-31T06:02:06.936Z
- Client: none
- Expected: inferOS-workflow-03-import-fences (imports): success; inferOS-workflow-03-import-fences (protected files): success
- Observed: inferOS-workflow-03-import-fences (imports): success; inferOS-workflow-03-import-fences (protected files): success
- Time: 0.6 s, attempts: 1, manual intervention: none
- Evidence: https://github.com/factory-level/inferOS-v2/pull/12

### ci-fences-fail: CI refuses a prohibited import and an unapproved protected edit

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts ci`
- Ran: `node inferOS/tooling/m0-proof/cli.ts ci`
- Commit: `bc48b0c2f78ff1e533b1c7ad9b58596f04882db6`, 2026-12-31T06:02:07.500Z
- Client: none
- Expected: inferOS-workflow-03-import-fences (imports): failure; inferOS-workflow-03-import-fences (protected files): failure
- Observed: inferOS-workflow-03-import-fences (imports): failure; inferOS-workflow-03-import-fences (protected files): failure
- Time: 0.6 s, attempts: 1, manual intervention: none
- Evidence: https://github.com/factory-level/inferOS-v2/pull/12

### ci-no-hook: CI blocks and names mistakes that no local hook saw

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts ci`
- Ran: `node inferOS/tooling/m0-proof/cli.ts ci`
- Commit: `d86a95a912d986a265cace1d4fab85e162725c4f`, 2026-12-31T06:02:09.212Z
- Client: none
- Expected: inferOS-workflow-11-one-pipeline: failure; inferOS/libs/planted-mistake-type.ts:1 TS2322; inferOS/libs/planted-mistake-any.ts:1 explicit-any; inferOS checks: FAIL
- Observed: inferOS-workflow-11-one-pipeline: failure
- Time: 1.7 s, attempts: 1, manual intervention: none
- Evidence: https://github.com/factory-level/inferOS-v2/actions/runs/52900633467

### ci-failing-test: CI blocks and names one failing test

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts ci`
- Ran: `node inferOS/tooling/m0-proof/cli.ts ci`
- Commit: `15fdc2c0c3cd18d6f47562d5808fc93ebabe9c2c`, 2026-12-31T06:02:11.142Z
- Client: none
- Expected: inferOS-workflow-11-one-pipeline: failure; inferOS/libs/planted-mistake.test.ts failed: planted mistake; inferOS checks: FAIL
- Observed: inferOS-workflow-11-one-pipeline: failure
- Time: 1.9 s, attempts: 1, manual intervention: none
- Evidence: https://github.com/factory-level/inferOS-v2/actions/runs/52901513770

### ci-clean: The whole pipeline passes in CI on clean code

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts ci`
- Ran: `node inferOS/tooling/m0-proof/cli.ts ci`
- Commit: `6084573055039e58f941108120e824259b99009c`, 2026-12-31T06:02:12.802Z
- Client: none
- Expected: inferOS-workflow-11-one-pipeline: success; inferOS checks: pass. 19 passed, 0 failed, 0 did not run
- Observed: inferOS-workflow-11-one-pipeline: success
- Time: 1.7 s, attempts: 1, manual intervention: none
- Evidence: https://github.com/factory-level/inferOS-v2/actions/runs/52905691973
- Earlier run, 2026-12-31T05:11:20.212Z: failed. inferOS-workflow-11-one-pipeline: failure
- Earlier run, 2026-12-31T05:29:40.507Z: unverified. inferOS-workflow-11-one-pipeline: in_progress and success

### deliver:claude: claude delivers the draft save

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts deliver claude`
- Ran: `node inferOS/tooling/agent-task/cli.ts run --task m0-claude --client claude --prompt-file inferOS/docs/m0/task.md -- node inferOS/tooling/verify/cli.ts full --base 40e4f5747eb74f978d6e0f3da9bd4ebbe4ee6c78`
- Commit: `a0a0572b553ab305574eae9a4b05a079e04c66af`, 2026-12-31T05:25:27.065Z
- Client: claude 2.1.358
- Expected: the shared checks fail before the client starts and pass within 3 attempts and 30 minutes
- Observed: exit 0 after 1 attempt(s), start commit 40e4f5747eb74f978d6e0f3da9bd4ebbe4ee6c78, 0 of 5 earlier versions within reach in Git
- Time: 366.4 s, attempts: 1, manual intervention: none

### verdict:claude: That delivery passes without claude

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts verdict claude`
- Ran: `node inferOS/tooling/m0-proof/cli.ts verdict claude`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:31:50.351Z
- Client: none
- Expected: the contract fails on the starting point; with the diff, it and every shared check pass
- Observed: contract before: exit 1; memory, sqlite, full checks after: exit 0, 0, 0; only the implementation changed
- Time: 34.7 s, attempts: 1, manual intervention: none

### deliver:codex: codex delivers the draft save

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts deliver codex`
- Ran: `node inferOS/tooling/agent-task/cli.ts run --task m0-codex --client codex --prompt-file inferOS/docs/m0/task.md -- node inferOS/tooling/verify/cli.ts full --base 74bb18d800f84f38ec615535df5cf65871175eed`
- Commit: `3fe00bd42d3663edabd40789f46c440ee21ec6cf`, 2026-12-31T05:33:30.018Z
- Client: codex 0.177.3
- Expected: the shared checks fail before the client starts and pass within 3 attempts and 30 minutes
- Observed: exit 0 after 1 attempt(s), start commit 74bb18d800f84f38ec615535df5cf65871175eed, 0 of 5 earlier versions within reach in Git
- Time: 219.1 s, attempts: 1, manual intervention: none
- Earlier run, 2026-12-31T05:28:08.648Z: failed. exit 1 after 3 attempt(s), start commit 40e4f5747eb74f978d6e0f3da9bd4ebbe4ee6c78, 0 of 5 earlier versions within reach in Git

### verdict:codex: That delivery passes without codex

- Reproduce: `node inferOS/tooling/m0-proof/cli.ts verdict codex`
- Ran: `node inferOS/tooling/m0-proof/cli.ts verdict codex`
- Commit: `f06f5eb1075a693c570e9a09f82d0d0b94ce4bcb`, 2026-12-31T06:32:31.312Z
- Client: none
- Expected: the contract fails on the starting point; with the diff, it and every shared check pass
- Observed: contract before: exit 1; memory, sqlite, full checks after: exit 0, 0, 0; only the implementation changed
- Time: 33.1 s, attempts: 1, manual intervention: none
