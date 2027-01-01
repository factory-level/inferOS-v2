# Approval model

A small model of the [approval workflow](change-approval.md), for FAC-546 and part of FAC-547. It asks
what can happen *around* the rule: a revocation, a changed draft, two callers at once, a crash.

**No formal tool has checked it yet.** TLC needs Java and `tla2tools.jar`, and neither is on this
computer. What runs is our own explorer, which visits every state within the bounds.

| File in [`infra/approval-model`](../infra/approval-model/model.ts) | What it is | Run? |
|---|---|---|
| `Approval.tla`, `Approval.cfg` | The model in TLA+, with its bounds | **Never parsed or run** |
| `model.ts`, `explore.ts` | The same model and a breadth-first search | Yes, in the tests |
| `counterexamples.ts` | Two retained counterexamples, replayed against the real rule | Yes |
| `release-rule.test.ts` | One condition for a release, compared with the real rule | Yes |

## Run it

```sh
pnpm --filter @inferos/core test:run infra/approval-model    # about 30 seconds
```

With Java and a reviewed `tla2tools.jar`, outside this repository:

```sh
cd inferOS/infra/approval-model
sha256sum "$TLA2TOOLS_JAR"    # must be the hash that a person recorded
java -cp "$TLA2TOOLS_JAR" tlc2.TLC -metadir "$(mktemp -d)" -config Approval.cfg Approval.tla

# One condition removed, in a copy. This has to fail.
copy=$(mktemp -d) && cp Approval.cfg "$copy"
sed '/@condition authority$/d' Approval.tla > "$copy/Approval.tla"
(cd "$copy" && java -cp "$TLA2TOOLS_JAR" tlc2.TLC -config Approval.cfg Approval.tla)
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
proof about all identifiers. Z3 and Lean or Coq are not installed, so that part is open.

## Who decides what

- **Blocks a merge:** a failing test here, because these tests run with all others.
- **Needs a person:** whether TLC becomes a required check, which jar and hash to trust, and what to do
  about the [approval job](change-approval.md), which does not run again when somebody signs a rejection
  after it passed. That is the missing recheck above, in practice.
