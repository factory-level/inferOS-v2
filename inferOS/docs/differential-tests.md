# Comparing implementations

FAC-541. The same steps go to every store of a domain, and after each step their answers, stored data
and effects have to match. This extends [testing the tests](test-the-tests.md).

| Verdict | What it means |
|---|---|
| `implementations-differ` | The stores disagree, so at least one is wrong. |
| `shared-wrong-answer` | Both stores give the same answer and the reference disagrees. |

The second needs right answers from somewhere else. [`compare.ts`](../infra/differential/compare.ts) takes
them as a `reference`. Without one, it cannot see a mistake that every store shares.

## Drafts

[`differential.test.ts`](../infra/drafts/differential.test.ts) sends each step to memory, SQLite and
an independent model. Every sequence starts with empty stores and permission to save. A sequence has
1 to 16 steps. It can save, retry, reuse a key, send a stale revision or malformed input, revoke or
restore access, or fail storage at either write or just before commit.

The model (`openHistory`) keeps a list of accepted requests. Each draft's revision counts its accepted
requests, and the latest one supplies its text. The model derives receipts from the list and
checks input limits itself. It shares the generated inputs with the stores. It uses no domain code,
storage adapter or protected tooling to calculate answers.

After every step the test compares the reply, every draft and receipt, reads of D-17 and D-18, and
the committed revision count. An injected storage failure has an unknown reported count (`null`).
The snapshots must still show a rollback. The stores also compare their decision traces.

The owner reviewed five of the handwritten cases in `critical`. They cover retry after a later save,
changed content under one key, stale or malformed input, revocation and restoration, and storage
failure with recovery. Two were added later and **still need the owner's review**: a lost answer that
is asked for again after a restart, and text that cannot be stored as it is. Both stores and the model
must match all these answers independently.

In the written cases SQLite uses a file, and a `restart` step closes and opens it again. Generated
sequences stay in memory and never restart.

### Run from the repository root

```sh
# PR corpus, seed 1 and 300 sequences by default
pnpm --filter @inferos/core test:run infra/differential infra/drafts/differential --reporter=verbose
# Broader run
DIFFERENTIAL_RUNS=5000 FAST_CHECK_SEED=541 pnpm --filter @inferos/core test:run infra/differential infra/drafts/differential --reporter=verbose
# Replay the saved steps against the corrected stores without generating steps or running the model
pnpm --filter @inferos/core test:run infra/drafts/differential -t 'passes on the saved steps once corrected' --reporter=verbose
```

A search stops after 90 seconds, including shrinking. An interruption fails the test. At most 20,000
sequences are allowed. No network or AI service is involved. The coverage check and the planted
mistakes always use seed 1, even during the broader run.

### What the controls must find

Each fault in `planted` runs first in SQLite alone (`implementations-differ`), then in both stores
(`shared-wrong-answer`). The two stores agree in the second run. Both the model and the handwritten
cases must still detect the error. The tests fail if the finding, step or minimized sequence changes.

| Planted mistake | Where seed 1 first differs after shrinking |
|---|---|
| Accept changed content under a used key | Reply at step 2 |
| Replay a save after revocation | Reply at step 3 |
| Write twice for one save | Stored state at step 1 |

On Node 24.19.0, the local fixture on base `9186d689b` passed all 37 tests in 3.94 seconds for the
PR corpus and 20.04 seconds for the broader run. Vitest reported all three corrected replays passing
in 0.61 seconds. These timings describe the working copy before commit. Rerun on the reviewed revision
for sign-off.

### What is left out

| Left out | Where | Why |
|---|---|---|
| `counters.queries` | between the stores | Memory runs no SQL, so it reports null. |
| Wording of validation messages | against model and written answers | Wording may change. Each issue must still have a string message and its exact path. Any extra field fails. |
| The decision trace, except committed effects | against model and written answers | These describe the external contract. [`guard.test.ts`](../infra/drafts/guard.test.ts) checks trace events and backend-specific SQL counts. |

The stores use a fixed clock and deterministic correlation IDs. Rows are only renamed and
sorted by key, and an unknown column is an error.

## When it fails

**Block a merge** if either finding occurs on a real store, a planted mistake goes undetected or a
search cannot finish.

**Ask a person** to review a disputed answer, any new exclusion or a case the spec leaves open.

1. Fix the code. Do not change a written answer in the same change.
2. Save the seed and the smallest steps with a planted mistake of the same kind.
3. If a written answer appears wrong, request explicit human review before changing it. No command
   regenerates the answers.

## Add a domain

For a future place or ontology adapter, use `infra/<domain>/differential.test.ts` for the following.

- **Steps** use a small pool of synthetic values so that they collide. For places,
  use made-up addresses and never real coordinates.
- **A participant per store** takes a step and returns `reply`, `state` and `effects`. Define equivalence
  by converting each store's layout to one form and listing what you leave out. Sort only
  where order has no meaning. A rounding rule needs its tolerance and a reason.
- **A reference** supplies written answers or an independent model. Use `comparable` to select the
  observations that the reference can predict.
- **Planted mistakes** should run in one store and in all of them. For places, try merging two units
  at one address. For an ontology, try dropping a relation.

`compare.ts` does not change for a new domain.
