# Trial state

Covers the state half of FAC-561 and FAC-562. Every trial gets its own storage, made from a pinned build
and a fixed synthetic baseline, and leaves nothing running or stored. The code is in
[`apps/trial-state`](../apps/trial-state/trials.ts). It uses only Node and Zod, and needs Linux.

## Run it

Both commands work in disposable folders. Exit 0 means everything held, 1 that something did not, and 2
that it could not run.

```sh
node inferOS/apps/trial-state/cli.ts demo      # the whole life of a few attempts
node inferOS/apps/trial-state/cli.ts measure   # start and reset times, memory and concurrency here
```

## Use it

```ts
const trials = openTrials(root, { limits: { maxConcurrent: 2, maxQueued: 8 } })
const run = trials.createRun({ worktree, candidateCommit, buildFolder, owner, workspace, baseline, budget })
const { evidence } = await runTrial(trials, run, steps, { timeoutMs, signal })
```

`runTrial` does everything. To start your own server or browser instead:

1. `trials.start(run)` waits for a place and returns a `claim` and a `folder`.
2. Start the process with `attemptEnvironment(folder)` and the folders from `attemptPaths(folder)`, which
   include `wranglerState`, `browserProfile`, `tmp` and `logs`.
3. Call `trials.recordProcess(claim, pid)` at once, for each process. One that is not recorded is not stopped.
4. `trials.finish(claim, outcome)` stops the processes, which frees their ports, and removes the storage.

## What it promises

- **Identity.** A claim names the `runId`, `attemptId`, `worktreeId`, `owner`, `workspace`,
  `candidateCommit`, `buildFingerprint`, `fixtureFingerprint` and session. Every read and write checks all of
  them in its own transaction, so a claim with any field wrong is refused without a write.
- **Fresh start.** The build and baseline are copied into the root when the run is created, and hashed again
  for each attempt. A rebuild in the worktree changes nothing.
- **Reset.** Stops the attempt's processes, empties its folders and returns a new claim. Older claims, and
  connections left open, are refused.
- **Snapshots.** Restored only within the same run, and only if unaltered.
- **Limits.** `maxConcurrent` and `maxQueued` hold for the whole root, over every manager. A run also has a
  number of attempts and a time limit, which count while it waits.
- **Recovery.** `recover({ owner, worktreeId })` cleans up after managers that are gone, for that owner and
  worktree only. It leaves the attempts of a running manager alone.
- **Ownership first.** A process is signalled only if its number, start time and machine start all match. A
  folder is removed only if it carries the attempt's own note. Otherwise the attempt is `held`: it keeps its
  place and files until someone looks.

## Outcomes

| Outcome | Meaning |
|---|---|
| `passed`, `product_defect` | the candidate was judged |
| `resource_failure` | the disk, memory, heap, file or process limit ran out |
| `timed_out`, `cancelled`, `budget_exhausted` | it was stopped |
| `crashed` | the process ended without saying why. The system ending it for lack of memory also looks like this |
| `interrupted` | its manager ended first |
| `setup_failed` | it never got ready |

## What is kept

One JSON file per attempt in `evidence/`, for 14 days. It holds the identity, outcome, counts and
fingerprints, but no record values, logs or folder names. `trials.pruneEvidence()` removes expired files;
nothing runs it by itself. An attempt that fails before its folder is made has only its row in the registry.
Pinned builds and baselines stay until you delete the root.

To repeat a trial, use the same pinned build and baseline and the same steps. The evidence holds only the
steps' fingerprint, so keep the steps yourself.

## What this does not show

- **No real Workshop.** The instance is a small synthetic process. Wrangler, Durable Objects, KV, R2, cookies
  and a browser are not exercised. Their folders are only created, emptied and removed.
- **Not a sandbox.** Node refuses the synthetic process `fs` access outside its attempt, and child processes.
  Its permissions do not cover `node:sqlite` paths or the network.
- **Commit.** The caller names `candidateCommit`. Nothing here proves that the build came from it. The demo's
  commits are made up.
- **Ports and subscription-backed runs.** The launcher and host bridge own these. Here every model and
  service answer is scripted.
- **Concurrency.** `measure` is about the synthetic process, so its result is not a limit for Workshops. It
  names no level, and says `"conclusive": false`, when the machine was busy. Its total memory is an estimate: one process's peak
  times the level.
- **Separate sandboxes.** A manager cannot see processes of another container or sandbox, so `recover` counts
  those attempts as `unverifiable` and leaves them.
