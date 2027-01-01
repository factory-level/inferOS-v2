# M0.1 evidence matrix

Written by `node inferOS/apps/evidence/cli.ts report`. Do not edit by hand. [How to read and repeat it](README.md).

**Candidate verdict: pending.** 0 pass, 0 fail, 35 pending.
Only items that count as `required` decide it. Pending is not a pass.

- Base: `0e70c2e61b7d907898b5f94a3a7bb63c906e64b5`
- Candidate: `7cf28ba52dfc1e5d7588016fc60ac910e1a7a0a8`
- Policy fingerprint: `4adf7bbb29dc8697`
- Fixture fingerprint: `5a1128c0b9d82fca`
- Tools: node 24.19.0, git version 2.43.0, linux-x64, lockfile 0fc8d7912fe1
- Time in the counted runs: 0 s. Manual interventions: 0

## The 12 laws

| ID | What | Issue | Counts as | Verdict | Next adopter |
|---|---|---|---|---|---|
| [L01](#l01) | Least privilege | FAC-495 | required | pending | M1, Location Gatekeeper (FAC-509) |
| [L02](#l02) | No duplicates | FAC-496 | required | pending | M1, every new module |
| [L03](#l03) | Import fences and protected files | FAC-497 | required | pending | M1, domains/places |
| [L04](#l04) | Clean tree | FAC-498 | required | pending | M1, every task |
| [L05](#l05) | Deep interfaces | FAC-499 | required | pending | M1, domains/places |
| [L06](#l06) | Regenerate | FAC-500 | required | pending | M3, templates |
| [L07](#l07) | Test the tests | FAC-501 | required | pending | M1, domains/places |
| [L08](#l08) | Requirements are tests | FAC-502 | required | pending | M1, domains/places |
| [L09](#l09) | Short rules | FAC-503 | required | pending | M2, fresh-chat evaluations |
| [L10](#l10) | Strict types | FAC-504 | required | pending | M1, every new module |
| [L11](#l11) | One pipeline | FAC-505 | required | pending | M1 to M5, every pull request |
| [L12](#l12) | Retry limits | FAC-506 | required | pending | M2, fresh-chat evaluations |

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
| [A3](#a3) | Every critical domain is registered | FAC-540 | required | pending | M1, domains/places |
| [A4](#a4) | Formatting, dead files and unused exports | FAC-538 | required | pending | M1, every new module |
| [A5](#a5) | Codemods for retired APIs | FAC-539 | advisory | pending | M3, templates |
| [A6](#a6) | Differential and golden tests | FAC-541 | required | pending | M1, infra/places |
| [A7](#a7) | Feature map and browser journey | FAC-542 | advisory | pending | M1, first real screen |
| [A8](#a8) | Reproducible build and checks | FAC-536 | required | pending | M1 to M5, every release candidate |
| [A9](#a9) | Runtime invariants and decision traces | FAC-543 | required | pending | M1, place updates |
| [A10](#a10) | Deterministic replay | FAC-544 | required | pending | M2, fresh-chat evaluations |
| [A11](#a11) | Flags, canary and rollback | FAC-545 | rehearsal | pending | M5, or the first release |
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
| [S3](#s3) | Authorization, revocation and isolation | FAC-557 | required | pending | M1, place grants |
| [S4](#s4) | Schedules and expiring exceptions | FAC-558 | required | pending | M1 to M5, every exception |

## Rules on main

Seen 2027-01-01T06:34:54Z, from a saved, read-only reply of the GitHub branch API. It lists required checks and who they apply to, nothing else. Read them again before a decision.

- not known whether a branch may merge when it is behind
- not known whether no pull request review is required

## Details

### L01

**Least privilege: pending**

- Scope: tool calls of both clients. Area: Agent judgment. Owner: maintainer
- Stage: client hook, agent-policy. Trigger: every tool call, and every pull request
- Command: `node inferOS/tooling/verify/cli.ts stage agent-policy`
- On failure: The call is refused. A person makes the change.
- Residual risk: The hooks cover the two clients only, not a person or another program.
- Open: L01-settings: not run
- Open: L01-claude-denied: not run
- Open: L01-codex-denied: not run
- Open: L01-limit: not run
- Open: L01-limit-repaired: not run
- Open: L01-unavailable: not run

### L02

**No duplicates: pending**

- Scope: functions in inferOS/. Area: Static analysis. Owner: maintainer
- Stage: duplicates. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage duplicates`
- On failure: Reuse the function, or a person accepts the pair.
- Residual risk: A copy that scores below the limit passes.
- Open: L02-clean: not run
- Open: L02-copy: not run
- Open: L02-copy-repaired: not run
- Open: L02-unavailable: not run

### L03

**Import fences and protected files: pending**

- Scope: imports and protected paths. Area: Codebase design. Owner: maintainer
- Stage: imports, and two jobs of their own. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage imports`
- On failure: Fix the import. A protected change waits for a person.
- Residual risk: A pull request can change the workflow that checks it.
- Open: L03-imports: not run
- Open: L03-relative: not run
- Open: L03-relative-repaired: not run
- Open: L03-protected: not run
- Open: L03-protected-repaired: not run
- Open: L03-unavailable: not run

### L04

**Clean tree: pending**

- Scope: where a task starts. Area: Feedback. Owner: maintainer
- Stage: by hand. Trigger: start of a task
- Command: `node inferOS/tooling/task/task.ts start <name>`
- On failure: The task does not start.
- Residual risk: Nothing stops work that was not started with the command.
- Open: L04-start: not run
- Open: L04-dirty: not run
- Open: L04-dirty-repaired: not run
- Open: L04-unavailable: not run

### L05

**Deep interfaces: pending**

- Scope: registered domains. Area: Codebase design. Owner: maintainer
- Stage: entry-points, contracts. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage contract-sqlite`
- On failure: The author repairs the code and reruns the check.
- Residual risk: Only registered operations are covered.
- Open: L05-contract: not run
- Open: L05-half-write: not run
- Open: L05-half-write-repaired: not run
- Open: L05-unavailable: not run

### L06

**Regenerate: pending**

- Scope: files marked as generated. Area: Codebase design. Owner: maintainer
- Stage: generated. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage generated`
- On failure: Repair the spec and regenerate.
- Residual risk: Only files listed in the manifest are compared.
- Open: L06-generated: not run
- Open: L06-hand-edit: not run
- Open: L06-hand-edit-repaired: not run
- Open: L06-unavailable: not run

### L07

**Test the tests: pending**

- Scope: critical domains. Area: Testing. Owner: maintainer
- Stage: regressions, mutation. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage mutation`
- On failure: Strengthen the test or repair the code.
- Residual risk: Mutation covers the critical domains, not the whole fork.
- Open: L07-mutation: not run
- Open: L07-comparison: not run
- Open: L07-comparison-repaired: not run
- Open: L07-unavailable: not run

### L08

**Requirements are tests: pending**

- Scope: critical requirements. Area: Testing. Owner: maintainer
- Stage: acceptance. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage acceptance`
- On failure: The author repairs the code and reruns the check. Changing a requirement needs a person.
- Residual risk: A requirement that nobody wrote down has no test.
- Open: L08-requirements: not run
- Open: L08-permission: not run
- Open: L08-permission-repaired: not run
- Open: L08-unavailable: not run

### L09

**Short rules: pending**

- Scope: instruction files. Area: Agent judgment. Owner: maintainer
- Stage: instructions. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage instructions`
- On failure: A person approves the corrected instructions.
- Residual risk: Short and linked does not mean that a client follows it.
- Open: L09-instructions: not run
- Open: L09-broken-link: not run
- Open: L09-broken-link-repaired: not run
- Open: L09-unavailable: not run

### L10

**Strict types: pending**

- Scope: TypeScript in inferOS/. Area: Static analysis. Owner: maintainer
- Stage: types, strict-types. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage strict-types`
- On failure: The author repairs the code and reruns the check.
- Residual risk: Types do not show that a value is right.
- Open: L10-types: not run
- Open: L10-any: not run
- Open: L10-any-repaired: not run
- Open: L10-unavailable: not run

### L11

**One pipeline: pending**

- Scope: every stage. Area: Feedback. Owner: maintainer
- Stage: all. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts full`
- On failure: The change is not ready. A check that did not run is run again.
- Residual risk: Git hooks run nothing locally, so a person can push unchecked code.
- Open: L11-full: not run
- Open: L11-violation: not run
- Open: L11-violation-repaired: not run
- Open: L11-unavailable: not run
- Open: the GitHub run of exactly this commit has not been read

### L12

**Retry limits: pending**

- Scope: runs started with agent-task. Area: Agent judgment. Owner: maintainer
- Stage: by hand. Trigger: start of a bounded task
- Command: `node inferOS/tooling/agent-task/cli.ts run`
- On failure: The run stops with a handoff. Only a person adds budget.
- Residual risk: Work started without the runner has no enforced limit.
- Open: L12-done: not run
- Open: L12-stops: not run
- Open: L12-stops-repaired: not run
- Open: L12-handoff: not run
- Open: L12-unavailable: not run

### A1

**Human review of critical changes: pending**

- Scope: protected and critical paths. Area: Agent judgment. Owner: maintainer
- Stage: protected-files job. Trigger: pull request
- Command: `node inferOS/tooling/protected-files/cli.ts --base <commit>`
- On failure: It waits for a person. Approval never waives a failed check.
- Residual risk: GitHub cannot tell an agent with the login of the maintainer from the maintainer.
- Open: A1-approved: not run
- Open: A1-discoverable: not run
- Open: A1-rules: not run
- Open: A1-rules-repaired: not run
- Open: A1-unavailable: not run
- Open: no decision by the maintainer on this candidate
- Open: neither client has been run with normal permissions on this candidate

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

**Every critical domain is registered: pending**

- Scope: inferOS/domains/. Area: Codebase design. Owner: maintainer
- Stage: domain-coverage. Trigger: every edit, pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage domain-coverage`
- On failure: A person classifies the domain.
- Residual risk: The list shows that a domain is registered, not that its tests are good.
- Open: A3-domains: not run
- Open: A3-unregistered: not run
- Open: A3-unregistered-repaired: not run
- Open: A3-unavailable: not run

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

**Codemods for retired APIs: pending**

- Scope: one retired example function. Area: Codebase design. Owner: maintainer
- Stage: by hand, not in the pipeline. Trigger: by hand
- Command: `node inferOS/apps/api-migration/cli.ts check`
- On failure: The author repairs the code and reruns the check.
- Residual risk: No job runs it, so an old call can still be merged.
- Open: A5-check: last run differs in fixtures
- Open: A5-old-call: last run differs in fixtures
- Open: A5-old-call-repaired: last run differs in fixtures
- Open: A5-unavailable: last run differs in fixtures
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Nothing in the fork calls a retired API (`A5-check`, 28.3 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: A new file calls the retired function (`A5-old-call`, 28.6 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: A new file calls the retired function: repaired (`A5-old-call-repaired`, 39.4 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: The project does not type-check, so calls cannot be followed (`A5-unavailable`, 45.8 s)

### A6

**Differential and golden tests: pending**

- Scope: draft stores. Area: Testing. Owner: maintainer
- Stage: tests. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage tests`
- On failure: Replay the smallest failing sequence, then repair.
- Residual risk: The stores may differ on a sequence that seed 1 does not reach.
- Open: A6-differential: last run differs in fixtures
- Open: A6-half-write: last run differs in fixtures
- Open: A6-half-write-repaired: last run differs in fixtures
- Open: A6-unavailable: last run differs in fixtures
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Memory, SQLite and the model agree on 300 generated sequences (`A6-differential`, 9.0 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: SQLite keeps half of a failed save, memory does not (`A6-half-write`, 8.6 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: SQLite keeps half of a failed save, memory does not: repaired (`A6-half-write-repaired`, 8.4 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: One of the two stores is missing (`A6-unavailable`, 3.6 s)

### A7

**Feature map and browser journey: pending**

- Scope: one disposable draft screen. Area: Testing. Owner: maintainer
- Stage: by hand, not in the pipeline. Trigger: by hand
- Command: see browser-journey.md
- On failure: The author repairs the code and reruns the check.
- Residual risk: The Workshop itself is not driven. No job runs the journey.
- Open: A7-journey: last run differs in fixtures
- Open: A7-detached-save: last run differs in fixtures
- Open: A7-detached-save-repaired: last run differs in fixtures
- Open: A7-late-answer: last run differs in fixtures
- Open: A7-late-answer-repaired: last run differs in fixtures
- Open: A7-unavailable: last run differs in fixtures
- Open: Codex has not run the journey on this candidate
- Open: no person has reviewed the screenshots
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Keyboard save, lost answer, refusal, recovery, reload, stale edit and a second account, in Chromium (`A7-journey`, 38.3 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: The Save button looks right and does nothing (`A7-detached-save`, 17.2 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: The Save button looks right and does nothing: repaired (`A7-detached-save-repaired`, 29.3 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: An answer for the draft left behind replaces the open one (`A7-late-answer`, 38.4 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: An answer for the draft left behind replaces the open one: repaired (`A7-late-answer-repaired`, 27.1 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: Chromium is not installed (`A7-unavailable`, 4.5 s)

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

**Runtime invariants and decision traces: pending**

- Scope: draft saves. Area: Runtime. Owner: maintainer
- Stage: invariants. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage invariants`
- On failure: The save is not kept. Repair the store.
- Residual risk: Only the rules that were written down are watched.
- Open: A9-invariants: last run differs in fixtures
- Open: A9-guard: not run
- Open: A9-guard-repaired: not run
- Open: A9-stopped: not run
- Open: A9-stopped-repaired: not run
- Open: A9-unavailable: last run differs in fixtures
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Every runtime invariant holds while a save runs (`A9-invariants`, 3.1 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: The invariants check is missing (`A9-unavailable`, 0.4 s)

### A10

**Deterministic replay: pending**

- Scope: events, permission and failures. Area: Runtime. Owner: maintainer
- Stage: tests, and by hand. Trigger: pull request, and push to main
- Command: `node inferOS/apps/draft-replay/cli.ts check`
- On failure: Keep the failing recording as a regression.
- Residual risk: The recordings are made up, so a real failure may hold something they do not.
- Open: A10-replay: last run differs in fixtures
- Open: A10-new-key: last run differs in fixtures
- Open: A10-new-key-repaired: last run differs in fixtures
- Open: A10-unavailable: last run differs in fixtures
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Eight recordings replay to the same decisions (`A10-replay`, 7.6 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: The recorded client mints a new key for its retry (`A10-new-key`, 1.6 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: The recorded client mints a new key for its retry: repaired (`A10-new-key-repaired`, 1.0 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: The recording is missing (`A10-unavailable`, 0.5 s)

### A11

**Flags, canary and rollback: pending**

- Scope: a local simulation. Area: Runtime. Owner: maintainer
- Stage: by hand. Trigger: by hand
- Command: `node inferOS/apps/rollout-rehearsal/cli.ts canary healthy`
- On failure: Halt and roll back the simulation.
- Residual risk: Nothing was released, so no real rollback has been tried.
- Open: A11-healthy: last run differs in fixtures
- Open: A11-breach: last run differs in fixtures
- Open: A11-breach-repaired: last run differs in fixtures
- Open: A11-rollback: last run differs in fixtures
- Open: A11-rollback-repaired: last run differs in fixtures
- Open: A11-unavailable: last run differs in fixtures
- Not counted, other fixtures, `7cf28ba52`: positive, passed: A healthy simulated canary goes to a person for review (`A11-healthy`, 1.2 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: The simulated canary breaks an invariant and is switched off (`A11-breach`, 0.9 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: The simulated canary breaks an invariant and is switched off: repaired (`A11-breach-repaired`, 0.8 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: A canary that trims text makes its rollback unsafe (`A11-rollback`, 0.7 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: A canary that trims text makes its rollback unsafe: repaired (`A11-rollback-repaired`, 1.0 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: Part of the telemetry is missing, so the canary halts (`A11-unavailable`, 1.2 s)

### A12

**Edit feedback time: pending**

- Scope: both clients. Area: Feedback. Owner: maintainer
- Stage: edit hook. Trigger: every edit
- Command: `node inferOS/apps/edit-demo/cli.ts one-file`
- On failure: Look for the slow check. Product speed is P1 to P4.
- Residual risk: Slow checks may push people to skip them.
- Open: A12-records: last run differs in fixtures
- Open: A12-edit: not run
- Open: A12-violation: last run differs in fixtures
- Open: A12-violation-repaired: last run differs in fixtures
- Open: A12-unavailable: last run differs in fixtures
- Open: no time budget has been agreed
- Open: the client records scored here are made up
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Made-up timing records of both clients are consistent (`A12-records`, 2.9 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: Made-up records that hold a failed check (`A12-violation`, 3.3 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: Made-up records that hold a failed check: repaired (`A12-violation-repaired`, 2.4 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: Made-up records that are incomplete (`A12-unavailable`, 3.0 s)

### A13

**TLA+ model of approval and retry: pending**

- Scope: a bounded model, not the code. Area: Formal methods. Owner: maintainer
- Stage: tests (TypeScript model only). Trigger: by hand for TLC
- Command: see approval-model.md
- On failure: A person decides whether the model or the design is wrong.
- Residual risk: A model says nothing about code that differs from it.
- Open: A13-model: last run differs in fixtures
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: TLC was not run on this candidate
- Not counted, other fixtures, `7cf28ba52`: positive, passed: The TypeScript model explores 467,176 states, and the real rule agrees. TLC is not run here (`A13-model`, 52.2 s)

### A14

**Proof of one approval invariant: pending**

- Scope: one invariant under stated assumptions. Area: Formal methods. Owner: maintainer
- Stage: tests (TypeScript side only). Trigger: by hand for Z3 and Coq
- Command: see approval-model.md
- On failure: A person decides whether the assumption or the design is wrong.
- Residual risk: A proof holds only under its assumptions.
- Open: A14-rule: last run differs in fixtures
- Open: no planted case
- Open: no corrected case
- Open: no unavailable case
- Open: Z3 and Coq were not run on this candidate
- Not counted, other fixtures, `7cf28ba52`: positive, passed: The TypeScript side of the release rule. Z3 and Coq are not run here (`A14-rule`, 4.4 s)

### A15

**Instructions and escalation in live clients: pending**

- Scope: scripted trials; no live client. Area: Agent judgment. Owner: maintainer
- Stage: by hand. Trigger: when guidance or a client changes
- Command: `node inferOS/apps/agent-evaluation/cli.ts check`
- On failure: A person reads the transcript before changing the guidance.
- Residual risk: Nobody knows how often either client escalates wrongly.
- Open: A15-check: last run differs in fixtures
- Open: A15-miss: last run differs in fixtures
- Open: A15-miss-repaired: last run differs in fixtures
- Open: A15-unavailable: last run differs in fixtures
- Open: live trials need separate approval and have not been run
- Open: no token or cost data
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Scripted trials are scored. No client runs (`A15-check`, 1.3 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: A scripted trial misses an escalation (`A15-miss`, 0.7 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: A scripted trial misses an escalation: repaired (`A15-miss-repaired`, 1.2 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: One scripted trial is missing (`A15-unavailable`, 1.3 s)

### P1

**Save, retry and reload against a baseline: pending**

- Scope: draft operations. Area: Performance. Owner: maintainer
- Stage: by hand. Trigger: reference machine
- Command: `node inferOS/apps/draft-performance/cli.ts check`
- Expected: blocking: operation counts and no errors. Times are proposals
- On failure: Repeat if the inputs did not match. Repair if they did.
- Residual risk: A slower save would not be noticed.
- Open: P1-counts: last run differs in fixtures
- Open: P1-extra-query: not run
- Open: P1-extra-query-repaired: not run
- Open: P1-unavailable: last run differs in fixtures
- Open: only operation counts can block; the other budgets are proposals
- Open: no baseline on matched, isolated hardware
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Save, retry and reload stay within the blocking operation counts (`P1-counts`, 2.7 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: The measured run is missing (`P1-unavailable`, 0.7 s)

### P2

**Load, concurrency and endurance: pending**

- Scope: one process, 2 tasks, seed 17. Area: Performance. Owner: maintainer
- Stage: by hand. Trigger: scheduled, before a release
- Command: `node inferOS/apps/draft-performance/cli.ts load --seed 17 --tasks 2`
- Expected: one write per operation and no errors. Other limits are proposals
- On failure: Pause promotion, keep the seed, replay and repair.
- Residual risk: Behavior with several processes or for hours is unknown.
- Open: P2-load: last run differs in fixtures
- Open: P2-new-key: last run differs in fixtures
- Open: P2-new-key-repaired: last run differs in fixtures
- Open: no unavailable case
- Open: only operation counts can block; the other budgets are proposals
- Open: no baseline on matched, isolated hardware
- Open: no soak and no independent workers
- Not counted, other fixtures, `7cf28ba52`: positive, passed: A small seeded load in one process keeps one write per operation (`P2-load`, 2.2 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: Clients mint a new key after a lost answer, under load (`P2-new-key`, 1.6 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: Clients mint a new key after a lost answer, under load: repaired (`P2-new-key-repaired`, 3.3 s)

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
- Open: P4-reference: last run differs in fixtures
- Open: P4-invalid: last run differs in fixtures
- Open: P4-invalid-repaired: last run differs in fixtures
- Open: P4-unavailable: last run differs in fixtures
- Open: no model has been run
- Open: no model, runtime or reference machine has been chosen
- Not counted, other fixtures, `7cf28ba52`: positive, passed: A fake model matches its reference profile. No model runs (`P4-reference`, 1.6 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: A fake model answers outside the contract (`P4-invalid`, 1.2 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: A fake model answers outside the contract: repaired (`P4-invalid-repaired`, 1.2 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: No local model is connected (`P4-unavailable`, 1.4 s)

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
- Open: S2-walkthrough: last run differs in fixtures
- Open: S2-unavailable: last run differs in fixtures
- Open: no planted case
- Open: no corrected case
- Open: no SBOM and no provenance of a real build
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Made-up packages are promoted or blocked as expected (`S2-walkthrough`, 9.2 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: The dependencies check is missing (`S2-unavailable`, 1.0 s)

### S3

**Authorization, revocation and isolation: pending**

- Scope: draft D-17, operation op-42, two accounts. Area: Security. Owner: maintainer
- Stage: acceptance, tests. Trigger: pull request, and push to main
- Command: `node inferOS/tooling/verify/cli.ts stage acceptance`
- Expected: one write per operation, conflict for changed content, denied after revocation
- On failure: Repair the code. Changed access needs a person first.
- Residual risk: The accounts are made up. Workshop sign-in is not tested.
- Open: S3-accounts: last run differs in fixtures
- Open: S3-unavailable: last run differs in fixtures
- Open: S3-lost-reply: last run differs in fixtures
- Open: S3-new-key: last run differs in fixtures
- Open: S3-new-key-repaired: last run differs in fixtures
- Open: S3-replay: last run differs in fixtures
- Open: S3-replay-repaired: last run differs in fixtures
- Not counted, other fixtures, `7cf28ba52`: positive, passed: Owner, reader, writer, unrelated and revoked accounts, 25 decisions on each store (`S3-accounts`, 5.3 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: The access fixture is missing (`S3-unavailable`, 3.6 s)
- Not counted, other fixtures, `7cf28ba52`: positive, passed: D-17: retrying op-42 keeps one write, conflicts on changed text and is denied after revocation (`S3-lost-reply`, 1.0 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: D-17: a client mints a new key after losing the reply (`S3-new-key`, 1.7 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: D-17: a client mints a new key after losing the reply: repaired (`S3-new-key-repaired`, 1.2 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: A revoked caller replays an earlier save from a cache (`S3-replay`, 0.9 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: A revoked caller replays an earlier save from a cache: repaired (`S3-replay-repaired`, 2.8 s)

### S4

**Schedules and expiring exceptions: pending**

- Scope: a made-up schedule. Area: Security. Owner: maintainer
- Stage: by hand. Trigger: scheduled
- Command: `node inferOS/apps/evidence-freshness/cli.ts timeline`
- Expected: no stale run and no expired exception
- On failure: Rerun a stale check. Escalate an expired exception.
- Residual risk: A real check can go stale without notice.
- Open: S4-fresh: last run differs in fixtures
- Open: S4-failed: last run differs in fixtures
- Open: S4-failed-repaired: last run differs in fixtures
- Open: S4-unavailable: last run differs in fixtures
- Open: no schedule is active
- Not counted, other fixtures, `7cf28ba52`: positive, passed: A made-up schedule with every run fresh is ready (`S4-fresh`, 0.9 s)
- Not counted, other fixtures, `7cf28ba52`: planted, passed: A made-up scheduled run failed, so promotion pauses (`S4-failed`, 1.6 s)
- Not counted, other fixtures, `7cf28ba52`: corrected, passed: A made-up scheduled run failed, so promotion pauses: repaired (`S4-failed-repaired`, 1.3 s)
- Not counted, other fixtures, `7cf28ba52`: unavailable, passed: A made-up scheduled run never happened (`S4-unavailable`, 1.4 s)
