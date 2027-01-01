# Workshop browser journey

FAC-568 drives the running Workshop in Playwright Chromium and checks what was stored through the
[Workshop CLI](../../packages/api-cli/README.md). The [draft journey](browser-journey.md) stays the
fast control case. Everything here is synthetic.

## Try a real save

Start from a clean, installed disposable Linux worktree with Node 24.19.0 and
[Playwright Chromium](local-development.md). Start a built Workshop once.

```sh
node inferOS/apps/workshop-launch/cli.ts start --owner journey-demo --json
```

Run this command to reproduce the broken button on the running Workshop.

```sh
pnpm -C packages/workshop-frontend exec node --input-type=module -e "import { main } from '../../inferOS/apps/workshop-journey/main.ts'; process.exitCode = await main(process.argv.slice(1), () => import('playwright'))" demo --fault accept-unbound
```

The expected failure is exit 1 at **accept once**. The Workshop CLI should still read **Site visits**
as 10 and find zero new revisions. The button is disconnected only in this browser. For the healthy
control, repeat the command without `--fault accept-unbound`. Expect 11 after reload and one new
revision. The terminal shows the folder containing the recording and API results.

Each `demo` uses a fresh alphanumeric user, a random password held in memory, a new workspace and a
separate browser profile. It requires a healthy Workshop that started clean with the owner above,
on the current commit of this worktree. It never chooses a model. Stop the server with
`node inferOS/apps/workshop-launch/cli.ts stop --run <runId>` using the ID from startup. This leaves
the sample accounts in that worktree's local state. Use disposable worktrees for repeatable trials.

The separate `self-check` uses stand-in pages. For an independent second instance follow the
manual steps below.

## Run with your own manifests

You need Node 24.19.0, installed dependencies and Playwright's Chromium from
[local development](local-development.md), plus one disposable instance per worktree.

1. Start the instance from the worktree under test, on its own port:

   ```sh
   pnpm run-local --port 8790
   ```

2. In another terminal, make the synthetic user and an empty workspace. The password is a throwaway
   of 8 characters or more. `new-workspace` prints the workspace id on stderr.

   ```sh
   export CFOS_API_URL=http://localhost:8790 CFOS_API_PASSWORD=local-only-password
   pnpm cf-os api create-account journeydemo
   pnpm cf-os api --username journeydemo new-workspace get-metadata
   ```

3. Copy the **22-character urlId** from the returned metadata. This short ID opens the workspace in
   the browser, even before the workspace appears in the list. Write the manifest outside the repository.

   ```json
   {
     "runId": "fac-568-1",
     "worktreeId": "healthy",
     "owner": "journeydemo",
     "workspace": "<urlId>",
     "url": "http://localhost:8790",
     "candidateCommit": "<the worktree's full commit SHA>"
   }
   ```

4. Put the pinned fixture into the workspace:

   ```sh
   node inferOS/apps/workshop-journey/cli.ts seed /tmp/healthy.json
   ```

5. Drive it, from the repository root:

   ```sh
   pnpm -C packages/workshop-frontend exec node --input-type=module -e "import { main } from '../../inferOS/apps/workshop-journey/main.ts'; process.exitCode = await main(process.argv.slice(1), () => import('playwright'))" run /tmp/healthy.json
   ```

Each run changes the fixture, so seed a new workspace before the next one. Relative paths start at the
repository root.

The command supplies Playwright from the frontend package that already uses it.

| Argument | Effect |
|---|---|
| `--control <manifest>` | Also reads a second seeded instance before and after. It must not change. Both use the same password variable. |
| `--fault accept-unbound` | Breaks the Accept changes button in this browser only. |
| `--headed` | Shows the browser. |
| `--out <folder>` | A new or empty evidence folder. Default: a new temporary one. |

With `self-check` in place of `run <manifest>`, the same command tests the driver against small stand-in
pages and needs no instance. Its results say `stand-in` and are not journey evidence.

| Exit | Means |
|---|---|
| 0 | Every step passed and the stored state matches. |
| 1 | The Workshop did something else, the second instance changed, or the page tried to reach another origin. |
| 2 | No verdict: a missing or unusable manifest, password, fixture, browser or CLI answer, or a planted fault that went unnoticed. |

## Feature map

[`feature-map.ts`](../apps/workshop-journey/feature-map.ts) is the versioned map: each control by role
and accessible name or visible text, each journey's expected state, allowed effects and API
observations, and the pinned fixture. Change its version with its content.

| Journey | Input | Stored result checked through the API |
|---|---|---|
| `sign-in` | A wrong password, then the right one, then first-time setup if due | None beyond the CLI signing in as the same user |
| `workspace` | First message with Enter; rename with the keyboard | One new workspace, its title and message |
| `chat` | Second message with the pointer | Two messages by one person, none by an agent |
| `gadget` | Edit `client.js` in the Code tab, Accept changes once, reload | One new revision on the old head, with exactly the expected file |
| `recovery` | Lose and regain the connection; leave a bad link | Same head and revision count |

Two limits of the current UI show up here. The workspace title box has no accessible name, so the driver
requires only that focus moves into it. The Code tab's editor is the only unnamed `textbox` on
the page, so a second one would stop the run.

Every message uses **No agent**, and results record `"agent": "none"`. A scripted or live model needs
its own journey and label.

To add a journey, such as one for Locations, add its controls and entry to the map and a function to
[`journeys.ts`](../apps/workshop-journey/journeys.ts).

## Show a failure and the recovery

The single command that reproduces a failure, on a freshly seeded workspace, is the `run` command with
`--fault accept-unbound` added. The button looks right and does nothing. Expect exit 1 at `gadget: accept
once`, `writes: 0` and `"faultNoticed": true`. Then seed another workspace and run without
the fault for the recovery.

For a faulty worktree, plant the defect there, start it on a second port and give it its own manifest.
Run it without `--fault`, with the healthy instance as `--control`.

## Check the stored state yourself

```sh
node inferOS/apps/workshop-journey/cli.ts observe /tmp/healthy.json
```

This prints the fixture's head, revisions and which pinned value it holds, without a browser. Other observers
implement `Observer` in [`observer.ts`](../apps/workshop-journey/observer.ts), which only reads. The CLI
signs in separately from the browser.

## Evidence and privacy

`plan.json` is written before the browser opens and pins the map, fixture, expected result and fault with a
digest. `result.json` has the attempt, manifest, browser version, start and end, timings, steps, before and after
values, write count and second instance. `journey.webm`, one screenshot per journey and `failure.png`
go beside them.

- `candidateCommit` is the manifest's claim. The Workshop does not report its commit. `demo` asks the launcher
  before and after the run and then records `"build": "launched"`. With `run` it stays `claimed`, so check that
  the instance was started from that commit.
- [Repair evidence](repair-evidence.md#use-a-real-browser-run) turns these results into a verification receipt.
- The password comes from the environment and goes to the sign-in form and the CLI. It is never
  printed or stored. Recording starts after sign-in, and a failed sign-in leaves no picture.
- There is no Playwright trace, because one holds tokens and request bodies. The step log replaces it, without
  the browser's or the CLI's own error text.
- The browser can reach only the manifest's origin. The URL must be `http://` on a loopback
  host with a port.

Look through the pictures and the recording before you share them.
