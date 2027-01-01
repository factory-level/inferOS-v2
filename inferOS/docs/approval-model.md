# Approval model

A small model of the [approval workflow](change-approval.md), for FAC-546 and part of FAC-547. It asks
what can happen *around* the rule: a revocation, a changed draft, two callers at once, a crash.

TLC and a separate TypeScript explorer each reached **467,176 distinct states** within the bounds.
Matching counts are a cross-check. They cannot establish that the models agree on every transition.

| File in [`infra/approval-model`](../infra/approval-model/model.ts) | What it is | Run? |
|---|---|---|
| `Approval.tla`, `Approval.cfg` | The model in TLA+, with its bounds | TLC passed and caught the weakened rule |
| `model.ts`, `explore.ts` | The same model and a breadth-first search | Yes, in the tests |
| `counterexamples.ts` | Two retained counterexamples, replayed against the real rule | Yes |
| `release-rule.test.ts` | One condition for a release, compared with the real rule | Yes |
| `Release.smt2`, `Release.v` | One implication for a pure decision | Z3 and Coq, outside CI |

## Run it

```sh
pnpm --filter @inferos/core test:run infra/approval-model    # about 30 seconds
```

With Java and a reviewed `tla2tools.jar`, outside this repository:

```sh
cd inferOS/infra/approval-model
sha256sum "$TLA2TOOLS_JAR"    # must be the hash that a person recorded
java -Xmx1536m -XX:+UseParallelGC -cp "$TLA2TOOLS_JAR" tlc2.TLC -workers 2 -metadir "$(mktemp -d)" -config Approval.cfg Approval.tla

# One condition removed, in a copy. This has to fail.
copy=$(mktemp -d) && cp Approval.cfg "$copy"
sed '/@condition authority$/d' Approval.tla > "$copy/Approval.tla"
(cd "$copy" && java -Xmx1536m -XX:+UseParallelGC -cp "$TLA2TOOLS_JAR" tlc2.TLC -workers 2 -config Approval.cfg Approval.tla)
```

It passes only if TLC says `Model checking completed. No error has been found.` **and** counts 467176
distinct states, as the explorer does. Another count means that the two models differ. A timeout, a
parse error or a missing tool is inconclusive.

## Bounds

- **Draft D-17 with two contents.** Content 1 belongs to `op-42` and content 2 to `op-43`. A caller may
  also send `op-42` with content 2.
- **Two callers and one crash.** Steps interleave in every order.
- **One person,** who can approve, reject and be revoked for good, and **one approval that must not
  count:** an agent's, or the person's for another action.
- **One required check.** It is missing until it reports, and a pass can turn into a failure.

## Observed runs

On 1 January 2027 UTC, TLC 2.19 from TLA+ tools 1.7.4 ran under Eclipse Adoptium 21.0.13.1.
The evaluated jar had SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`.
The model had SHA-256 `e9e3325b02b2bc7e882fc216b0d432f5e5c81098b16d20e96e89591787fb385c`
and its configuration had SHA-256 `55a09211e4477e3b52282f0d049dba2f837dc525a17c0a0ff557932b9cf9fcfd`.

The intact run generated 2,078,199 states and emptied the queue in 54 seconds, including the
temporal checks. TLC reports 27 levels including the initial state. The explorer counts 26 steps.
Removing the authority condition in a disposable copy broke `RevocationHolds` in four seconds
with exit 13. Worker 2 asked, the person approved, the check passed, the worker was released,
authority was revoked and the worker claimed op-42. The test replays those six steps and checks
that the real rule refuses at the final recheck. Worker order can vary between parallel runs.

## What holds within them

- A claim needs the person's approval of this content and action, a passed check, and no rejection,
  revocation or cancellation at that moment.
- There is at most one write per operation and per decision. Changed content under a used ID conflicts.
- A retry after the write gets the earlier result, and is denied once the person is revoked.
- Every caller gets an answer, **if** the person and the check answer, callers keep running and a crash
  is cleaned up. Without an answer the request waits, and is never released.

Each of the 13 conditions is needed: without any one of them, the search finds a broken promise. On
every reachable state, the real `decideRelease` releases exactly what the model releases.

## What it assumes

- **Deciding again and claiming are one step.** Without that, a rejection between the two is missed. The
  rule cannot see this, because its answer was right when it was given.
- **A claim is settled only when its caller is known to be dead.** Otherwise a slow caller and its
  replacement both write.
- **An operation ID belongs to one content.** The rule does not compare them, so a caller that reuses an
  ID could spend one decision twice. `identify` in `tooling/protected-files/approval.ts` derives it.
- Evidence is true: signatures, check results and the record of what was written.

## What it leaves out

- **A write that was claimed before a revocation still lands.** The promises are about the claim.
- More callers, crashes, contents or people than above, and a key that is registered again.
- A changed base branch or policy, signatures, GitHub, storage failures and time.
- The order in which refusals are named. The [contract](critical-domains.md) tests that.

## The release condition

For FAC-547. Given evidence that is complete and not blank, a release is granted **exactly when**:

> the actor is human ∧ the authority is active ∧ the verdict is approve-once ∧ request, decision and
> current scope are equal ∧ at least one check is required ∧ all of them passed ∧ the operation is unused

The test compares this with `decideRelease` on 90,000 rows: every authority, actor, verdict and
consumption, every state of up to two checks, and each scope part changed in each place. Weakened
versions of the condition differ, so the comparison can fail. This is testing on a finite table, not a
proof about all identifiers.

### Narrow proof

From `inferOS/infra/approval-model`, with Z3 4.15.4 and Coq 8.18.0 available outside the repo,
run the following in a clean shell. Compile a copy so that generated proof files stay outside Git.

```sh
z3 Release.smt2
proof=$(mktemp -d)
cp Release.v "$proof/"
(cd "$proof" && coqc Release.v)
```

Z3 uses integers for scopes and Booleans for evidence. A grant is satisfiable. A grant without an
active human, equal scope or present and passing checks is unsatisfiable. Dropping the freshness
test makes the counterexample satisfiable with requested and reviewed scope 1 and current scope 2.
The expected answers are `sat`, `unsat`, `sat`. An unknown answer or a timeout leaves this unresolved.

Coq checks the implication for an arbitrary scope type. The assumptions report must say
`Closed under the global context`. The theorem assumes authenticated facts and complete scope
identifiers. It says nothing about the implementation of signatures, atomic claims or CI delivery.
Keep both statements, the table and the retained traces in sync when a scope field changes.
The proof tools stay outside edit hooks. Adopting a required job is a separate maintainer decision.

## Who decides what

- **Blocks a merge:** a failing test here, because these tests run with all others.
- **Needs a person:** whether TLC becomes a required check, which jar and hash to trust, and what to do
  about the [approval job](change-approval.md), which does not run again when somebody signs a rejection
  after it passed. That is the missing recheck above, in practice.
