# Launch one Workshop per worktree

FAC-560. Start, check and stop the Workshop that belongs to a Git worktree, without
choosing ports or editing shared settings. It runs upstream's own scripts.

Run these from the worktree root. For the account commands only, set `CFOS_API_PASSWORD` to
a new throwaway password of at least eight characters in your shell.

```sh
node inferOS/apps/workshop-launch/cli.ts start     # returns once it is ready
node inferOS/apps/workshop-launch/cli.ts status
node inferOS/apps/workshop-launch/cli.ts list      # every worktree's
node inferOS/apps/workshop-launch/cli.ts run -- pnpm cf-os api create-account dev
node inferOS/apps/workshop-launch/cli.ts run -- pnpm cf-os api --username dev whoami
node inferOS/apps/workshop-launch/cli.ts stop
```

Use `run --` for `pnpm cf-os api`. It sets `CFOS_API_URL` to this worktree's instance, and
runs nothing if that instance is unhealthy, still starting or on a different revision. Without it, `cf-os` falls back to port 8787.

To see the lifecycle in about 20 seconds, with a small stand-in for the server:

```sh
node inferOS/apps/workshop-launch/demo.ts
```

## Before you start

- **Linux.** The launcher reads `/proc` to tell its own processes from others. It refuses
  to run elsewhere.
- **Installed dependencies.** See [local development](local-development.md). Startup
  rechecks them with the lockfile frozen.
- **Vite+ caching must work.** Some client sandboxes block it, and then the build fails.

On Linux each extra Workshop can consume more file watchers. If a background watcher reports
`EMFILE`, inspect the server logs as well as the health result. A server can answer requests
even while its hot reload is degraded. For a built run, start it with
`INFEROS_WORKSHOP_POLLING=1 node inferOS/apps/workshop-launch/cli.ts start` to ask Chokidar to
check files every three seconds instead. This trades extra file reads for fewer inotify instances.
It leaves the system limits and other worktrees unchanged. Stop the old run before changing modes.
The Gatekeeper configurator watchers in `scripts/` do not use Chokidar, so this does not cover them.

## Options

| Option | For | Meaning |
| --- | --- | --- |
| `--hot` | `start` | Hot reload: Vite serves the page on one port and the backend uses another. Without it, `run-local` serves a built page |
| `--port <n>` | `start` | Use this port for the page. Fails if it is taken |
| `--owner <name>` | `start` | Who it is for. A label, not a permission. Default: your user name |
| `--timeout <s>` | `start` | Give up after this long. Default: 900 |
| `--run <id>` | `stop` | Stop only if this is the worktree's run |
| `--forget` | `stop` | Drop the record of a run from a container or sandbox that is gone |
| `--worktree <path>` | all | Use another worktree |
| `--json` | all but `run` | Machine-readable output |
| `--redact` | all but `run` | Hide paths and owners. Error messages are not redacted |

Exit codes: **0** done, **1** refused, failed to start or not healthy, **2** could not run.
`run` passes on the exit code of its command.

## JSON

`start`, `status` and each entry of `list` have the same fields. `start` adds `reused`.
`status` prints `null` when there is no run, and `stop` prints `{"stopped": "<runId>"}`.

| Field | Meaning |
| --- | --- |
| `runId`, `worktreeId`, `worktree`, `owner` | Which run, where and whose |
| `candidateCommit` | The commit checked out when it started |
| `clean` | `false` if uncommitted or untracked files were there too, so the commit is not the whole story |
| `current` | `false` once the worktree has moved to another commit |
| `url`, `apiUrl`, `ports` | The page, the backend, and their ports (`workshop`, `backend`) |
| `health`, `reason` | `starting`, `healthy`, `unhealthy`, `exited` or `unknown`, and why |
| `mode`, `startedAt`, `readyAt`, `logs` | How and when it started, and its log folder |

## What it guarantees

- **Ports.** A claim on a worktree and its ports is one SQLite transaction, shared by all
  your worktrees. Ports come from 8800 to 8999, never 8787 or 3000. One that another
  program holds is skipped.
- **The right instance.** `healthy` means that only this run's processes listen on its
  ports, only on loopback, and that the page, the API and the API's WebSocket all answer.
  The API check is a real read, `getServerConfig()`, which needs no account.
- **Separate settings.** Each server gets its own public origin, backend address and
  `CFOS_API_URL`, and its own Wrangler registry, so Workers with the same name never find
  each other. Other variables in your shell, such as API keys, are not passed on.
- **Repeated start.** You get the run that is already there. If it has another commit,
  mode or port, `start` refuses and asks you to stop it first.
- **Failed start.** A failed build, timeout, Ctrl-C, changed lockfile or new commit stops
  everything that was started and frees the ports. The logs stay.
- **Stop.** Only processes in the run's own sessions, and their children, are signalled.
  A process number that now belongs to something else is never signalled.

State is in `~/.local/state/inferos/workshop-launch`. Set `INFEROS_WORKSHOP_STATE` to an
absolute path to move it. `stop` deletes a run's logs, but not the Workshop's data, which
stays in the worktree's `packages/*/.wrangler/state`.

## Limits

- Upstream's dev server also loads a `.dev.vars` in the worktree root. The launcher never
  reads that file, and its own addresses win over it.
- A browser keeps cookies per host, not per port, so the `cfos-ui` cookie is shared by all
  local instances. Sign-in is not: it is kept per port.
- Wrangler picks its own debugging port, up to a minute before it uses it, so servers started
  together can collide. `start` notices this and starts its server again, up to three tries
  in all. Setting the port instead needs an option in upstream's `scripts/`.
- A worktree started in one sandbox shows as `unknown` in another.
- If `start` itself is killed with SIGKILL, its server may live on. `stop` ends it.
