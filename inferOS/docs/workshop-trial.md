# Disposable Workshops for trials

Connects the [launcher](workshop-launch.md) to trials, for FAC-561 and FAC-562. Each attempt gets its own Git
worktree, install, build, server and browser profile, so several can run at the same commit.

**Tested so far:** only simulations, with no real worktree, install or Workshop. See [limits](#limits).

## Run it

You need Linux, and network access for the first install. Run these from a checkout:

```sh
node inferOS/apps/workshop-trial/cli.ts start                  # the checked-out commit; refuses uncommitted work
node inferOS/apps/workshop-trial/cli.ts start --commit <sha>   # another commit; your uncommitted work stays put
node inferOS/apps/workshop-trial/cli.ts use <attempt>          # is it still the same healthy Workshop?
node inferOS/apps/workshop-trial/cli.ts stop <attempt>
node inferOS/apps/workshop-trial/cli.ts recover                # after a crash or a held cleanup
node inferOS/apps/workshop-trial/cli.ts list
```

Exit codes: **0** done, **1** refused, failed or something is held, **2** could not run. Ctrl-C during
`start` removes what it had set up.

## Use it from code

```ts
using registry = openRegistry()
using trials = await openWorkshopTrials({ repository, registry })
const attempt = await trials.start({ owner: 'synthetic', signal, timeoutMs: 1_200_000 })
// Start the browser with attempt.env and attempt.browserProfile, and open attempt.url.
await trials.stop(attempt.attemptId)
```

- Call `use(attemptId)` before each group of writes. It refuses if the run, commit or health is wrong.
- Close your browser before `stop`. The adapter does not know its processes.
- To reset, stop the attempt and start another.
- An attempt ends with the process that started it: `recover` then reclaims it. The command line sets
  `outlivesManager`, so its attempts stay until `stop`.

## What each attempt has

| What | Where |
| --- | --- |
| Source, `node_modules`, build, Wrangler state | its worktree, made by the [task tool](agent-worktrees.md) as `trial-<id>` |
| Home, settings, caches, temporary files, browser profile | `<tmp>/inferos-trial-<id>` |
| Ports, server logs | the launcher's, shared with ordinary runs so that ports never clash |
| Downloaded packages | `packages/` in the state folder, shared by attempts and apart from your own |

Packages are copied into each worktree, not linked, so an edit in one cannot reach another. Installs and
servers inherit only `PATH` and the language. A new worktree with a `.dev.vars` or `.env` is refused.

## Cleanup

- **Order.** Processes, then the worktree, then the private folder. It removes nothing that is not in its book.
- **Checks.** The branch, its base commit, the path and the repository must all match before the task tool
  removes a worktree. The private folder must be the same one that was made. Otherwise the attempt is
  `held`: nothing more is removed, and `list` says why. Fix that, then run `stop` or `recover`.
- **Source edits** are saved on branch `trial-<id>`, named in `keptBranch`. Ignored files are deleted.
- **Time.** `timeoutMs` covers the whole start. Each cleanup command gets `teardownMs`, 5 minutes by default.
- **Evidence.** `list` keeps the outcome, reason, commit and log hashes for 14 days. `stop` deletes the logs
  themselves. The launcher keeps the logs of a start that failed.

Outcomes are `stopped`, `cancelled`, `timed_out`, `resource_failure`, `setup_failed` and `interrupted`. None
of them judges the product.

State is in `workshop-trials` beside the launcher's state. Use one state folder per repository.

## Limits

- **No real run yet.** Still to show with real Workshops: two instances with the same names and different
  values, reload, revoked grants, restart, and start and reset costs.
- **No queue or budget.** Limit concurrency in the caller. [Trial state](trial-state.md) has both for its
  synthetic process.
- **No scripted model or fake services.** No keys are passed on, so live calls should fail, but the network
  is not blocked.
- **Not a sandbox.** Programs still run as you, and could read your files by their full path.
- **Resource failures** are recognised from the error text. One that shows only in the server log counts as
  `setup_failed`.
