# Edit feedback, measured

For FAC-537. This app edits real files in a throwaway clone and runs the repo's own verifier on them.
The stages, verdicts, exit codes and times are real. Only the sample code is made up.
For records from Codex and Claude Code, see [feedback evidence](feedback-evidence.md).

## Run it

From the repo root, with packages installed and the [duplicate index](duplicates.md) in place:

```sh
node inferOS/apps/edit-demo/cli.ts one-file      # a wrong type, the handoff, the correction
node inferOS/apps/edit-demo/cli.ts refactor      # a rename that misses three files, then the whole rename
node inferOS/apps/edit-demo/cli.ts slow          # valid code that slows the compiler
node inferOS/apps/edit-demo/cli.ts regression    # a lost permission check that only the full plan catches
node inferOS/apps/edit-demo/cli.ts unavailable   # the compiler is missing
node inferOS/apps/edit-demo/cli.ts timings one-file 20   # or refactor; 2 rounds by default
```

Each prints one JSON record. It exits 0 if the example went as described, 1 if it did not and 2 if
it could not run. The verdict on the sample code is inside the record, so a `failed` step in a run
that exits 0 is a mistake that was caught. Run them one at a time, or they slow each other down.

## What runs

- **The clone** holds the committed HEAD, so uncommitted work is not checked. It uses the installed
  packages through links, and a copy of the duplicate index. It is deleted at
  the end, but Ctrl-C leaves an `inferos-edit-demo-` folder in the temp folder.
- **The checks** are the clone's own `verify/cli.ts`, unedited. `fast` picks the stages. The app reads the
  `--report` file and never changes a verdict. Every record confirms that `inferOS/tooling` was not touched.

## Read the record

**`timing`** is in milliseconds. `setupMs` is separate. `machine` shows how busy the computer was: with a
load above the number of processors, the times say little.

| Field | Meaning |
|---|---|
| `waitMs` | From just before the edit until the handoff is ready |
| `stagesMs` | The verifier's own total. Stages overlap, so they add up to more |
| `outsideStagesMs` | The rest of the wait, mostly starting the verifier |
| `duplicateIndex` | `miss` if the duplicate check had to store new content, otherwise `warm`. No other stage is covered |

**`handoff`** has one entry per stage that did not pass: the rule, location, expected and observed
behavior, and the smallest command that repeats it. `one-file` also runs that command.
`countsAsAttempt` is true only for a confirmed violation. It is advice in this record: the
[hooks](verification.md#hooks) keep their own count.

## What blocks a merge

- **Blocks:** any stage that failed or has no verdict. `regression` shows why the fast stages are not
  enough: they pass the edit, and `acceptance` fails it. To prove that every required check blocks, run
  [`prove.ts`](verification.md#prove-it).
- **Needs judgment:** every timing. `slow` times the `types` stage alone, three times with and three
  times without the slow code, and reports it if the median grew by more than 1.5 times and 1 second. No
  budget is agreed yet, so `timings` compares against the proposed 15 s and 25 s and answers `not agreed`.
  The 95th percentile needs 20 rounds.

## Not covered

- The wait inside Codex or Claude Code, an edit through a client's shell tool, and the hooks
- A timed full run
- Agreed budgets, which need a maintainer and a quiet machine
