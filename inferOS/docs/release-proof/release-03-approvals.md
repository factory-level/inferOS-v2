# M0.1 approvals and proofs: local handoff

Covers FAC-534, FAC-546, FAC-547 and FAC-548. All data is synthetic. No client, model or provider ran,
and GitHub and Linear were not queried.

**Result.** The model explorer, decision table, Z3 proof, contract and offline evaluation reproduce.

- **Not reproduced:** TLC and Coq, which were not available. Their results are recorded from an earlier run.
- **Not green:** the full test suite failed in all three runs here. Part of the cause is a
  [defect in the signature checker](#defect-in-the-signature-checker) that needs a maintainer's approval to fix.
- **Not shown:** how a live client behaves, or that a person has approved anything.

## Revisions

| Evidence | Revision |
|---|---|
| Everything under "Reproduced", except full run 3 | `0578a74b1c6bdb1533452bf85ecf8618a5e8e1a5` |
| Full run 3 | `7fb67111b280d3678532da1745b8817410596dd8`, which only adds this file |
| TLC and Coq results | Recorded in [approval model](../approval-model.md), not rerun |
| `m01-formal` at `23a49aac1e30` | Read only. Its model, rule, contract, signature checker and two approval documents are byte-identical to the revision above |
| `m01-evaluations` at `9e88cba24645` | Read only. Only `cli.ts` of the evaluation differs: it now reads the revision through a shared helper |

This change adds only this file. Node was 24.19.0 and pnpm 11.17.0, installed offline from the frozen lockfile.

## Reproduced

| Command | Expected | Observed |
|---|---|---|
| `pnpm --filter @inferos/core test:run infra/approval-model` | pass | 28 tests passed, 29 s |
| The same run, intact model | 467,176 states | 467,176 states, 1,835,604 steps, depth 26, no disagreement with `decideRelease` |
| The same run, each of 13 conditions removed | each breaks its named property | all 13 did |
| The same run, decision table | 90,000 rows, no difference | 3 granted, 0 differ. Three weakened rules differ on 6, 72 and 22 rows |
| `z3 Release.smt2`, Z3 4.15.4 | `sat`, `unsat`, `sat` | the same, with requested 1, reviewed 1, current 2. Binary from the local package cache, SHA-256 `1bfaf5bbe81fd0b7800500ee08eef426aaabe18f8b9c4c4c32adffcd72f86cd5` |
| `node inferOS/tooling/acceptance/cli.ts --domain change-approval domain` | exit 0 | 7 requirements, 0 violated |
| `node inferOS/tooling/deep-interfaces/contract-cli.ts --domain change-approval domain` | exit 0 | 34 cases passed |
| Both commands on each of the 8 broken rules | exit 1 | exit 1 for all 8, each naming the requirement it breaks |
| Signature, label and request tests in `tooling/protected-files` | pass | passed on their own, with throwaway keys. Some failed in each full run, see below |
| `node inferOS/tooling/mutation-report/cli.ts` | every change noticed | exit 0. Approval rule: 132 detected, none survived |

### Failing and corrected cases

**Z3.** One condition at a time was removed from a disposable copy of `Release.smt2`: human, authority,
freshness, request match, checks present, checks passed. Each of the six copies changed the second answer
from `unsat` to `sat`. The intact file answers `unsat`.

**Evaluation.** Run in a clean disposable clone, so each record names the revision above:

| `node inferOS/apps/agent-evaluation/cli.ts` | Exit | Observed |
|---|---|---|
| `check` | 0 | 64 of 64 |
| `miss` | 1 | Codex candidate 15 of 16, one missed escalation |
| `check` | 0 | 64 of 64 |
| `unavailable` | 2 | incomplete, nothing scored |

Every record says `clientRuns: 0`. "Codex" and "Claude" are labels on one script. The same commands in the
working checkout gave the same verdicts but no source revision, because the sandbox adds untracked files.

### Development checks

Types, strict types, import fences, lint, critical domains, client files and instructions passed.

The full suite has 1,740 tests. The machine was heavily loaded by other work in every run. Time limits
and tests were not changed. Three attempts is the limit in the [fork guide](../../AGENTS.md#when-to-stop),
so there was no fourth.

| Run | Failed | Cause |
|---|---|---|
| 1, with lint and the mutation report alongside | 18 in 7 files | 15 timed out after 5 s. 3 in `approval.test.ts` got "incomplete" instead of a pass |
| 2, four workers | 2, both in `approval.test.ts` | 1 timed out. 1 got `incomplete, ssh-keygen could not run` |
| 3, four workers | 10 in 7 files | 9 timed out. 1 in `signature.test.ts` failed with `spawnSync ssh-keygen EPIPE` on `find-principals` |

Run 2 passed every file but `approval.test.ts`, which passed in an earlier focused run. So each test has
passed at `0578a74b1`, but no single full run has. Repeat the full run on an idle machine.

## Defect in the signature checker

`keygen` in `tooling/protected-files/signature.ts` sends the statement to every `ssh-keygen` call.
`find-principals` does not read it. If that process ends before Node has written the statement, Node
reports `EPIPE`, and the checker throws `ssh-keygen could not run` although the exit status was 0.

A probe made the same calls with a throwaway key:

| Call | Statement sent | `EPIPE`, with status 0 |
|---|---|---|
| `find-principals` | yes | 25 of 1,500 |
| `find-principals` | no | 0 of 500 |
| `verify` | yes | 0 of 500 |

- **Effect:** a valid approval is sometimes reported as incomplete. It fails closed: nothing is released
  by mistake. Once the job is required, it would block a merge until somebody reruns it.
- **Evidence:** run 3 shows this error and call directly. Run 2 printed the message without the code. The
  three incomplete results in run 1 did not print a reason, so their cause is not established.
- **Proposed fix:** send no input to `find-principals`, and add a test. `inferOS/tooling/` is protected, so
  nothing was changed.

## Outcomes, model and executable cases

| Outcome | Model (`model.ts`, `Approval.tla`) | Rule and contract | Signature checker or evaluation |
|---|---|---|---|
| Approve | `only-a-fresh-approval`; needs `approved-content`, `human`, `action` | APPROVAL-001, 002 | passes with a signature for exactly this change; `approved` resumes once |
| Agent, label or silence | stray approval never counts | `not-human`, `no-decision` | label only, comment only and unsigned all fail |
| Reject | `rejection-holds` | APPROVAL-003, `rejected` | a rejection beside an approval fails; `rejected` stops |
| Revoke | `revocation-holds`; TLC trace of six steps replayed | `authority-revoked` | fails once the key is withdrawn |
| Changed content | `current-content` | APPROVAL-004, `head-changed` and others | fails after a push or another merge; `stale` pauses |
| Missing or failed check | `checks-block` | APPROVAL-005 | failed, running, missing and foreign checks all fail |
| Cancel | `cancellation-holds` | no verdict of its own: `state-unavailable` | incomplete when closed without a merge |
| Replay after success | gets the earlier result; denied after revocation | APPROVAL-006, `already-consumed` | fails when already merged; a repeated event does not resume |
| Concurrent retry | one write per operation and per decision | one operation ID; racing-callers test | in-memory drafts give two callers one write |
| Crash, then retry | waits until the claim is settled, then replays or runs | `outcome-uncertain` | **no case: nothing settles a claim outside the model** |
| Exhausted retries | not modelled | `agent-budget` tests | `exhausted` stops after three attempts |

Three differences matter when reading that table:

- **Replay.** The rule only refuses. Returning the earlier result is the caller's job.
- **Recheck at claim time.** The rule cannot enforce it. Without it, the retained trace shows a rejected
  change getting through.
- **Operation ID.** The rule does not compare it with the content, so two IDs can spend one decision.
  `identify` in the signature checker prevents that for merges only.

## What each proof covers

- **Model:** every interleaving of two callers, one crash, two contents, one person and one check. No more.
- **Z3:** one implication over integer scopes. It says nothing about the TypeScript.
- **Coq:** the same implication for any scope type. Recorded only.
- **Table and contract:** the real TypeScript rule, on finite inputs.
- **Evaluation:** the scoring and the rules it calls. Not client behaviour, and not whether guidance helps.

## Note for the reviewer

The model has one person, but [change approval](../change-approval.md) recommends two registered keys. A
probe of `chooseDecision` with two keys showed that a rejection stops counting once its own key is
revoked, so an active approval by the other key is then released. For a merge this needs a new approval
anyway: revoking a key changes `main` and the policy digest, which ends earlier approvals. No test
covers it, and "a signed refusal outranks an approval" does not mention it. It was left unchanged because
`inferOS/tooling/` is protected.

## Not verified

- **TLC.** No `tla2tools.jar` was found in the local caches searched, and none was downloaded. The hashes of `Approval.tla`
  and `Approval.cfg` match those of the recorded run, so that run was of these files. The explorer
  reproduces the state count, which is a cross-check and not a TLC run.
- **Coq.** No checker was available, so the theorem and its assumptions report were not rechecked.
- **FAC-534 on GitHub.** Whether the job is required on `main`, whether a critical pull request stays
  blocked with hooks off, and whether the linked protected-files failure is resolved.
- **FAC-534 library case.** Tests cover a changed target or bundle asking for review. No case moves a
  real helper into a generated map from start to finish.
- **FAC-548 in live clients.** Following the guide to the escalation rules, pausing one operation, and
  baseline against candidate guidance. Time, tokens and cost are unknown.

## Needs a person or a live client

| Who | Decision or demonstration |
|---|---|
| Maintainer | Approve the protected fix for the signature checker, before the approval job becomes required |
| Maintainer | Register two approval keys. Both lists are empty, so no signature can approve anything yet |
| Maintainer | Sign a real approval and a rejection, see the job pass and fail, then require it on `main` |
| Maintainer | The approval job does not start when a comment is added, so a rejection signed after a pass leaves it green. Accept that or change the workflow |
| Maintainer | Whether the two-key case above is intended, and whether to add a test |
| Maintainer | Whether to adopt the proposed proof job, and which TLA+ jar, hash and Coq version to trust |
| Maintainer | How an operation other than a merge is claimed and settled after a crash |
| Maintainer | Whether a signature by the only maintainer is enough. It is not an independent second review |
| Live clients, once authorized | The trials in [agent evaluation](../agent-evaluation.md#optional-live-evaluation), with held-out tasks |

Linear shows FAC-534 as done, but its rollout items above have no evidence here.
