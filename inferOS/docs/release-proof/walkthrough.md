# Walkthrough, checked against the candidate

FAC-550. Two videos and a LikeC4 diagram tell the story of one save. This page says which parts match what was
run on candidate `0f7d4b504`, and which are older, simulated or wrong by now. The videos and the diagram
were not changed. They are kept outside the repo, so check that you have these files:

| Material | Length | SHA-256 starts with |
|---|---|---|
| Full video, `walkthrough.mp4` | 14:39 | `2fcb46bca6a77224` |
| Short video, `one-save.mp4` | 1:58 | `ed89208ac3ae3d9f` |
| Diagram, `feature.c4` | | `8a641750cab64084` |

## The story, step by step

Draft D-17, operation `op-42`. Every row was driven with the keyboard in Chromium on `0f7d4b504`. Writes
were counted by SQLite over a second connection. See [A7](matrix.md#a7).

| Step | Screen and focus | Requests | Writes | Revision | Full video | Short video | Diagram |
|---|---|---|---|---|---|---|---|
| Save, and the answer is lost | No answer, Try again | 1 | 1 | 1 | 00:00, 05:45: agrees | 00:48, 01:08: agrees | `area2`: agrees |
| Retry after access is revoked | Refused, text kept, Try again | 2 | 1 | 1 | 05:45, 09:37: agrees | 01:08: agrees | **not shown** |
| Retry after access is restored | Saved, Save | 3 | 1 | 1 | 05:45: agrees | 01:08: agrees | **not shown** |
| Reload in the browser | Opened, revision 1 | 3 | 1 | 1 | 05:45: agrees | 01:08: agrees | **not shown** |

**The story holds.** All three say one save, one write, whatever happens to the answer. They differ in what
they recorded and when:

- **Full video, 05:45.** Recorded from uncommitted files on top of `802d877ba`, with a key the browser made
  up. The label `op-42` was added for teaching. It shows the same four states but is not evidence for
  this candidate.
- **Short video, 01:08.** Recorded with code from `d6a4e6f19`. The eight source files it lists have the same
  SHA-256 in this candidate. The page and server around them were a demo made for the video, so it is
  still not a run of this candidate.
- **Diagram.** `saveDraft` stops at "try again and check for one copy". Refusal and recovery are missing.
  `fixLocally` shows another bug, a draft that is blank when reopened. Do not read it as the lost answer.
- **Only the new journey** also covers a late answer, a stale edit, a blank title and a second account.

## Chapters

"Stale" was true once. "Simulation" never touched a real system.

| Chapter and time | Diagram | Issue | Standing today | Current evidence | If it fails, go back to |
|---|---|---|---|---|---|
| 1 · 00:00 Missing reply | `goal0` | FAC-550 | Current | [A7](matrix.md#a7), [S3](matrix.md#s3) | The owner, for what counts as one save |
| 2 · 00:58 Save contract | `stage1` | FAC-499, FAC-502 | Current | [L05](matrix.md#l05), [L08](matrix.md#l08) | The requirement, with a person |
| 3 · 01:58 Steering | `area6` | FAC-503, FAC-506 | Rules current, no live client run here | [L09](matrix.md#l09), [L12](matrix.md#l12), [A15](matrix.md#a15) | The instructions, or a handoff |
| 4 · 02:58 Fork rules | `stage2` | FAC-495 to FAC-498 | Checks current. M0 test counts are history | [L01](matrix.md#l01) to [L04](matrix.md#l04), [L06](matrix.md#l06) | The code, or a person for protected files |
| 5 · 04:21 Break and repair | `repairPR` | FAC-501, FAC-504 | Current | [S3](matrix.md#s3), [L07](matrix.md#l07), [L10](matrix.md#l10) | The client that made a new key |
| 6 · 05:45 to 07:08 Evidence | `area2`, `area3`, `area4` | FAC-540 to FAC-544, FAC-546 | **Stale** in two places, see below | [A3](matrix.md#a3), [A6](matrix.md#a6), [A7](matrix.md#a7), [A9](matrix.md#a9), [A13](matrix.md#a13) | The failing recording or sequence |
| 6 · 07:09 to 08:52 P1 to P4 | `speedMap` | FAC-551 to FAC-554 | **Stale** figures | [P1](matrix.md#p1) to [P4](matrix.md#p4) | The measured module, on matched hardware |
| 6 · 08:53 to 10:36 S1 to S4 | `assuranceMap` | FAC-555 to FAC-558 | **Stale** for S2 to S4 | [S1](matrix.md#s1) to [S4](matrix.md#s4) | The missing report, then the code |
| 7 · 10:37 Git to CI | `review` | FAC-505, FAC-537 | **Stale** counts | [L11](matrix.md#l11), [A12](matrix.md#a12) | The failing stage, then the whole pipeline |
| 8 · 11:56 Review | `end2` | FAC-534 | Required jobs current. 08B is a simulation | [A1](matrix.md#a1) | A new decision for the new diff |
| 9 · 13:00 After the merge | `main` | FAC-505 | History: PR 27 and main `1be9a29ba` | none for this candidate | Hold, then fix or revert by pull request |
| 10 · 13:38 Recovery | `holdRelease`, `end3` | FAC-544, FAC-545 | Simulation | [A10](matrix.md#a10), [A11](matrix.md#a11) | The last safe version |

## What to say differently

| Where | It says | On this candidate |
|---|---|---|
| Full video 10:57 | 21 stages, 828 tests, 47.5 s on `f5846976a` | 22 stages and 1,775 tests. The pipeline **failed** under load, see [the handoff](release-05-evidence.md#the-failure) |
| Full video 06:48 | The proof is only an illustration | TLA+, Z3 and Coq files exist. Only their TypeScript side was run here |
| Full video 07:09 to 07:49 | P1 and P2 figures from an older script | Newer commands exist. Only operation counts can block. Times have no agreed budget |
| Full video 09:15 to 09:58 | S2 to S4 are partial or pending | S3 now covers two accounts and passes. S2 and S4 have made-up examples only |
| Full video 06:24 | API migration is separate work | It is in this commit, for one example function |
| Full video 12:39 | Five required checks on main | Agrees with the [saved settings](main-settings.json). Whether a review is required is not known |
| Short video 01:49 | All 21 checks passed on the pull request and on main | True for PR 29 (test merge `c81ea289f`) and main `2cc96cb07`. Neither is this candidate |
| Diagram, step 2 | Husky checks | No Husky is installed. Client hooks and `make check-fast` do this. The diagram does call Husky an example |

## Keep these apart

- **A local pass is not a merge.** Everything in the [matrix](matrix.md) is local.
- **A pull request run is not a check of main.** It tests a temporary merge commit.
- **A merge is not a deployment.** Nothing has been deployed, and the canary is a simulation.

## The seven areas

| Area | Full video | Diagram | Current evidence |
|---|---|---|---|
| Codebase design | 03:40 | `area0` | [L03](matrix.md#l03), [L05](matrix.md#l05), [L06](matrix.md#l06), [A3](matrix.md#a3), [A5](matrix.md#a5) |
| Static analysis | 04:02 | `area1` | [L02](matrix.md#l02), [L10](matrix.md#l10), [A2](matrix.md#a2), [A4](matrix.md#a4) |
| Testing | 05:23, 06:24 | `area2` | [L07](matrix.md#l07), [L08](matrix.md#l08), [A6](matrix.md#a6), [A7](matrix.md#a7) |
| Formal methods | 06:48 | `area3` | [A13](matrix.md#a13), [A14](matrix.md#a14): experiments |
| Runtime | 06:04, 13:38 | `area4` | [A9](matrix.md#a9), [A10](matrix.md#a10), [A11](matrix.md#a11) |
| Feedback | 10:37, 11:36 | `area5` | [L04](matrix.md#l04), [L11](matrix.md#l11), [A8](matrix.md#a8), [A12](matrix.md#a12) |
| Agent judgment | 02:19, 11:56 | `area6` | [L01](matrix.md#l01), [L09](matrix.md#l09), [L12](matrix.md#l12), [A1](matrix.md#a1), [A15](matrix.md#a15) |

Laws 1 to 12 are [L01 to L12](matrix.md#the-12-laws) in the matrix, and in the diagram on the cards named
"Law 1" to "Law 12".
