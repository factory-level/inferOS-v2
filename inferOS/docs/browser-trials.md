# Browser trials on a Workshop

FAC-569 and FAC-570. [`apps/browser-trials`](../apps/browser-trials/main.ts) runs five roles in Chromium on
a running Workshop, then reduces a failure to a short case that anyone can replay. It uses the pinned
fixture and controls of the [Workshop journey](workshop-journey.md): Site visits goes from 10 to 11, Accept
changes is used once, the page reloads, and the API must show exactly one new revision. The
[simulated trials](trial-replay.md) are a separate, faster control.

Nothing here starts a Workshop, calls a model or repairs anything. Both paths share
[`runner.ts`](../apps/trial-replay/runner.ts) for limits, workers and records, and
[`proof.ts`](../apps/trial-replay/proof.ts) for shortening, proving and freezing.

## Try it on your own Workshop

Start the [journey's disposable Workshop](workshop-journey.md#try-a-real-save) from a clean worktree, then run
from the repository root. The long command passes Playwright in, as it does for the journey.

```sh
node inferOS/apps/workshop-launch/cli.ts start --owner journey-demo --json
trials() { pnpm -C packages/workshop-frontend exec node --input-type=module -e "import { main } from '../../inferOS/apps/browser-trials/main.ts'; process.exitCode = await main(process.argv.slice(1), () => import('playwright'))" "$@"; }

trials self-check     # stand-in pages, no Workshop: tests the driver only
trials run --fresh    # the healthy build: expect exit 0
trials run --fresh --fault accept-unbound --cancel recovery --out /tmp/trials    # expect exit 1 and a case
trials replay /tmp/trials/case.json --digest <digest> --fresh --fault accept-unbound    # expect exit 0
trials compare /tmp/trials/case.json --digest <digest> --fresh --revision <commit>
```

`--fresh` makes a new synthetic user, password, workspace and fixture for every browser session. They stay in
that worktree's local state. Candidate and base are then the same Workshop, so only the planted fault tells them
apart.

## Compare two revisions

Use `--attempts <folder>` in place of `--fresh`. Follow steps 1 to 4 of the
[Workshop journey](workshop-journey.md#run-with-your-own-manifests) for each attempt, and put the manifests in two
folders:

```text
/tmp/attempts/candidate/1.json, 2.json, …   the revision under test
/tmp/attempts/base/1.json, …                the known-good revision
```

- `run` takes 5 from `candidate`, then up to one for each shortening it tries, and 2 more for the proof.
  Twelve are enough for the default seeds. It takes 1 from `base`.
- `replay` takes 2 and 1. `compare` takes 1 from `candidate`.
- Use new manifests for each command. A used workspace is refused, because it no longer holds the old value.
- All manifests share the password in `CFOS_API_PASSWORD`. If they share an owner, sign in once by hand
  first, so that parallel trials do not meet the first-time setup.

| Argument of `run` | Effect |
|---|---|
| `--fault accept-unbound` | **Simulated control.** Breaks Accept changes in the candidate's browsers, never in the base's |
| `--cancel <role>` | Cancels that role at its first action, to show that the others carry on |
| `--reduce <role>` | Whose failure to reduce. Default: `explorer`, or the first that failed |
| `--workers <1-5>`, `--seed <n>` | Browsers open at once, default 2. First seed, default 1 |
| `--case-id`, `--slack-thread` | Reference of the report. The thread is `channel:timestamp`, never its text |
| `--out`, `--headed` | A new or empty evidence folder. Show the browsers |

| Exit | `run` | `replay` and `compare` |
|---|---|---|
| 0 | Every trial completed without a finding | Reproduced as frozen; the repair passed |
| 1 | A trial failed, so also with a planted fault | Not reproduced; still fails |
| 2 | No verdict | No verdict |

## Roles and rules

| Role | What its script does |
|---|---|
| `directed` | Edit, accept, reload |
| `explorer` | Two detours that depend on the seed, then edit, accept with the keyboard, reload |
| `randomized` | Up to four random actions, then edit, accept, reload |
| `recovery` | Lose the connection; accept and lose it again at once; reload; accept if still offered; reload |
| `regression` | A bad link and the workspace list, then the sequence that once failed, then the list again |

After each reload the page is compared with the API, which is read in a session of its own. One accept
must give one revision. An accept whose answer was lost may give none or one. Without an accept there is none.

Each trial has its own Chromium, workspace, seed, action limit (12) and time limit (5 minutes).
`isolated` in the report says whether its stored state was still the same after all the others had ended.

| Ending | Meaning |
|---|---|
| `completed`, `nothing_checked` | Every check held; there was no reason to check, which is not a pass |
| `failed` | A rule broke. Unconfirmed until it is reduced |
| `unconfirmed` | The page did not get where it should, or tried to reach another origin |
| `budget_stop`, `cancelled` | Stopped early |
| `mismatch` | Another build answered than in the first trial or the case |
| `infrastructure_error` | A missing manifest, browser, fixture or API answer |

## The case

Steps are left out while the failure stays exactly the same. The short sequence then has to fail twice on
the candidate and is run once on the base. `regression` means that the base passed and `failing_base` that it
fails alike. Otherwise there is no case: `intermittent`, `not_reproduced`, `control_differs`, `same_build` or
`unavailable`. `minimal: false` means that the manifests ran out first.

`case.json` holds the builds, fixture, browser version, seed, both sequences, and the expected and actual
values. Keep the printed **digest** apart from it: a case that was changed in any way is refused. A case with a
planted fault replays only if `--fault` is given again.

The evidence has no pictures, traces, headers, passwords or error texts of the browser.

## Use it as a library

```ts
import { startTrials } from './inferOS/apps/browser-trials/trials.ts'
import { reduceTrial, replayCase } from './inferOS/apps/browser-trials/reduce.ts'
import { workshopDriver } from './inferOS/apps/browser-trials/driver.ts'

const driver = workshopDriver(() => import('playwright'))
// Called once per browser session. Return a new login and a newly seeded workspace every time.
const provision = async ({ runId, build }) => ({ manifest, password, observer, release })
const report = await startTrials({ info, surface: 'workshop', provision, driver, fault: 'accept-unbound' }).done
const trial = report.trials.find(({ ending }) => ending.status === 'failed')
const reduction = await reduceTrial({ report, trial, provision, driver, maxShrinkRuns: 20 })
if (reduction.status === 'frozen') await replayCase(reduction.case, { provision, driver })
```

- `info` is `{ caseId, linearId, slackThread, agentUnderTest }`. `build` is `candidate` or `base`.
- `freshPool(instance).provision` in [`attempts.ts`](../apps/browser-trials/attempts.ts) is what `--fresh` uses.
- `startTrials` also returns `cancel(role)`, which stops one role.
- Pass `explorer: { planner, next }` to let a model choose the explorer's actions. Its client, model and effort
  are recorded, and its answers are validated. Replays never ask it.

## Not covered

- Refusal after a revocation and a server restart. The journey has no control for either.
- `commit` is the manifest's claim. The driver fingerprints only the served frontend, so a changed
  backend under the same commit goes unnoticed.
- `compare` keeps no history. Only the library's `objectionsTo` refuses a result that was used before.
- No model planner is included, and nothing reads Slack or checks who approved the manifests.
- Budgets limit actions, time and browsers. Nothing measures memory or subscription use.
