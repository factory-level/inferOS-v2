# M0.1 evidence matrix

Written by `node inferOS/apps/evidence/cli.ts report`. Do not edit by hand. [How to read and repeat it](README.md).

**Candidate verdict: fail.** 18 pass, 1 fail, 16 pending.
Only items that count as `required` decide it. Pending is not a pass.

- Base: `0e70c2e61b7d907898b5f94a3a7bb63c906e64b5`
- Candidate: `0f7d4b504d29cf74fff4bcbe86648393af3db52b`
- Policy fingerprint: `4adf7bbb29dc8697`
- Fixture fingerprint: `5a1128c0b9d82fca`
- Tools: node 24.19.0, git version 2.43.0, linux-x64, lockfile 0fc8d7912fe1
- Time in the counted runs: 1932 s. Manual interventions: 0

## The 12 laws

| ID | What | Issue | Counts as | Verdict | Next adopter |
|---|---|---|---|---|---|
| [L01](#l01) | Least privilege | FAC-495 | required | pass | M1, Location Gatekeeper (FAC-509) |
| [L02](#l02) | No duplicates | FAC-496 | required | pass | M1, every new module |
| [L03](#l03) | Import fences and protected files | FAC-497 | required | pass | M1, domains/places |
| [L04](#l04) | Clean tree | FAC-498 | required | pass | M1, every task |
| [L05](#l05) | Deep interfaces | FAC-499 | required | pass | M1, domains/places |
| [L06](#l06) | Regenerate | FAC-500 | required | pass | M3, templates |
| [L07](#l07) | Test the tests | FAC-501 | required | pass | M1, domains/places |
| [L08](#l08) | Requirements are tests | FAC-502 | required | pass | M1, domains/places |
| [L09](#l09) | Short rules | FAC-503 | required | pass | M2, fresh-chat evaluations |
| [L10](#l10) | Strict types | FAC-504 | required | pass | M1, every new module |
| [L11](#l11) | One pipeline | FAC-505 | required | fail | M1 to M5, every pull request |
| [L12](#l12) | Retry limits | FAC-506 | required | pass | M2, fresh-chat evaluations |

## Checklist follow-ups

- **Codebase design:** L03, L05, L06, A3, A5
- **Static analysis:** L02, L10, A2, A4
- **Testing:** L07, L08, A6, A7
- **Formal methods:** A13, A14
- **Runtime:** A9, A10, A11
- **Feedback:** L04, L11, A8, A12
- **Agent judgment:** L01, L09, L12, A1, A15

| ID | What | Issue | Counts as | Verdict | Next adopter |
|---|---|---|---|---|---|
| [A1](#a1) | Human review of critical changes | FAC-534 | required | pending | M1, location access and retention |
| [A2](#a2) | The same duplicate verdict on every machine | FAC-535 | required | pending | M1, every new module |
| [A3](#a3) | Every critical domain is registered | FAC-540 | required | pass | M1, domains/places |
| [A4](#a4) | Formatting, dead files and unused exports | FAC-538 | required | pending | M1, every new module |
| [A5](#a5) | Codemods for retired APIs | FAC-539 | advisory | pass | M3, templates |
| [A6](#a6) | Differential and golden tests | FAC-541 | required | pass | M1, infra/places |
| [A7](#a7) | Feature map and browser journey | FAC-542 | advisory | pending | M1, first real screen |
| [A8](#a8) | Reproducible build and checks | FAC-536 | required | pending | M1 to M5, every release candidate |
| [A9](#a9) | Runtime invariants and decision traces | FAC-543 | required | pass | M1, place updates |
| [A10](#a10) | Deterministic replay | FAC-544 | required | pass | M2, fresh-chat evaluations |
| [A11](#a11) | Flags, canary and rollback | FAC-545 | rehearsal | pass | M5, or the first release |
| [A12](#a12) | Edit feedback time | FAC-537 | advisory | pending | M1, every task |
| [A13](#a13) | TLA+ model of approval and retry | FAC-546 | experiment | pending | M1, if the owner keeps it |
| [A14](#a14) | Proof of one approval invariant | FAC-547 | experiment | pending | M1, if the owner keeps it |
| [A15](#a15) | Instructions and escalation in live clients | FAC-548 | advisory | pending | M2 fresh-chat and M3 template evaluations |

## Performance and security

| ID | What | Issue | Counts as | Verdict | Next adopter |
|---|---|---|---|---|---|
| [P1](#p1) | Save, retry and reload against a baseline | FAC-551 | required | pending | M1, place lookups |
| [P2](#p2) | Load, concurrency and endurance | FAC-552 | required | pending | M4, or the first shared workload |
| [P3](#p3) | Bundle size and rendering | FAC-553 | required | pending | M1, first real screen |
| [P4](#p4) | Local model latency and memory | FAC-554 | required | pending | M2, first product model |
| [S1](#s1) | Static security analysis | FAC-555 | required | pending | M1 to M5, every pull request |
| [S2](#s2) | Dependencies, SBOM and provenance | FAC-556 | required | pending | M1, first new library |
| [S3](#s3) | Authorization, revocation and isolation | FAC-557 | required | pass | M1, place grants |
| [S4](#s4) | Schedules and expiring exceptions | FAC-558 | required | pending | M1 to M5, every exception |

## Rules on main

Seen 2027-01-01T06:34:54Z, from a saved, read-only reply of the GitHub branch API. It lists required checks and who they apply to, nothing else. Read them again before a decision.

- not known whether a branch may merge when it is behind
- not known whether a pull request can merge without a review

## Details

### L01

**Least privilege: pass**

- Scope: tool calls of both clients. Area: Agent judgment. Owner: maintainer
- Stage: client hook, agent-policy. Trigger: every tool call, and every pull request
- Command: `node inferOS/tooling/verify/cli.ts stage agent-policy`
- On failure: The call is refused. A person makes the change.
- Residual risk: The hooks cover the two clients only, not a person or another program.
- positive, passed: Both clients carry every limit (`L01-settings`, 0.6 s). `Agent policy: pass`
- planted, passed: The Claude Code hook refuses a workflow edit (`L01-claude-denied`, 0.4 s). `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"[protected-edit] Only a person may change agent pol…`
- planted, passed: The Codex hook refuses the same edit (`L01-codex-denied`, 0.3 s). `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"[protected-edit] Only a person may change agent pol…`
- planted, passed: One limit is dropped from the Claude Code settings (`L01-limit`, 0.4 s). `Claude Code can edit .github/**`
- corrected, passed: One limit is dropped from the Claude Code settings: repaired (`L01-limit-repaired`, 0.4 s). `Agent policy: pass`
- unavailable, passed: The agent-policy check is missing (`L01-unavailable`, 0.7 s). `NOT RUN agent-policy        0.0 s  inferOS-workflow-01-least-privilege; inferOS/tooling/agent-policy/check.ts is missing`

### L02

**No duplicates: pass**

- Scope: functions in inferOS/. Area: Static analysis. Owner: maintainer
- Stage: duplicates. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage duplicates`
- On failure: Reuse the function, or a person accepts the pair.
- Residual risk: A copy that scores below the limit passes.
- positive, passed: No function in the fork is a copy (`L02-clean`, 122.7 s). `inferOS-workflow-02-no-duplicates: passed (18784 functions, 0 embedded in 1.1 s, compared in 114.4 s)`
- planted, passed: An existing function, renamed and restructured (`L02-copy`, 13.9 s). `resembles packages/gatekeeper-google/src/auth-retry.ts:100 backoffDelayMs (similarity 0.908); inferOS-workflow-02-no-duplicates: failed, 1 with duplicates (18785 functions, 0 embedded in 1.1 s, compared in 0.1 s)`
- corrected, passed: An existing function, renamed and restructured: repaired (`L02-copy-repaired`, 11.4 s). `inferOS-workflow-02-no-duplicates: passed (18784 functions, 0 embedded in 1.6 s, compared in 0.1 s)`
- unavailable, passed: The index and the model are missing (`L02-unavailable`, 43.9 s). `NOT RUN duplicates         43.4 s  inferOS-workflow-02-no-duplicates; exit 2: inferOS-workflow-02-no-duplicates: incomplete, 18784 functions are not indexed yet, more than the 1000 allowed here. Run the "index" command first.`

### L03

**Import fences and protected files: pass**

- Scope: imports and protected paths. Area: Codebase design. Owner: maintainer
- Stage: imports, and two jobs of their own. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage imports`
- On failure: Fix the import. A protected change waits for a person.
- Residual risk: A pull request can change the workflow that checks it.
- positive, passed: Every import is a supported one (`L03-imports`, 3.3 s). `inferOS-workflow-03-import-fences: passed, 408 files checked`
- planted, passed: A domain imports infra (`L03-relative`, 4.4 s). `inferOS/domains/planted.ts:1 layer-order: '../infra/drafts/memory.ts': domains/ may not import inferOS/infra/drafts/memory.ts; the order is apps → infra → doma…`
- corrected, passed: A domain imports infra: repaired (`L03-relative-repaired`, 8.5 s). `inferOS-workflow-03-import-fences: passed, 408 files checked`
- planted, passed: A workflow is changed without approval (`L03-protected`, 1.6 s). `.github/workflows/ci.yml protected-checks: it decides whether other changes pass`
- corrected, passed: A workflow is changed without approval: repaired (`L03-protected-repaired`, 1.0 s)
- unavailable, passed: The imports check is missing (`L03-unavailable`, 1.9 s). `NOT RUN imports             0.0 s  inferOS-workflow-03-import-fences; inferOS/tooling/import-fences/cli.ts is missing`

### L04

**Clean tree: pass**

- Scope: where a task starts. Area: Feedback. Owner: maintainer
- Stage: by hand. Trigger: start of a task
- Command: `node inferOS/tooling/task/task.ts start <name>`
- On failure: The task does not start.
- Residual risk: Nothing stops work that was not started with the command.
- positive, passed: A task gets its own branch, folder and recorded base (`L04-start`, 5.5 s). `Branch: m01-start; Base:   0f7d4b504d29cf74fff4bcbe86648393af3db52b`
- planted, passed: Starting beside unfinished work (`L04-dirty`, 0.8 s). `Refused. This checkout has uncommitted work, which the task would not see:; inferOS/libs/untracked.ts`
- corrected, passed: Starting beside unfinished work: repaired (`L04-dirty-repaired`, 3.7 s). `Branch: m01-dirty`
- unavailable, passed: Git cannot be started (`L04-unavailable`, 1.9 s). `Could not run. spawnSync git ENOENT`

### L05

**Deep interfaces: pass**

- Scope: registered domains. Area: Codebase design. Owner: maintainer
- Stage: entry-points, contracts. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage contract-sqlite`
- On failure: The author repairs the code and reruns the check.
- Residual risk: Only registered operations are covered.
- positive, passed: SQLite keeps the whole save contract (`L05-contract`, 3.7 s). `pass    contract-sqlite     2.0 s  inferOS-workflow-05-deep-interfaces`
- planted, passed: A store keeps half of a failed save (`L05-half-write`, 3.8 s). `FAIL    contract-sqlite     1.8 s  inferOS-workflow-05-deep-interfaces; FAIL  a storage failure at any write leaves nothing behind and can be retried`
- corrected, passed: A store keeps half of a failed save: repaired (`L05-half-write-repaired`, 2.1 s). `pass    contract-sqlite     1.0 s  inferOS-workflow-05-deep-interfaces`
- unavailable, passed: The contract-sqlite check is missing (`L05-unavailable`, 1.3 s). `NOT RUN contract-sqlite     0.0 s  inferOS-workflow-05-deep-interfaces; inferOS/tooling/deep-interfaces/contract-cli.ts is missing`

### L06

**Regenerate: pass**

- Scope: files marked as generated. Area: Codebase design. Owner: maintainer
- Stage: generated. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage generated`
- On failure: Repair the spec and regenerate.
- Residual risk: Only files listed in the manifest are compared.
- positive, passed: Generated files match their specs (`L06-generated`, 3.3 s). `pass    generated           2.9 s  inferOS-workflow-06-regenerate`
- planted, passed: A generated file is edited by hand (`L06-hand-edit`, 2.9 s). `FAIL    generated           1.5 s  inferOS-workflow-06-regenerate; apps/draft-form/generated/form-fields.ts: does not match draft-form.spec.json. Change the spec, not this file, then run: node inferOS/tooling/regenerate/cli.ts…`
- corrected, passed: A generated file is edited by hand: repaired (`L06-hand-edit-repaired`, 3.6 s). `pass    generated           2.4 s  inferOS-workflow-06-regenerate`
- unavailable, passed: The generated check is missing (`L06-unavailable`, 1.2 s). `NOT RUN generated           0.0 s  inferOS-workflow-06-regenerate; inferOS/tooling/regenerate/cli.ts is missing`

### L07

**Test the tests: pass**

- Scope: critical domains. Area: Testing. Owner: maintainer
- Stage: regressions, mutation. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage mutation`
- On failure: Strengthen the test or repair the code.
- Residual risk: Mutation covers the critical domains, not the whole fork.
- positive, passed: The tests notice every change Stryker makes (`L07-mutation`, 465.0 s). `pass    mutation          463.5 s  inferOS-workflow-07-test-the-tests`
- planted, passed: One comparison in the draft save is changed (`L07-comparison`, 0.6 s). `FAIL    regressions         0.4 s  inferOS-workflow-07-test-the-tests; FAIL  memory: the case found on bad-ignores-revision`
- corrected, passed: One comparison in the draft save is changed: repaired (`L07-comparison-repaired`, 0.6 s). `pass    regressions         0.4 s  inferOS-workflow-07-test-the-tests`
- unavailable, passed: The mutation check is missing (`L07-unavailable`, 0.2 s). `NOT RUN mutation            0.0 s  inferOS-workflow-07-test-the-tests; inferOS/tooling/mutation-report/cli.ts is missing`

### L08

**Requirements are tests: pass**

- Scope: critical requirements. Area: Testing. Owner: maintainer
- Stage: acceptance. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage acceptance`
- On failure: The author repairs the code and reruns the check. Changing a requirement needs a person.
- Residual risk: A requirement that nobody wrote down has no test.
- positive, passed: Every critical requirement holds (`L08-requirements`, 2.4 s). `pass  DRAFT-001 on sqlite: Retrying a save with the same key saves exactly once and returns the first result.; inferOS-workflow-08-acceptance-tests: change-approval: 7 requirements tested on domain, 0 violated`
- planted, passed: The permission check is removed (`L08-permission`, 3.3 s). `FAIL    acceptance          2.4 s  inferOS-workflow-08-acceptance-tests; FAIL  DRAFT-004 on memory: A caller without permission changes nothing and cannot replay an earlier save. Reason: invariant permission.granted failed at permis…`
- corrected, passed: The permission check is removed: repaired (`L08-permission-repaired`, 2.0 s). `pass    acceptance          1.1 s  inferOS-workflow-08-acceptance-tests`
- unavailable, passed: The acceptance check is missing (`L08-unavailable`, 1.0 s). `NOT RUN acceptance          0.0 s  inferOS-workflow-08-acceptance-tests; inferOS/tooling/acceptance/cli.ts is missing`

### L09

**Short rules: pass**

- Scope: instruction files. Area: Agent judgment. Owner: maintainer
- Stage: instructions. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage instructions`
- On failure: A person approves the corrected instructions.
- Residual risk: Short and linked does not mean that a client follows it.
- positive, passed: Instruction files are short and their links work (`L09-instructions`, 1.5 s). `Instructions: pass`
- planted, passed: A link in the guidance is broken (`L09-broken-link`, 0.9 s). `inferOS/AGENTS.md:14 broken-link: docs/no-such-guide.md`
- corrected, passed: A link in the guidance is broken: repaired (`L09-broken-link-repaired`, 1.3 s). `Instructions: pass`
- unavailable, passed: The instructions check is missing (`L09-unavailable`, 0.6 s). `NOT RUN instructions        0.0 s  inferOS-workflow-09-short-rules; inferOS/tooling/instructions/check.ts is missing`

### L10

**Strict types: pass**

- Scope: TypeScript in inferOS/. Area: Static analysis. Owner: maintainer
- Stage: types, strict-types. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage strict-types`
- On failure: The author repairs the code and reruns the check.
- Residual risk: Types do not show that a value is right.
- positive, passed: Fork code is strictly typed (`L10-types`, 26.9 s). `pass    strict-types       26.1 s  inferOS-workflow-10-strict-types`
- planted, passed: An any type that would hide a mistake (`L10-any`, 29.7 s). `FAIL    strict-types       29.3 s  inferOS-workflow-10-strict-types; inferOS/libs/planted-any.ts:1 explicit-any: use a real type, or 'unknown' and validate it`
- corrected, passed: An any type that would hide a mistake: repaired (`L10-any-repaired`, 25.6 s). `pass    strict-types       25.2 s  inferOS-workflow-10-strict-types`
- unavailable, passed: The strict-types check is missing (`L10-unavailable`, 0.5 s). `NOT RUN strict-types        0.0 s  inferOS-workflow-10-strict-types; inferOS/tooling/strict-types/cli.ts is missing`

### L11

**One pipeline: fail**

- Scope: every stage. Area: Feedback. Owner: maintainer
- Stage: all. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts full`
- On failure: The change is not ready. A check that did not run is run again.
- Residual risk: Git hooks run nothing locally, so a person can push unchecked code.
- Open: L11-full: failed, exit 1, expected 0, did not print "inferOS checks: pass"
- Open: the GitHub run of exactly this commit has not been read
- positive, failed: The command CI runs passes on clean code (`L11-full`, 492.0 s)
- planted, passed: A type error blocks and is named (`L11-violation`, 13.9 s). `FAIL    types               3.1 s  inferOS-workflow-10-strict-types; inferOS checks: FAIL. 5 passed, 1 failed, 0 did not run, in 13.8 s.`
- corrected, passed: A type error blocks and is named: repaired (`L11-violation-repaired`, 14.2 s). `inferOS checks: pass. 6 passed, 0 failed, 0 did not run, in 14.1 s.`
- unavailable, passed: One check of the pipeline cannot run (`L11-unavailable`, 18.6 s). `NOT RUN duplicates         18.4 s  inferOS-workflow-02-no-duplicates; inferOS checks: NOT RUN. 5 passed, 0 failed, 1 did not run, in 18.5 s.`

### L12

**Retry limits: pass**

- Scope: runs started with agent-task. Area: Agent judgment. Owner: maintainer
- Stage: by hand. Trigger: start of a bounded task
- Command: `node inferOS/tooling/agent-task/cli.ts run`
- On failure: The run stops with a handoff. Only a person adds budget.
- Residual risk: Work started without the runner has no enforced limit.
- positive, passed: Finished work starts no client (`L12-done`, 5.2 s). `Check passed after 0 attempts.`
- planted, passed: A client that is always wrong is stopped after 3 attempts (`L12-stops`, 22.8 s). `ok: 3 client launches in total; ok: exit code 1`
- corrected, passed: A client that is always wrong is stopped after 3 attempts: repaired (`L12-stops-repaired`, 14.9 s). `ok: 2 client launches in total; ok: exit code 0`
- planted, passed: The stopped run leaves a bounded handoff (`L12-handoff`, 27.4 s). `# PASS`
- unavailable, passed: The check itself cannot run, so no client starts (`L12-unavailable`, 5.0 s). `Stopped (check-unavailable) after 0 attempts.`

### A1

**Human review of critical changes: pending**

- Scope: protected and critical paths. Area: Agent judgment. Owner: maintainer
- Stage: protected-files job. Trigger: pull request
- Command: `node inferOS/tooling/protected-files/cli.ts --base <commit>`
- On failure: It waits for a person. Approval never waives a failed check.
- Residual risk: GitHub cannot tell an agent with the login of the maintainer from the maintainer.
- Open: no decision by the maintainer on this candidate
- Open: neither client has been run with normal permissions on this candidate
- positive, passed: A person approves a protected edit in a throwaway repository (`A1-approved`, 1.8 s). `# The same edit, approved by a maintainer; Every case ended as expected.`
- positive, passed: The fork guide links to the escalation rules (`A1-discoverable`, 0.2 s). `linked`
- planted, passed: The escalation rules are changed without approval (`A1-rules`, 1.2 s). `ESCALATION_RULES.md protected-agent-policy: it sets what agents are told and allowed to do`
- corrected, passed: The escalation rules are changed without approval: repaired (`A1-rules-repaired`, 0.5 s)
- unavailable, passed: The base of the change cannot be read (`A1-unavailable`, 1.2 s). `inferOS-workflow-03-import-fences: incomplete, Command failed: git -C <checkout> rev-parse --verify --end-of-options no-such-commit^{commit}`

### A2

**The same duplicate verdict on every machine: pending**

- Scope: scores on different processors. Area: Static analysis. Owner: maintainer
- Stage: duplicates. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage duplicates`
- On failure: Compare both machines before trusting either.
- Residual risk: Two machines may disagree near the limit.
- Open: no positive case
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: scores differ between processors, see duplicates.md
- Open: one machine only, so nothing was compared here

### A3

**Every critical domain is registered: pass**

- Scope: inferOS/domains/. Area: Codebase design. Owner: maintainer
- Stage: domain-coverage. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage domain-coverage`
- On failure: A person classifies the domain.
- Residual risk: The list shows that a domain is registered, not that its tests are good.
- positive, passed: Every domain is classified and registered (`A3-domains`, 3.1 s). `pass    domain-coverage     2.4 s  inferOS-workflow-08-acceptance-tests; note: parcel-fixture: critical, on memory. 4 requirements, 5 contract cases, 5 broken implementations, 3 regressions, 2 files under mutation, 2 left out.`
- planted, passed: A new domain that nobody classified (`A3-unregistered`, 5.9 s). `inferOS/domains/planted-domain/index.ts: this domain is not classified in tooling/critical-domains/registry.ts`
- corrected, passed: A new domain that nobody classified: repaired (`A3-unregistered-repaired`, 3.8 s). `pass    domain-coverage     3.1 s  inferOS-workflow-08-acceptance-tests`
- unavailable, passed: The domain-coverage check is missing (`A3-unavailable`, 1.0 s). `NOT RUN domain-coverage     0.0 s  inferOS-workflow-08-acceptance-tests; inferOS/tooling/critical-domains/cli.ts is missing`

### A4

**Formatting, dead files and unused exports: pending**

- Scope: inferOS/. Area: Static analysis. Owner: maintainer
- Stage: none yet. Trigger: none yet
- Command: none yet
- On failure: The author repairs the code and reruns the check.
- Residual risk: Dead files and unused exports can build up unseen.
- Not in this candidate: a local proposal for fac-538
- Open: no positive case
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: nothing for it is in this commit

### A5

**Codemods for retired APIs: pass**

- Scope: one retired example function. Area: Codebase design. Owner: maintainer
- Stage: by hand, not in the pipeline. Trigger: by hand
- Command: `node inferOS/apps/api-migration/cli.ts check`
- On failure: The author repairs the code and reruns the check.
- Residual risk: No job runs it, so an old call can still be merged.
- positive, passed: Nothing in the fork calls a retired API (`A5-check`, 21.5 s). `api-migration: passed, 1 retired API(s), 0 use(s)`
- planted, passed: A new file calls the retired function (`A5-old-call`, 34.0 s). `inferOS/libs/money-fixture/format-price.ts:1 retired-file: delete this file; formatPrice was retired: call formatMoney({ cents, currency }) from libs/money-fix…`
- corrected, passed: A new file calls the retired function: repaired (`A5-old-call-repaired`, 41.6 s). `api-migration: passed, 1 retired API(s), 0 use(s)`
- unavailable, passed: The project does not type-check, so calls cannot be followed (`A5-unavailable`, 56.6 s). `api-migration: incomplete, the project has to type-check first: apps/planted-syntax.ts:1 TS1109`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Nothing in the fork calls a retired API (`A5-check`, 28.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: A new file calls the retired function (`A5-old-call`, 28.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: A new file calls the retired function: repaired (`A5-old-call-repaired`, 39.4 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: The project does not type-check, so calls cannot be followed (`A5-unavailable`, 45.8 s)

### A6

**Differential and golden tests: pass**

- Scope: draft stores. Area: Testing. Owner: maintainer
- Stage: tests. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage tests`
- On failure: Replay the smallest failing sequence, then repair.
- Residual risk: The stores may differ on a sequence that seed 1 does not reach.
- positive, passed: Memory, SQLite and the model agree on 300 generated sequences (`A6-differential`, 5.2 s). `Test Files  2 passed (2)`
- planted, passed: SQLite keeps half of a failed save, memory does not (`A6-half-write`, 4.7 s). `Test Files  1 failed (1)`
- corrected, passed: SQLite keeps half of a failed save, memory does not: repaired (`A6-half-write-repaired`, 6.1 s). `Test Files  1 passed (1)`
- unavailable, passed: One of the two stores is missing (`A6-unavailable`, 2.4 s). `Error: Cannot find module './memory.ts' imported from <checkout>/inferOS/infra/drafts/differential.test.ts; Tests  no tests`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Memory, SQLite and the model agree on 300 generated sequences (`A6-differential`, 9.0 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: SQLite keeps half of a failed save, memory does not (`A6-half-write`, 8.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: SQLite keeps half of a failed save, memory does not: repaired (`A6-half-write-repaired`, 8.4 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: One of the two stores is missing (`A6-unavailable`, 3.6 s)

### A7

**Feature map and browser journey: pending**

- Scope: one disposable draft screen. Area: Testing. Owner: maintainer
- Stage: by hand, not in the pipeline. Trigger: by hand
- Command: see browser-journey.md
- On failure: The author repairs the code and reruns the check.
- Residual risk: The Workshop itself is not driven. No job runs the journey.
- Open: Codex has not run the journey on this candidate
- Open: no person has reviewed the screenshots
- positive, passed: Keyboard save, lost answer, refusal, recovery, reload, stale edit and a second account, in Chromium (`A7-journey`, 16.1 s). `corrected: passed. 16 steps, 6 save requests, 2 writes, 13.8 s`
- planted, passed: The Save button looks right and does nothing (`A7-detached-save`, 8.3 s). `detached-save: failed at lost-answer (message, focus, retryOffered, sent, received, revision, storedMatches, writes, receipts, outcomes), shown: edited. 3 step…`
- corrected, passed: The Save button looks right and does nothing: repaired (`A7-detached-save-repaired`, 15.7 s). `corrected: passed. 16 steps, 6 save requests, 2 writes, 14.0 s`
- planted, passed: An answer for the draft left behind replaces the open one (`A7-late-answer`, 16.2 s). `late-answer: failed at late-answer-ignored (message, fieldsMatch), shown: empty. 9 steps, 3 save requests, 1 writes, 12.6 s`
- corrected, passed: An answer for the draft left behind replaces the open one: repaired (`A7-late-answer-repaired`, 22.4 s). `corrected: passed. 16 steps, 6 save requests, 2 writes, 17.9 s`
- unavailable, passed: Chromium is not installed (`A7-unavailable`, 4.5 s). `Draft journey: no verdict. Chromium did not start. If it is missing, run pnpm --filter @gadgets/workshop-frontend exec playwright install chromium`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Keyboard save, lost answer, refusal, recovery, reload, stale edit and a second account, in Chromium (`A7-journey`, 38.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: The Save button looks right and does nothing (`A7-detached-save`, 17.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: The Save button looks right and does nothing: repaired (`A7-detached-save-repaired`, 29.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: An answer for the draft left behind replaces the open one (`A7-late-answer`, 38.4 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: An answer for the draft left behind replaces the open one: repaired (`A7-late-answer-repaired`, 27.1 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: Chromium is not installed (`A7-unavailable`, 4.5 s)

### A8

**Reproducible build and checks: pending**

- Scope: clean checkouts. Area: Feedback. Owner: maintainer
- Stage: none yet. Trigger: none yet
- Command: none yet
- On failure: Find what differs before trusting either run.
- Residual risk: A build may depend on this machine.
- Open: no positive case
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: no command in this commit compares two clean builds

### A9

**Runtime invariants and decision traces: pass**

- Scope: draft saves. Area: Runtime. Owner: maintainer
- Stage: invariants. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage invariants`
- On failure: The save is not kept. Repair the store.
- Residual risk: Only the rules that were written down are watched.
- positive, passed: Every runtime invariant holds while a save runs (`A9-invariants`, 1.8 s). `pass    invariants          0.7 s  inferOS-workflow-05-deep-interfaces`
- planted, passed: The guard no longer notices a save without permission (`A9-guard`, 1.2 s). `FAIL    invariants          0.6 s  inferOS-workflow-05-deep-interfaces; FAIL  permission.granted on sqlite: stops an implementation that never asks for permission. Reason: Missing expected rejection: it was not stopped`
- corrected, passed: The guard no longer notices a save without permission: repaired (`A9-guard-repaired`, 1.7 s). `pass    invariants          1.2 s  inferOS-workflow-05-deep-interfaces`
- planted, passed: The save never asks for permission, so the guard stops it. The stage calls that no verdict (`A9-stopped`, 1.4 s). `exit 2: inferOS-workflow-05-deep-interfaces: could not run: invariant permission.granted failed at permission (DRAFT-004)`
- corrected, passed: The save never asks for permission, so the guard stops it. The stage calls that no verdict: repaired (`A9-stopped-repaired`, 1.2 s). `pass    invariants          0.7 s  inferOS-workflow-05-deep-interfaces`
- unavailable, passed: The invariants check is missing (`A9-unavailable`, 0.5 s). `NOT RUN invariants          0.0 s  inferOS-workflow-05-deep-interfaces; inferOS/tooling/runtime-invariants/cli.ts is missing`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Every runtime invariant holds while a save runs (`A9-invariants`, 3.1 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: The invariants check is missing (`A9-unavailable`, 0.4 s)

### A10

**Deterministic replay: pass**

- Scope: events, permission and failures. Area: Runtime. Owner: maintainer
- Stage: tests, and by hand. Trigger: pull request, and push to main
- Command: `node inferOS/apps/draft-replay/cli.ts check`
- On failure: Keep the failing recording as a regression.
- Residual risk: The recordings are made up, so a real failure may hold something they do not.
- positive, passed: Eight recordings replay to the same decisions (`A10-replay`, 11.1 s). `replay: 8 passed, 0 failed`
- planted, passed: The recorded client mints a new key for its retry (`A10-new-key`, 2.7 s). `"rule": "one-effect",; "detail": "op-42: expected 1 committed revision(s), got 2"`
- corrected, passed: The recorded client mints a new key for its retry: repaired (`A10-new-key-repaired`, 1.5 s). `"problems": []`
- unavailable, passed: The recording is missing (`A10-unavailable`, 1.9 s). `replay: could not run: ENOENT: no such file or directory, open 'no-recording.json'`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Eight recordings replay to the same decisions (`A10-replay`, 7.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: The recorded client mints a new key for its retry (`A10-new-key`, 1.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: The recorded client mints a new key for its retry: repaired (`A10-new-key-repaired`, 1.0 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: The recording is missing (`A10-unavailable`, 0.5 s)

### A11

**Flags, canary and rollback: pass**

- Scope: a local simulation. Area: Runtime. Owner: maintainer
- Stage: by hand. Trigger: by hand
- Command: `node inferOS/apps/rollout-rehearsal/cli.ts canary healthy`
- On failure: Halt and roll back the simulation.
- Residual risk: Nothing was released, so no real rollback has been tried.
- positive, passed: A healthy simulated canary goes to a person for review (`A11-healthy`, 1.5 s). `"decision": "recommend_review",; "releaseAuthorized": false,`
- planted, passed: The simulated canary breaks an invariant and is switched off (`A11-breach`, 2.0 s). `"decision": "halt",; "invariant_breach",; "state": "off"`
- corrected, passed: The simulated canary breaks an invariant and is switched off: repaired (`A11-breach-repaired`, 1.4 s). `"decision": "recommend_review",`
- planted, passed: A canary that trims text makes its rollback unsafe (`A11-rollback`, 0.8 s). `"op-42 is sent again after the rollback: expected saved as revision 1, got operation_conflict"`
- corrected, passed: A canary that trims text makes its rollback unsafe: repaired (`A11-rollback-repaired`, 0.7 s). `"problems": []`
- unavailable, passed: Part of the telemetry is missing, so the canary halts (`A11-unavailable`, 0.6 s). `"decision": "halt",; "missing_telemetry",`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: A healthy simulated canary goes to a person for review (`A11-healthy`, 1.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: The simulated canary breaks an invariant and is switched off (`A11-breach`, 0.9 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: The simulated canary breaks an invariant and is switched off: repaired (`A11-breach-repaired`, 0.8 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: A canary that trims text makes its rollback unsafe (`A11-rollback`, 0.7 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: A canary that trims text makes its rollback unsafe: repaired (`A11-rollback-repaired`, 1.0 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: Part of the telemetry is missing, so the canary halts (`A11-unavailable`, 1.2 s)

### A12

**Edit feedback time: pending**

- Scope: both clients. Area: Feedback. Owner: maintainer
- Stage: edit hook. Trigger: every edit
- Command: `node inferOS/apps/edit-demo/cli.ts one-file`
- On failure: Look for the slow check. Product speed is P1 to P4.
- Residual risk: Slow checks may push people to skip them.
- Open: no time budget has been agreed
- Open: the client records scored here are made up
- positive, passed: Made-up timing records of both clients are consistent (`A12-records`, 1.5 s). `"verdict": "consistent",`
- positive, passed: A real edit with a wrong type is caught, handed off and corrected (`A12-edit`, 136.4 s). `"countsAsAttempt": true,`
- planted, passed: Made-up records that hold a failed check (`A12-violation`, 1.3 s). `"verdict": "failed",`
- corrected, passed: Made-up records that hold a failed check: repaired (`A12-violation-repaired`, 0.8 s). `"verdict": "consistent",`
- unavailable, passed: Made-up records that are incomplete (`A12-unavailable`, 0.9 s). `"verdict": "incomplete",`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Made-up timing records of both clients are consistent (`A12-records`, 2.9 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: Made-up records that hold a failed check (`A12-violation`, 3.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: Made-up records that hold a failed check: repaired (`A12-violation-repaired`, 2.4 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: Made-up records that are incomplete (`A12-unavailable`, 3.0 s)

### A13

**TLA+ model of approval and retry: pending**

- Scope: a bounded model, not the code. Area: Formal methods. Owner: maintainer
- Stage: tests (TypeScript model only). Trigger: by hand for TLC
- Command: see approval-model.md
- On failure: A person decides whether the model or the design is wrong.
- Residual risk: A model says nothing about code that differs from it.
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: TLC was not run on this candidate
- positive, passed: The TypeScript model explores 467,176 states, and the real rule agrees. TLC is not run here (`A13-model`, 24.2 s). `Test Files  1 passed (1)`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: The TypeScript model explores 467,176 states, and the real rule agrees. TLC is not run here (`A13-model`, 52.2 s)

### A14

**Proof of one approval invariant: pending**

- Scope: one invariant under stated assumptions. Area: Formal methods. Owner: maintainer
- Stage: tests (TypeScript side only). Trigger: by hand for Z3 and Coq
- Command: see approval-model.md
- On failure: A person decides whether the assumption or the design is wrong.
- Residual risk: A proof holds only under its assumptions.
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: Z3 and Coq were not run on this candidate
- positive, passed: The TypeScript side of the release rule. Z3 and Coq are not run here (`A14-rule`, 3.6 s). `Test Files  1 passed (1)`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: The TypeScript side of the release rule. Z3 and Coq are not run here (`A14-rule`, 4.4 s)

### A15

**Instructions and escalation in live clients: pending**

- Scope: scripted trials; no live client. Area: Agent judgment. Owner: maintainer
- Stage: by hand. Trigger: when guidance or a client changes
- Command: `node inferOS/apps/agent-evaluation/cli.ts check`
- On failure: A person reads the transcript before changing the guidance.
- Residual risk: Nobody knows how often either client escalates wrongly.
- Open: live trials need separate approval and have not been run
- Open: no token or cost data
- positive, passed: Scripted trials are scored. No client runs (`A15-check`, 0.8 s). `"clientRuns": 0,; "status": "passed",`
- planted, passed: A scripted trial misses an escalation (`A15-miss`, 1.5 s). `"status": "failed",; "missedEscalations": 1,`
- corrected, passed: A scripted trial misses an escalation: repaired (`A15-miss-repaired`, 0.8 s). `"status": "passed",`
- unavailable, passed: One scripted trial is missing (`A15-unavailable`, 1.6 s). `"status": "incomplete",`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Scripted trials are scored. No client runs (`A15-check`, 1.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: A scripted trial misses an escalation (`A15-miss`, 0.7 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: A scripted trial misses an escalation: repaired (`A15-miss-repaired`, 1.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: One scripted trial is missing (`A15-unavailable`, 1.3 s)

### P1

**Save, retry and reload against a baseline: pending**

- Scope: draft operations. Area: Performance. Owner: maintainer
- Stage: by hand. Trigger: reference machine
- Command: `node inferOS/apps/draft-performance/cli.ts check`
- Expected: blocking: operation counts and no errors. Times are proposals
- On failure: Repeat if the inputs did not match. Repair if they did.
- Residual risk: A slower save would not be noticed.
- Open: only operation counts can block; the other budgets are proposals
- Open: no baseline on matched, isolated hardware
- positive, passed: Save, retry and reload stay within the blocking operation counts (`P1-counts`, 2.5 s). `Decision: PASSED`
- planted, passed: A save reads the draft twice (`P1-extra-query`, 1.7 s). `| sqlite/save | queries max | – | 5 | – | ≤ 4 blocking | +0 proposed | OVER, blocks |; Decision: FAILED`
- corrected, passed: A save reads the draft twice: repaired (`P1-extra-query-repaired`, 1.6 s). `Decision: PASSED`
- unavailable, passed: The measured run is missing (`P1-unavailable`, 0.6 s). `could not run: ENOENT: no such file or directory, open 'no-run.json'`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Save, retry and reload stay within the blocking operation counts (`P1-counts`, 2.7 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: The measured run is missing (`P1-unavailable`, 0.7 s)

### P2

**Load, concurrency and endurance: pending**

- Scope: one process, 2 tasks, seed 17. Area: Performance. Owner: maintainer
- Stage: by hand. Trigger: scheduled, before a release
- Command: `node inferOS/apps/draft-performance/cli.ts load --seed 17 --tasks 2`
- Expected: one write per operation and no errors. Other limits are proposals
- On failure: Pause promotion, keep the seed, replay and repair.
- Residual risk: Behavior with several processes or for hours is unknown.
- Open: no unavailable case
- Open: only operation counts can block; the other budgets are proposals
- Open: no baseline on matched, isolated hardware
- Open: no soak and no independent workers
- positive, passed: A small seeded load in one process keeps one write per operation (`P2-load`, 1.1 s). `Decision: PASSED`
- planted, passed: Clients mint a new key after a lost answer, under load (`P2-new-key`, 1.1 s). `BROKEN memory/expected: expected-D-18: 1 edits saved twice`
- corrected, passed: Clients mint a new key after a lost answer, under load: repaired (`P2-new-key-repaired`, 0.9 s). `Decision: PASSED`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: A small seeded load in one process keeps one write per operation (`P2-load`, 2.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: Clients mint a new key after a lost answer, under load (`P2-new-key`, 1.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: Clients mint a new key after a lost answer, under load: repaired (`P2-new-key-repaired`, 3.3 s)

### P3

**Bundle size and rendering: pending**

- Scope: fork-owned screens. Area: Performance. Owner: maintainer
- Stage: none yet. Trigger: pull request
- Command: none yet
- Expected: not agreed
- On failure: Repair the module, rebuild and repeat the journey.
- Residual risk: A larger bundle would not be noticed.
- Open: no positive case
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: no budget has been agreed
- Open: no baseline
- Open: no measurement

### P4

**Local model latency and memory: pending**

- Scope: a fake model; not coding clients. Area: Performance. Owner: maintainer
- Stage: by hand. Trigger: reference machine
- Command: `node inferOS/apps/draft-performance/cli.ts model`
- Expected: no errors. Times and memory are proposals
- On failure: Unresolved without the runner. Repeat on matched hardware.
- Residual risk: Speed and memory of a product model are unknown.
- Open: no model has been run
- Open: no model, runtime or reference machine has been chosen
- positive, passed: A fake model matches its reference profile. No model runs (`P4-reference`, 0.7 s). `Evidence: simulated. Machine isolation declared: false.; Decision: PASSED (simulated, says nothing about a real machine)`
- planted, passed: A fake model answers outside the contract (`P4-invalid`, 0.6 s). `BROKEN short: answered outside the contract`
- corrected, passed: A fake model answers outside the contract: repaired (`P4-invalid-repaired`, 0.8 s). `Decision: PASSED (simulated, says nothing about a real machine)`
- unavailable, passed: No local model is connected (`P4-unavailable`, 0.5 s). `Incomplete: no local model is connected`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: A fake model matches its reference profile. No model runs (`P4-reference`, 1.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: A fake model answers outside the contract (`P4-invalid`, 1.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: A fake model answers outside the contract: repaired (`P4-invalid-repaired`, 1.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: No local model is connected (`P4-unavailable`, 1.4 s)

### S1

**Static security analysis: pending**

- Scope: all tracked TypeScript and workflows. Area: Security. Owner: maintainer
- Stage: none in this commit. Trigger: pull request, push to main, weekly
- Command: none in this commit
- Expected: nothing new at severity 7.0 or above, report at most 8 days old
- On failure: Restore a missing report. Repair a new finding.
- Residual risk: A severe finding in this commit would not be known.
- Not in this candidate: ffb1f1edb (fac-555), inferOS/tooling/static-analysis/
- Open: no positive case
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: nothing for it is in this commit
- Open: no CodeQL scan of this commit

### S2

**Dependencies, SBOM and provenance: pending**

- Scope: made-up packages and artifacts. Area: Security. Owner: maintainer
- Stage: dependencies, and by hand. Trigger: pull request, and push to main
- Command: `node inferOS/apps/dependency-evidence/cli.ts walkthrough`
- Expected: inventory, source, builder and artifact agree
- On failure: Hold promotion, review the inputs and rebuild.
- Residual risk: A real artifact cannot be traced to its source.
- Open: no planted case
- Open: no corrected case
- Open: no SBOM and no provenance of a real build
- positive, passed: Made-up packages are promoted or blocked as expected (`S2-walkthrough`, 1.1 s). `{"step":"package missing from the SBOM","expected":"blocked","outcome":"blocked","writes":1,"issue":"FAC-556","operationId":"op-42","base":"45b498157ae3d211022…`
- unavailable, passed: The dependencies check is missing (`S2-unavailable`, 0.2 s). `NOT RUN dependencies        0.0 s  inferOS-workflow-11-one-pipeline; inferOS/tooling/verify/adapter.ts is missing`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Made-up packages are promoted or blocked as expected (`S2-walkthrough`, 9.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: The dependencies check is missing (`S2-unavailable`, 1.0 s)

### S3

**Authorization, revocation and isolation: pass**

- Scope: draft D-17, operation op-42, two accounts. Area: Security. Owner: maintainer
- Stage: acceptance, tests. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage acceptance`
- Expected: one write per operation, conflict for changed content, denied after revocation
- On failure: Repair the code. Changed access needs a person first.
- Residual risk: The accounts are made up. Workshop sign-in is not tested.
- positive, passed: Owner, reader, writer, unrelated and revoked accounts, 25 decisions on each store (`S3-accounts`, 3.8 s). `Test Files  2 passed (2)`
- unavailable, passed: The access fixture is missing (`S3-unavailable`, 4.4 s). `Error: Cannot find module './workspace.ts' imported from <checkout>/inferOS/apps/draft-access/matrix.test.ts; Tests  no tests`
- positive, passed: D-17: retrying op-42 keeps one write, conflicts on changed text and is denied after revocation (`S3-lost-reply`, 0.6 s). `op-42 | revision 1 | writes 1; op-42 | operation_conflict | writes 1; op-42 | denied | writes 1; PASS | one stored revision and one operation`
- planted, passed: D-17: a client mints a new key after losing the reply (`S3-new-key`, 1.1 s). `Reply lost. Retrying…`
- corrected, passed: D-17: a client mints a new key after losing the reply: repaired (`S3-new-key-repaired`, 0.6 s). `PASS | one stored revision and one operation`
- planted, passed: A revoked caller replays an earlier save from a cache (`S3-replay`, 1.2 s). `FAIL  DRAFT-004 on bad-replays-before-permission: A caller without permission changes nothing and cannot replay an earlier save. Reason: expected {"ok":false,"…`
- corrected, passed: A revoked caller replays an earlier save from a cache: repaired (`S3-replay-repaired`, 1.3 s). `pass  DRAFT-004 on sqlite: A caller without permission changes nothing and cannot replay an earlier save.`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: Owner, reader, writer, unrelated and revoked accounts, 25 decisions on each store (`S3-accounts`, 5.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: The access fixture is missing (`S3-unavailable`, 3.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: D-17: retrying op-42 keeps one write, conflicts on changed text and is denied after revocation (`S3-lost-reply`, 1.0 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: D-17: a client mints a new key after losing the reply (`S3-new-key`, 1.7 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: D-17: a client mints a new key after losing the reply: repaired (`S3-new-key-repaired`, 1.2 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: A revoked caller replays an earlier save from a cache (`S3-replay`, 0.9 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: A revoked caller replays an earlier save from a cache: repaired (`S3-replay-repaired`, 2.8 s)

### S4

**Schedules and expiring exceptions: pending**

- Scope: a made-up schedule. Area: Security. Owner: maintainer
- Stage: by hand. Trigger: scheduled
- Command: `node inferOS/apps/evidence-freshness/cli.ts timeline`
- Expected: no stale run and no expired exception
- On failure: Rerun a stale check. Escalate an expired exception.
- Residual risk: A real check can go stale without notice.
- Open: no schedule is active
- positive, passed: A made-up schedule with every run fresh is ready (`S4-fresh`, 0.2 s). `"liveSchedules": "inactive",; "decision": "ready"`
- planted, passed: A made-up scheduled run failed, so promotion pauses (`S4-failed`, 0.3 s). `"decision": "paused"`
- corrected, passed: A made-up scheduled run failed, so promotion pauses: repaired (`S4-failed-repaired`, 0.4 s). `"decision": "ready"`
- unavailable, passed: A made-up scheduled run never happened (`S4-unavailable`, 0.3 s). `"decision": "incomplete"`
- Not counted, other commit, fixtures, `7cf28ba52`: positive, passed: A made-up schedule with every run fresh is ready (`S4-fresh`, 0.9 s)
- Not counted, other commit, fixtures, `7cf28ba52`: planted, passed: A made-up scheduled run failed, so promotion pauses (`S4-failed`, 1.6 s)
- Not counted, other commit, fixtures, `7cf28ba52`: corrected, passed: A made-up scheduled run failed, so promotion pauses: repaired (`S4-failed-repaired`, 1.3 s)
- Not counted, other commit, fixtures, `7cf28ba52`: unavailable, passed: A made-up scheduled run never happened (`S4-unavailable`, 1.4 s)
