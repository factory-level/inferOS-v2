# InferOS escalation rules

**Pause the affected operation when a decision changes authority, changes what counts as correct, or commits someone to a consequence they may be unable to undo.** Continue independent, permitted work.

This policy applies to repository work by people, Codex, Claude Code and automation. It covers local actions, pull requests and release handoffs. Product users still give consent through their own Gatekeepers.

**Enforcement status.** This file records the M0.1 policy. FAC-534 tracks implementation. Check the actual client settings and required jobs before relying on automation. Until a rule has a proven check, the maintainer reviews it manually. Existing denials and protected paths remain in force.

## Decide where to pause

1. **Proceed** with routine, permitted edits, tests, refactors and ordinary documentation. Fix a failed check within the existing repair budget. A similarity warning alone calls for inspection, with no new approval request.
2. **Ask before the operation** if the client requires permission or the intended scope is unclear. A local approval covers the named operation only. If the client denies it, stop and hand it to a person.
3. **Require human review before merge** for any protected path or critical effect below. Check the effect even when the path looks ordinary. Combine related reasons into one request per reviewed change.
4. **Hand off human-only actions.** A person handles live deployments, secret access or rotation, and changes the client expressly forbids. An approved pull request never grants that authority to an agent.

## Mandatory decisions and their reasons

| Trigger | Why a person decides | Decision and evidence |
| --- | --- | --- |
| **Agent instructions, permissions or sandbox** including this file, `AGENTS.md`, `.codex/` and `.claude/` | Changing a rule can expand the authority of every subsequent run. A successful task cannot establish that the extra access was necessary. | Compare old and new capabilities. Decide the narrowest scope and duration. Require a test showing an unrelated action is still denied. |
| **CI, checks and exceptions** including workflow definitions, review rules, suppression comments, accepted findings and verifier configuration | A change can turn the same defective implementation green. A permanent exception can also conceal future defects. | Identify the guarantee being changed. Replay a planted failure under the proposed rule. For an exception, record its exact scope, justification and invalidation condition. |
| **Acceptance requirements, golden outputs and generation manifests** | If one change rewrites both the implementation and its expected answer, a regression can become the new specification. A changed manifest can hide output drift. | Confirm the intended behavior independently. Compare old and new examples, review provenance and demonstrate regeneration or replay. |
| **Dependencies, install scripts, lockfiles and upstream baseline** | A small diff may change executable code across the workspace or redefine which inherited findings are accepted. | Review source, versions, transitive changes, install behavior, compatibility and rollback. Decide whether the new dependency or baseline is warranted. |
| **Curated library additions, changes, retirement or exceptions** | Reuse can bring third-party code into a new trust boundary. A server helper may collect data, run install scripts or ship different bytes in a browser. | Review the exact package, target, capabilities, artifact and evidence below. A maintainer decides whether to add, narrow, renew, deprecate or revoke the entry. |
| **Kernel, shared RPC interfaces and breaking domain contracts** | A change can pass locally while breaking an older app, stored record or Gatekeeper that relies on the existing contract. | Identify affected consumers. Review interface changes, old-client tests, migration order and rollback. Keep kernel changes small enough for line-by-line review. |
| **Authentication, Gatekeeper grants and cross-user access** | A working permission check can implement the wrong entitlement. Only an authorized owner can decide whose data should be accessible. | State the actor, resource, operation and purpose. Demonstrate permitted access, a second user being refused and revocation taking effect. |
| **Sensitive location sharing, precision, retention or telemetry** | Linked visits can reveal routines even when individual records appear harmless. A valid grant need not justify indefinite storage or precise coordinates. | Decide the minimum useful precision, audience and retention. Show deletion, log redaction and the behavior after a grant is revoked. |
| **Destructive migrations, bulk rewrites or deletion** | Reverting the code does not restore lost records or separate two units incorrectly merged into one place. | Review affected counts, a dry run and a tested restoration plan. Explicitly identify any irreversible loss. Obtain separate authorization before a live data change. |
| **New or broadened external writes, automation or paid effects** | A retry can deliver a second message, duplicate a booking or incur a second charge. The recipient and acceptable cost are business decisions. | Confirm the destination, scope, limits, duplicate protection and compensation plan. Use a fake recipient for tests. Require specific authority before a real effect. |
| **Release settings, production rollouts and credentials** | A valid build can target the wrong environment or expose a change to every user. Secret exposure can persist after a rollback. | Review the target, cohort, stop conditions and recovery plan. A human performs the live action. Reference credential names only. Never paste values into requests. |
| **Unclear requirements, exhausted retries or a budget extension** | More attempts cannot resolve conflicting intentions. Continuing after a limit spends resources beyond the agreed scope. | Summarize the uncertainty or repeated failure, attempts, time and known spend. The task owner clarifies, stops or grants a bounded extension with a reason. Never reset the counter by renaming the task. |

The final row is a task handoff. The other rows govern changes or actions. A budget extension does not approve a protected change. Existing client prompts for pushes, network access and installs still apply. A routine edit to an implementation needs no additional escalation just because it has tests.

## Selecting a curated library

Use the [catalog and request template](https://github.com/factory-level/inferOS-v2/pull/26) for new selections. Until the catalog is available, keep the existing dependency rules and review new selections manually.

- **Proceed** when an already available, active entry covers the exact release, integrity, export, license, purpose, target, runtime, capabilities and any shipped bundle. Confirm a current reviewed base and all applicable checks. Ordinary reuse within scope needs no extra selection prompt.
- **Escalate once** for a new library, upgrade, catalog edit, expired review, exception or changed use. Include copied or bundled third-party code even when the lockfile is unchanged. Group this with any related dependency or access change for the same task and revision. Keep install permission, merge review and product consent separate.
- **Provide evidence** of the existing alternatives, maintainer health, source, license obligations, install scripts, dependency changes, advisory status, size, compatibility and rollback. Name the owner, affected consumers, review date and any exception expiry. For redistribution, include the artifact digest, SBOM, provenance, allowed API and evidence that out-of-scope access stays denied.
- **Stop** on a revoked version, deprecated selection, integrity mismatch, missing mandatory evidence or a failed check. Restore evidence or use a reviewed replacement. Identify existing copies and verify migration or rollback. Changing a catalog entry cannot recall shipped code.

For example, approving offline geometry calculations in a repository adapter does not authorize exposing the library to a generated map. A Gadget client, Gadget server and bundled blueprint each need their own scoped decision. Sharing precise coordinates or contacting a tile provider also requires the relevant product authorization.

## Ask once and resume safely

- **Route** to the authorized human maintainer for the affected area. Use a separate agent identity for agent-authored work. For a human-authored PR requiring independent review, use another eligible reviewer. If no eligible reviewer is available, leave it pending.
- **Record** the task or PR, operation, target, base and head revisions or local diff identifier, trigger, affected users, evidence, failures, reversibility and recommendation. Link to the reviewed diff. Keep raw patches, credentials, payloads and private location data out of notifications.
- **Decide** with **Approve once**, **Request changes** or **Reject**. Record the human identity, time, scope and reason. A model response, PR label alone, silence or timeout cannot approve an operation. Never ask an agent to add its own approval label.
- **Revalidate** the authority, scope, policy, revision and required checks immediately before resuming. A new head, changed base or diff, changed target, revoked grant or changed policy expires the decision. A missing or failed mandatory check blocks the affected step. Human approval cannot waive it.
- **Resume once** using the original operation ID. Repeated events reuse the pending request or completed result. Waiting does not consume repair attempts. If an external result is uncertain, reconcile it before retrying. Rejection stops the operation. Requested changes require a fresh review.

### Example request

> **Decision needed for a change to place sharing**
>
> The proposed default would let a second workspace member read precise visit history. The member currently sees only the property label. The change affects existing places as well as new ones.
>
> **Evidence** — The synthetic second-user test now returns visit times. Revocation still blocks new reads. Reverting the default cannot retract data already viewed.
>
> **Recommendation** — Request changes. Preserve label-only access unless the owner explicitly shares history. Link the PR, exact revision and redacted tests before asking for a decision.

## M0.1 verification work

The following work applies [Lauren Tan’s engineering checklist](https://x.com/poteto/status/2130046873268334977) to this fork. The issue numbers identify planned work. They do not certify that a gate is active.

| Area | Evidence to implement or verify | Linear |
| --- | --- | --- |
| Repository authority | Trusted human decisions, protected policy and required merge checks | FAC-534 |
| Codebase design | Syntax-aware migrations, retirement of legacy APIs and validated domain contracts | FAC-539, FAC-540 |
| Static analysis | Reproducible duplicate verdicts, formatter, dead files and unused exports | FAC-535, FAC-538 |
| Behavior | Coverage registration, fuzzing, differential and golden tests, browser driver and visual evidence | FAC-540, FAC-541, FAC-542 |
| Formal methods | Bounded approval model and a focused proof experiment with explicit assumptions | FAC-546, FAC-547 |
| Runtime | Invariants, sanitized traces, deterministic replay, flags and simulated canary rollback | FAC-543, FAC-544, FAC-545 |
| Feedback | Isolated builds, edit latency, actionable failures and evidence tied to one revision | FAC-536, FAC-537, FAC-549 |
| Curated libraries | Exact-scope reuse, human review for changes, artifact reconciliation, expiration and revocation | FAC-534, FAC-556, FAC-558 |
| Agent judgment | Held-out comparisons of rules, skills and handoff behavior in both clients | FAC-548 |

Use synthetic fixtures in M0.1. Each required check needs a passing example, a deliberate failure, a corrected rerun and an unavailable case. Preserve the distinction between an advisory result, an incomplete run and a passing check. A proof about a model only covers its stated assumptions.
