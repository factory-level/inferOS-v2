# M0.1 storage and recovery: handoff

FAC-540, FAC-541, FAC-543, FAC-544, FAC-545 and FAC-557. Everything here ran on one machine with
synthetic data. Nothing was pushed, deployed or sent, and no live provider was called.

**Result.** One correctness gap was found and fixed. The storage, access, replay and rollback checks
pass. The full test command did not pass in one run, because of the [failures below](#not-verified).

| Revision | What ran on it |
|---|---|
| `0578a74b1c6b` (base) | Baseline tests and the failing side of the fix |
| `0f771cbae` (fix) | Every result below, unless it says base |
| `69d65721cda6` (`m01-comparison`) | Nothing. Read only. Its storage, access, replay and rollout files are the same as the base. |

Node 24.19.0, pnpm 11.17.0, frozen lockfile, installed offline.

## The gap: SQLite changed some text and called it saved

SQLite stores text as UTF-8. Half of a surrogate pair, such as an emoji cut in two, has no UTF-8 form,
so U+FFFD was stored in its place. Two different IDs could then become one row.

A caller who may save only draft `D-\ud801` sends a save based on revision 1, after the owner saved
draft `D-\ud800`:

| Store | Base | Fixed |
|---|---|---|
| Memory | `stale_revision`, owner's text kept | `invalid_payload`, nothing written |
| SQLite | **`ok`, revision 2, the owner's draft overwritten** | `invalid_payload`, nothing written |

The same fault changed titles and bodies under an `ok` answer, and made two keys conflict.

**The fix.** All four text fields refuse half a character in every store. SQLite also finds no draft for
such an ID. The access fixture passes such a key on to be refused and no longer hashes it.

| Check | Before the fix | After |
|---|---|---|
| Guard tests for the four fields and the two IDs | 10 failed | Pass |
| Seed 1 search, 300 sequences | `implementations-differ` after one step | No difference |
| Written case for such text | `shared-wrong-answer` at step 2 | Pass |
| Access session with such a key | 2 failed | Pass |

Changed files: `domains/drafts/types.ts`, `infra/drafts/sqlite.ts`, `infra/draft-access/storage.ts`,
their tests, `docs/save-draft.md` and `docs/differential-tests.md`.

## Lost reply and retry

A new written case runs on memory, SQLite and the independent history. SQLite uses a file and is closed
and opened again at each restart. All three gave the written answers, and this needed no fix.

| Step | Answer | New revisions |
|---|---|---|
| Save `op-42`, answer lost | `connection lost` | 1 |
| Restart, then save `op-43` | Revision 2 | 1 |
| Restart, revoke, retry `op-42` | `denied` | 0 |
| Restore access, `op-42` with other text | `operation_conflict` | 0 |
| Retry `op-42` | Revision 1, and revision 2 stays | 0 |

**Planted fault.** With receipts in a temporary table, which a closed connection loses, only this case
failed (`implementations-differ`, step 2). It passed once the table was put back. The fault is not in
any commit.

## Results by issue

| Issue | Observed |
|---|---|
| FAC-541 | 29 tests. Two more searches of 3,000 sequences, seeds 541 and 7, found no difference in 16 s and 39 s. |
| FAC-557 | 22 tests. Five roles and five actions on each store match the matrix. A refused call left stored state equal and had 0 writes and 0 effects. The planted cached success is noticed and its corrected retry is denied. |
| FAC-543 | The guard and trace tests pass, including failed sinks and the markers that must not appear. |
| FAC-544 | 8 of 8 replays pass, each fixture twice in clean processes. Each of the four planted faults exits 1. |
| FAC-545 | Below. |
| FAC-540 | Already done. The registry check still passes: 4 domains, 0 violations. |

**Rollout rehearsal, with fake people and a virtual clock.** It says nothing about live operation.

| Run | Decision | Candidate requests afterwards |
|---|---|---|
| `healthy` | `recommend_review`, `releaseAuthorized: false` | 18 |
| `invariant-breach`, `error-regression`, `latency-regression`, `missing-telemetry` | `halt`, flag off | 0 |
| `rollback` | No problems. The retry after a restart gets revision 1 and writes nothing. | 0 |
| `rollback trims-text` (planted) | Exit 1: the retry gets `operation_conflict` | 0 |

Stored revisions equalled operations in every canary run.

## Run it again

```sh
pnpm --filter @inferos/core test:run infra/drafts infra/differential apps/draft-access apps/draft-fixture
DIFFERENTIAL_RUNS=3000 FAST_CHECK_SEED=541 pnpm --filter @inferos/core test:run infra/drafts/differential
node inferOS/apps/draft-fixture/lost-reply.ts
node inferOS/apps/draft-replay/cli.ts check
node inferOS/apps/rollout-rehearsal/cli.ts canary healthy
node inferOS/apps/rollout-rehearsal/cli.ts rollback
```

To see the failures, check out the tests from `0f771cbae` over the source of `0578a74b1`.

## Required checks

| Check | Result on `0f771cbae` |
|---|---|
| Types, strict types, import fences, lint | Pass |
| Critical domains, client files, instructions | Pass |
| Tests in `apps`, `infra`, `domains` and `libs` | Pass, 975 tests |
| Tests in `tooling` | **Fail**, 821 of 822 |
| Mutation report | Pass, no survivors. Drafts: 592 detected, 1 equivalent that was already reviewed. Others: 132 and 82 detected. |

## Not verified

- **The full test command never passed in one run.** The machine was busy, with a load of 30 to 45 on 14
  cores. Three attempts were made and then no more:
  1. All tests: 6 of 1,754 failed. Those four files passed when run alone.
  2. Four workers: 7 failed, all in `tooling`.
  3. Two halves: the product half passed, and one test in `tooling` failed.
- **Two causes were seen.** Some tests ran past the 5 second limit. Others failed because `signature.ts`
  sends input to `ssh-keygen find-principals`, which does not read it. If that process exits first, the
  write fails with `EPIPE`: 4 of 200 direct calls. It stops with an error and approves nothing. The file
  is protected and was not changed here.
- **Not covered:** live accounts, a real Gatekeeper, a browser, CI, the merged revision, and a real crash
  or power loss. A restart here is a clean close.

## Decisions for a person

1. **Approve the narrower input.** Text that the memory store used to accept is now refused.
   `docs/save-draft.md` asks for `tooling/deep-interfaces/contract.ts` to change with it. That file is
   protected, so the contract does not have the case yet.
2. **Review the two new written answers** in `infra/drafts/differential.test.ts`.
3. **Fix the `ssh-keygen` race** in `tooling/protected-files/signature.ts`, which is also protected.
4. **Receipts stored before the fix.** One that holds half a character can no longer be replayed: the same
   request gets `invalid_payload`, and other text under its key throws. The draft still loads and can be
   edited. Nothing in `packages/` uses this store yet, so no migration was written.
5. **The release itself.** The rehearsal authorizes nothing.
