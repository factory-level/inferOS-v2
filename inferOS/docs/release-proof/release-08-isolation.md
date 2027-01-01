# M0.2 Workshop isolation: local proof

FAC-559, FAC-560, FAC-561 and FAC-562. Real Workshops ran side by side, were reset, killed and removed, and
left nothing behind except a branch with the edits made on purpose. All data was synthetic. The Workshops ran
in a network namespace with loopback only, so no provider, registry or business service could be reached.

None of the four issues is complete. See [what is missing](#not-shown).

## Revisions

| Revision | What it is |
|---|---|
| `a5c9f614d9bf23fdd8c1f4cb4c624de7441ccc07` | the base, and the local record of PR 46's head. PR 46 has none of the work below |
| `cbaf094e1` | the interrupted, uncommitted launcher and trial files from `m02-resets`, byte for byte |
| `50edfcfb4c7a5810de64057e7353e253caad2219` | fixes, tests and proof script. **The real Workshop results are from this one** |
| `e97ac0506` | one test file only. **The check results are from this one** |
| the commit that adds this file | documents only |

Node 24.19.0, pnpm 11.17.0, Linux, 62 GB of memory. Cached dependencies, frozen and unchanged lockfile.
The Workshops under test were built from `a5c9f614d` and `4771aed68`.

Nothing of the interrupted attempts was left: no `trial-*` worktree, ref, folder or process. The `m02-resets`
checkout was only read, and still has its uncommitted files.

## Defects found and corrected

| Seen at `cbaf094e1` | Corrected at `50edfcfb4` |
|---|---|
| Router scratch files beside an edit, changed, or left by a failed build put the attempt in `held`. Three tests failed | Scratch alone is removed. With an edit, or once changed, it is saved on the branch |
| A killed start was recovered with `runId: null`, so its logs belonged to nobody. One test failed | Failed, cancelled and killed starts name their launcher run and log hashes |
| Every install asked the registry about each package again. Without a network a real start ran into its 20 minute limit | pnpm's record of checked lockfiles is shared by attempts. The check and its policy are the same |
| Two real servers started together chose the same Wrangler debugging port, and one start failed | The launcher starts that server again, up to three tries in all |

The last one was seen once with real Workshops, before the correction. Only its test has used the new path: no
collision happened in the final run.

## Real Workshops

The command is in [disposable Workshops](../workshop-trial.md#prove-it). Expected: every check `ok`, exit 0.
Observed: 22 checks `ok`, exit 0.

| Check | Result |
|---|---|
| Two attempts at one commit and a third at another, all at once | three ports, three healthy servers |
| Account `dev` in each, with another name and workspace title | each reads back only its own |
| Password of one used on another | refused |
| Three browser profiles open at once, each with a cookie and stored value | each starts empty and keeps its own |
| Guest's access removed in one | refused there, still works in the other two |
| One server stopped and started again | value and access are still there; the others answered meanwhile |
| The restarted server used as the old attempt | `use` refused, no value changed, `stop` held it and left the server running |
| Source edit and new file, then `stop` | both on the kept branch, the rest removed |
| `start` killed with SIGKILL during the build | the build went on; `recover` ended it in 4 s and left the neighbour alone |
| Stop and start again | the account no longer exists |
| At the end | no process, worktree, private folder, port claim or ref left; the checkout unchanged |

Two earlier real starts ended badly and were also removed completely: one `timed_out` during the install, one
`cancelled` with Ctrl-C during the build. Two earlier runs of the proof stopped with exit 2: one from a wrong
assumption in the script, one from the debugging port above. Both cleaned up after themselves.

**Cost, on a busy shared machine:** first start 189 s (266 to 278 s in earlier runs), two more together 198 s,
stop 5 s, start after a reset 113 s. Each Workshop used 3.2 to 3.8 GB of memory once ready, and about 2 GB of
disk. Three at once worked. No higher number was tried, so this is not a maximum.

## Checks

Run at `e97ac0506`, with this document beside it:

| Command | Result |
|---|---|
| `pnpm --filter @inferos/core test:run` | 1986 tests in 111 files passed, twice in a row |
| `pnpm exec vp run --no-cache -F @inferos/core build` | exit 0 |
| `strict-types`, `import-fences`, `critical-domains`, `check-client-files`, `instructions` | exit 0 each |
| `pnpm lint:check --quiet` | exit 0 |
| `mutation-report` | exit 0, every change was noticed |
| `duplicates/src/cli.ts check --changed a5c9f614d` | passed. `run` in `workshop-trial/commands.ts` is near the limit beside `runCommand` in `agent-task` (0.875) |

At `50edfcfb4` the full suite failed three tests. The new test file and the launcher's tests ran at once with
separate books of ports and took the same ones. `e97ac0506` keeps them apart. Real runs share one book.

Demos: `workshop-launch/demo.ts` and `trial-state/cli.ts demo` pass, and all six `run-contract` demos exit as
[documented](../workshop-run.md). These ran before the launcher's last change and cover its stand-in server only.

## Not shown

- **FAC-559:** the contract and its rehearsals are as before. The launcher does not write its manifest or keep
  its book of runs, and the five maintainer decisions in it are not signed off.
- **FAC-560:** hot mode was not run for real.
- **FAC-561:** no scripted model, fake services or call ledger. No account or model was connected. The browser
  check covers storage, not signing in through the page. Access was checked with a workspace collaborator.
- **FAC-562:** the launcher and trial commands have no queue or run budget, and no fixture fingerprint; those
  exist only for the synthetic process in [trial state](../trial-state.md). Peak memory and the highest safe
  number were not measured. A resource failure that shows only in the server log still counts as `setup_failed`.
- Records are kept for 14 days and logs of a failed start until someone deletes them.

## Decisions for a person

1. **Debugging port.** Trying again is a workaround. Passing `--inspector-port` through needs a change in
   `scripts/`, which is protected.
2. **File watchers.** The configurator watchers in `scripts/` take inotify instances that every program of the
   user shares, and stop with `EMFILE` when none are left. Polling there, or a higher system limit, is yours to choose.
3. **The five choices** in the [run contract](../workshop-run.md#decisions-for-the-maintainer).
