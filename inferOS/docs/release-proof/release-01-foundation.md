# Release 01, foundation: M0 audit

An offline audit of M0 (FAC-492 to FAC-507) at `2cc96cb075118bcfbdceb0bb825cdfad0dfaaf87`, run on
2027-01-01 from 07:58 to 08:07 UTC. No client was started and nothing was read from GitHub.

**Result: nothing failed, but this is not a full pass.** 41 of the 42 local cases gave the expected
result. The other one, and both delivery verdicts, have no verdict for one reason: the `dependencies`
stage runs `pnpm audit`, which needs the network.

The signed-off record in [results.md](../m0/results.md) is unchanged. This file is the only change.

## Three sets of evidence

Do not add these together. Each speaks only for its own commits.

| Evidence | Commit | Scope | Result |
|---|---|---|---|
| Exit test, 2026-12-31 | `f06f5eb10` for 44 cases, 9 others for 11 | 42 local, 4 live client, 2 deliveries, 2 verdicts, 5 CI | 55 passed |
| Partial rerun, 2026-12-31 | `d6a4e6f19` | 42 local, without a clone | 20 expected, 2 inconclusive, 20 not run |
| This audit | `2cc96cb07` | 42 local, 2 verdicts, offline | 41 expected, 3 no verdict, 0 failed |

- `f06f5eb10` is an ancestor of `2cc96cb07`, but 67 files under `inferOS/` changed in between.
- `d6a4e6f19` is **not** an ancestor. The two split at `0e70c2e61`, so its rerun says nothing about this
  commit, and this audit says nothing about `d6a4e6f19`.
- The partial rerun's report was never committed. It is an untracked file in that checkout.

## The 12 controls

"Local" is this audit. "Clients" and "CI" are the recorded exit test, not repeated here.

| Law | Issue | Local, `2cc96cb07` | Clients, recorded | CI, recorded |
|---|---|---|---|---|
| 1 Least privilege | FAC-495 | 4 of 4 | both denied a protected edit | only inside the full run |
| 2 No duplicates | FAC-496 | 2 of 2 | none | only inside the full run |
| 3 Import fences | FAC-497 | 4 of 4 | none | 1 accepted, 1 refused |
| 4 Clean tree | FAC-498 | 3 of 3 | none | none |
| 5 Deep interfaces | FAC-499 | 5 of 5 | none | only inside the full run |
| 6 Regenerate | FAC-500 | 3 of 3 | none | only inside the full run |
| 7 Test the tests | FAC-501 | 4 of 4 | none | only inside the full run |
| 8 Acceptance tests | FAC-502 | 3 of 3 | none | only inside the full run |
| 9 Short rules | FAC-503 | 2 of 2 | both found the rules | only inside the full run |
| 10 Strict types | FAC-504 | 5 of 5 | none | planted type errors refused |
| 11 One pipeline | FAC-505 | 2 of 3, `11-full` has no verdict | none | 1 clean pass, 2 refused |
| 12 Retry limits | FAC-506 | 4 of 4, with fake clients | none in the matrix | none |

- **Bad cases:** all 24 were caught for the expected reason. The 14 that plant a mistake or change the
  environment then passed without it.
- **`11-full`:** 20 of 21 stages passed, including tests, mutation, duplicates and secrets.
  `dependencies` did not run.
- **The clean CI pass** is for `608457305`, which had 19 stages. There are 21 now. The other four CI
  cases used proof commits that were never merged.

The other issues were not run again:

- **FAC-492, fork:** the pinned upstream commit `f34832987` is an ancestor, and the upstream remote
  cannot be pushed to. The [sync rehearsal](../upstream-sync-rehearsal.md) is a recorded result.
- **FAC-493, baseline:** the [recorded baseline](../baseline/README.md) is for `f34832987` itself. The
  upstream suites and the Workshop smoke test were not run.
- **FAC-494, one workflow:** needs client sessions, so there is only the recorded evidence.

## The two delivered patches

Each was applied to a fresh repository that has everything but the draft save, start commit `c8a66dbfb`.

| | `claude.patch` | `codex.patch` |
|---|---|---|
| Contract before the patch | 0 of 11, as it should be | 0 of 11, as it should be |
| Contract after, memory and SQLite | 11 of 11 on both | 11 of 11 on both |
| Files changed | only `save.ts` | only `save.ts` |
| Full check after | 20 pass, 0 fail, `dependencies` not run | 20 pass, 0 fail, `dependencies` not run |
| Verdict from the tool | **unverified**, exit 2 | **unverified**, exit 2 |

- **They agree on behavior.** Both validate, check permission, look for an earlier save, check the
  revision, then write. They differ in form: Claude Code compares a repeated request as JSON, Codex
  field by field.
- **Neither patch is in the product.** `save.ts` on `main` is a third implementation, written earlier.
  The patches prove that the clients can do the task, and nothing more.
- **The clients' own start commits**, `40e4f5747` and `74bb18d80`, are not in this repository. The patches
  can be judged again, but the original sessions cannot be replayed from Git.

## Found: a good case that cannot fail properly

`1-allowed-edit` expects only exit 0. The hook also exits 0 when it **denies**, so a hook that refuses
everything passes this case. Same allowed edit, same commit:

| Decision log | Hook output | Exit | The matrix says |
|---|---|---|---|
| writable | nothing, so the edit is allowed | 0 | passed, correctly |
| not writable | `deny`, `[log-failed]` | 0 | passed, **wrongly** |

This is why the partial rerun called its two hook cases inconclusive: both answered `log-failed`. In this
audit the hook printed nothing for the allowed edit and `[protected-edit]` for the denied one, so both
are real. The fix belongs in `tooling/m0-proof/matrix.ts`, which is protected, so it was not made.

## Which reruns need a clean checkout

| Need | Cases |
|---|---|
| A disposable clone, because they plant changes (16) | `1-missing-limit`, `2-unrelated`, `2-renamed-copy`, `3-relative`, `3-alias`, `3-protected`, `4-diff`, `4-dirty`, `6-regenerate`, `6-hand-edit`, `6-recorded`, `7-comparison`, `9-broken-link`, `10-wrong-argument`, `10-any`, `11-violation` |
| A disposable clone, because it creates a branch and a worktree (1) | `4-start` |
| A clean tree, because other edits would change the answer (1) | `11-full`, and the network for a verdict |
| A repository of their own | both delivery verdicts, and the network for a verdict |
| No clean checkout (24) | the rest. `7-mutation` and `7-survivor` leave copies behind if stopped. The hook cases need a writable decision log |

So of the 20 cases that the partial rerun left out, 18 needed a clean checkout. `7-mutation` and
`7-survivor` did not. All 20 ran here, and only `11-full` has no verdict.

`m0-proof/cli.ts` always makes its own clone, so in practice you need a commit and a writable
`~/.cache/inferos`, not a second checkout.

## Reproduce it

With Node 24.19.0 and pnpm 11.17.0, from a clean checkout of `2cc96cb07` that is
[set up](../verification.md#run-it):

```sh
node inferOS/tooling/m0-proof/cli.ts --law all --full   # here: exit 2, 41 as expected, 0 not, 10 unverified
node inferOS/tooling/m0-proof/cli.ts verdict claude     # here: exit 2
node inferOS/tooling/m0-proof/cli.ts verdict codex      # here: exit 2
```

The 10 unverified are `11-full` and the 9 live and CI cases, which have no record in a new checkout. With
the network, `11-full` and both verdicts can reach a verdict.

This audit ran the unmodified tool from a disposable clone, in a sandbox that may not write to
`~/.cache/inferos`. Only the environment differed:

- `HOME` pointed to a scratch folder, with copies of the duplicate index, its model and pnpm's record of
  verified lockfiles. Gitleaks came from the normal cache.
- pnpm used `offline` and `frozen-store`, with the frozen lockfile. Its supply-chain check stayed on.
- All proxies pointed to a closed port, so a network call failed at once.

**Setup failures before the run**, none of them in the code under test: pnpm was missing under the new
`HOME`; the package store was read-only; and the supply-chain check could not reach the registry until it
had its record. Two runs started before that last fix were stopped, and gave no results.

Other work kept the machine busy, so the times are not comparable: `11-full` took 202 s, against 37 s in
the exit test.

## Still unverified at `2cc96cb07`

- The `dependencies` stage, and so `11-full` and both delivery verdicts.
- CI's result for this commit, and whether GitHub still has the logs of the recorded runs.
- Both live clients: denial, cold start and delivery. Law 12 with real clients at each limit.
- Upstream's own checks, and starting Workshop.

## Decisions for a person

1. **The accepted pair.** [The M0 README](../m0/README.md#open-one-accepted-pair) still says that a person
   has to agree to the `openEditor` and `createDraftModel` entry. The pull request is merged, but this
   repository holds no record of that decision. Confirm it and close the point, or reject the entry.
2. **One run with the network.** Allow the three commands above to reach the package registry, so that the
   three missing verdicts can be settled.
3. **The `1-allowed-edit` gap.** Approve a change to the protected matrix so that the case also fails when
   the hook prints a denial.
