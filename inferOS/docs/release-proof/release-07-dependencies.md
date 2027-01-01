# Release proof: dependencies and security

FAC-555, FAC-556 and FAC-558. Local, offline and synthetic. This is a handoff for review. It is not a sign-off.

| | |
| -- | -- |
| Base | `0578a74b1c6bdb1533452bf85ecf8618a5e8e1a5` (`m01-rollforward`) |
| Evidence revision | `0d67fd16273023a2c71cbe942ed93164347d972b` (`release-07-dependencies`) |
| Tools | Node 24.19.0, pnpm 11.17.0, offline install with the frozen lockfile |
| Run | 2026-12-31 to 2027-01-01, by hand, by a coding agent. Owner for review: the maintainer |

The commit that adds this file comes after the evidence revision and changes no code.

## Result

- **Added:** saved static analysis reports can be judged, and each FAC-555 or FAC-556 verdict, its expiry and its
  repair lead back to a hashed record. See [security evidence](../security-evidence.md).
- **Unavailable:** static analysis of this repository. There is no report, workflow or schedule for it here.
- **Unchanged:** CI, approvals, dependencies, the lockfile and every protected file.

## Where each piece came from

| Piece | Source | State in the base |
| -- | -- | -- |
| Dependency evidence, filtered-clone correction | `4190ef8e39` (#44, on #35) | present, same content |
| Evidence freshness | `5831b52ff4` (#37) | present; only its `cli.ts` differs, to read the checkout's revision |
| Static analysis rules and tests | `ffb1f1edb`, branch `fac-555` | absent; copied here, with one comment and one import path changed |
| Receipts, timeline, report reader | new | absent |

The `fac-555` checkout also holds uncommitted work: a page that shows static analysis beside the pipeline's
results, and another set of schedule rules. It was read, not copied or changed. Its owner has to decide on it.

## Evidence at the evidence revision

Taken in a clean clone, so `sourceRevision` names the commit. All data is made up.

| Command | Expected | Observed | Time |
| -- | -- | -- | -- |
| `node inferOS/apps/security-evidence/cli.ts reports` | exit 0, 10 steps agree | the same | 0.1 s |
| `node inferOS/apps/security-evidence/cli.ts timeline` | exit 0, 8 steps agree | the same | 4.5 s |
| `… cli.ts read` with empty folders | exit 2, `NOT RUN` | the same | |
| `node inferOS/apps/evidence-freshness/cli.ts timeline` | exit 0, `ready` | the same | 0.7 s |
| `node inferOS/apps/dependency-evidence/cli.ts walkthrough` | exit 0, 12 steps agree | the same | |
| `node inferOS/apps/dependency-evidence/cli.ts delta <base> HEAD` | no changes | 0 changes, but exit 2 | |

The delta is incomplete because 189 packages in the lockfile have no installed metadata on either side.
Their licenses and install scripts are unknown here. The full lockfile comparison found no change.

### Failing, then corrected

| Case | Failing | Corrected |
| -- | -- | -- |
| Blocking static finding | `failed` | `passed` after a new scan |
| Daily report missing | `incomplete`, receipt `c6a6350a090b` | `ready`, receipt `a7e08abf05b6` |
| Exception ended, library revoked | `paused`, receipts `1c0694747ee8` and `4289b9a4945e` | `ready` on a new revision, receipts `6d05f789dec1` and `7f3c6b63a0a3` |
| Failed receipt edited to say `passed` | `incomplete`, names `1c0694747ee8` | restore the receipt |

The catalog repository and its commits are made for each run, so the FAC-556 receipt IDs differ next time.

### Do the tests notice?

Each guard was removed in a scratch copy and the 85 focused tests were run. All seven removals were caught: the
ID check, the contradiction check, lost receipts, runs by hand, closure without a clean scan, the age limit and
another revision. In a first round the ID check was **not** caught, because the edited receipt also contradicted
itself. The test now uses an edit that only the ID gives away.

## Checks

| Check | Result |
| -- | -- |
| Types, strict types, import fences, lint, domain coverage, client files, instructions | pass |
| `sources` and `secrets` pipeline stages | pass |
| Protected files, base to evidence revision | pass, none changed |
| Duplicate functions | pass |
| Mutation tests | 804 changes detected, 1 reviewed as equivalent, none missed. Run before the commit, and not on the new code |
| Focused tests | 85 passed |
| Full test suite | **no single run was fully green**, see below |

**Full suite.** The machine was shared, with a load average between 30 and 80 on 14 cores.

1. Before the commit, all files at once beside the mutation tests: 14 of 1825 tests failed.
2. At the evidence revision, in two shards: 7 of 1825 failed, and not the same ones.
3. At the evidence revision, the six affected files one at a time: 127 of 127 passed.

The failures were time limits and `ssh-keygen` or child processes that did not finish. They were in
`draft-load`, `draft-replay`, `rollout-rehearsal`, `strict-types`, `approval` and `signature`, none of which this
branch changes. Three of those files also passed on the base, 81 of 81. That points to load, but only a green run
on a quiet machine or in CI would settle it.

## Not verified

- Advisories: the `dependencies` stage needs the npm registry, so it was not run.
- Which checks GitHub requires on `main`, and from which app. Reading that needs a maintainer's access.
- A real SBOM, a trusted builder, a real signature, a real scan and a live schedule.
- The same candidate as FAC-549. This evidence is for the revision above only.
- Who wrote a receipt, or whether one was deleted. A hash cannot show either.

## Decisions for the maintainer

1. Confirm the static analysis provider and policy. Only unmerged text says they were chosen.
2. Choose between that text's weekly scan and the freshness proposal's daily report. They conflict.
3. Decide on the uncommitted `fac-555` work, and where the static analysis rules should live. In `domains/` they
   would be registered as critical and covered by mutation tests, which needs a protected change.
4. Approve any workflow, schedule, required check, receipt store, retention period or builder identity.

**Work resumes** with decision 1. Then run an approved scan on the candidate and judge it with `cli.ts read`.
