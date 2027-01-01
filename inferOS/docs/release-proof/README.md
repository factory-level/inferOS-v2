# M0.1 release evidence

Shows which M0.1 controls work on one exact commit (FAC-549).

- [Handoff](release-05-evidence.md): what was run, what failed and what a person has to decide
- [Evidence matrix](matrix.md): one verdict per item, with its runs
- [Walkthrough](walkthrough.md): the two videos and the diagram, checked against this candidate (FAC-550)

## Repeat it

You need an installed checkout, as in [local development](../local-development.md), and Chromium for the
[browser journey](../browser-journey.md). Run from the repo root:

```sh
node inferOS/apps/evidence/cli.ts list
node inferOS/apps/evidence/cli.ts run --candidate <commit> --base <commit>
node inferOS/apps/evidence/cli.ts run --candidate <commit> --base <commit> --only S3,L05-contract
node inferOS/apps/evidence/cli.ts report --candidate <commit> --base <commit>
```

`run` adds to `runs.jsonl`. It plants each mistake in a throwaway checkout of the candidate, so your
own files are never touched. It starts no coding client and installs nothing. It borrows your
installed packages, so `pnpm-lock.yaml` must be the same in both commits.

`report` writes the matrix. It exits with 0 if every required item passes, 1 if one fails and 2 if one
is still pending.

**One case uses the network.** `L11-full` runs the whole pipeline, and its `dependencies` stage looks up
published advisories.

## Read it

- **pass:** every case of the item ended as expected on this candidate, and nothing is open.
- **fail:** a case ended differently. Approval cannot change that.
- **pending:** something is missing. It is not a pass.

| Counts as | Meaning |
|---|---|
| `required` | Decides the candidate verdict. It stops a merge only if GitHub also requires the job. |
| `advisory` | A person reads it. It decides nothing. |
| `experiment` | We are still finding out if it is worth keeping. |
| `rehearsal` | A simulation. It is not proof about a real release. |

A run counts only if its commit, policy, fixtures and tools all match the candidate. Any other run is
listed as "Not counted", with what differs. So a pass on another commit never fills a gap here.

The matrix holds evidence. A maintainer's decision does not belong in it. Record that in the pull request
with the commit, the scope, the time and the reason. A new commit ends it.
