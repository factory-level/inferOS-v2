# Build a counter from a local Workshop chat

FAC-563 through FAC-567. The default example opens Chromium on a real local Workshop. It creates
a throwaway chat and shows a host picker in that page. The first click in the saved Gadget should
show **1**. After the edit and a reload, one click should show **2**. The final API read must
agree with the browser. Use separate disposable worktrees for the two providers.

## Try it without a subscription

Use [an installed worktree on Linux](local-development.md) with Playwright Chromium.
Run these commands at its root. Keep the run ID from startup.

```sh
node inferOS/apps/workshop-launch/cli.ts start --owner counter-demo-codex
proof=$(mktemp -d)
run_counter_demo() {
  WORKSHOP_ENVIRONMENT=development pnpm -C packages/workshop-frontend exec node --input-type=module -e "
    import { main } from '../../inferOS/apps/host-demo/main.ts'
    process.exitCode = await main(process.argv.slice(1), () => import('playwright'))
  " -- "$@"
}
run_counter_demo --client codex --model sample-codex --effort low --interrupt --out "$proof/scripted"
```

For the other worktree use owner `counter-demo-claude`, client `claude` and model `sample-claude`.
The owner label, current commit, worktree, loopback URL and healthy built run must match.
It must have started clean. The verification runs against a new local account each time.
Both scripted choices need no host client and make no provider requests.

- Add `--headed` to watch. With `--headed --manual`, choose the exact settings you passed,
  press **Create test counter** and then **Edit test counter** after the first click is verified.
  The automated version operates the same controls and, when available, changes model before starting.
- `--interrupt` drops the in-memory bridge during the first generation and reconnects it once.
  The client keeps working. It does not exercise killing the provider or recovering a lost login.
- Stop only this run with `node inferOS/apps/workshop-launch/cli.ts stop --run <runId>`.
  The launcher keeps local records on disk. Use disposable storage and retain only reviewed evidence.

## Optional live run

The explicit `--subscription` flag permits remote inference using the selected installed client.
Only run this on the account owner's machine with permission for two synthetic requests.
Check limits and optional paid usage in the provider account before running. The picker reports
unknowns. It cannot turn off an account's extra spending. It never switches to an API key,
another model, another account or Ollama. No separate SDK or new installation is needed.

In the shell with the matching Workshop and the function above, replace the example model and
effort with a supported selection on that account. Use a new output folder.

```sh
# In the Codex worktree
run_counter_demo --client codex --model gpt-6.3-astra --effort low --subscription --interrupt --out "$proof/codex"
# In the Claude Code worktree
run_counter_demo --client claude --model sonnet --effort low --subscription --out "$proof/claude"
```

On the host, check Codex with `codex login status` and Claude Code with `claude auth status`.
Keep any account details private. Check the usage and billing settings for the corresponding
ChatGPT or Claude plan directly. Missing sign-in, a known plan limit or a different reported
model stops the run. Resolve it in the official client. A catalog entry alone proves no turn.

## Who can do what

1. Chromium opens only the intended local origin in a fresh profile. The [picker](workshop-picker.md)
   is mounted in that chat by the local driver. It is absent from the shipped frontend. The picker
   has no command endpoint. The host checks every claimed request against the approved selection.
2. The [bridge](host-bridge.md) uses an in-process transport. Only the local driver can start the
   official clients. Each runs in an empty temporary directory with host tools disabled. Neither
   receives the checkout, a transcript or the synthetic password. The client keeps its own login.
3. The model can propose a title, button label, color and increment. A schema rejects other output.
   The counter adapter renders fixed source and calls the existing Workshop CLI as the fresh user.
   Each turn permits one change in the sole chat. No external Gatekeeper is needed. The Workshop
   decides whether that user can submit and accept the change.
4. The first verification opens the saved Gadget in a new tab because the chat can keep an empty
   preview. The second loads it again and reloads. An independent read of the commit log and stored
   files checks the head. A replay must return the same answer. A local grant is then revoked.
   A further write must be refused and the stored head must stay unchanged.

## Read the result

`plan.json` pins the choice, run, revision and limits before the first turn. `result.json`
lists timings, which client reported the model, click results and API receipts. Codex reports the
model on thread creation. Claude Code also reports it in assistant messages. Neither observation
measures billing. A simulated result is marked `scripted`. Treat a missing result as incomplete.

Each stored revision has its own proof, written as soon as its API read agrees.

| File | Proves |
|---|---|
| `saved-create.json` | The first counter is stored as one new revision |
| `saved-edit.json` | The edit is stored as one more revision |
| `saved-reload.json` | After the browser reloaded, the API still holds that edit and the page shows it |

If a later step fails, the files already written stand. `failure.json` lists them under `verified`, and
`finalRead` stays `unverified` until the last one exists. Only `result.json` also covers the refusal.

Exit 0 means both turns, clicks, reads, replay and refusal passed. Exit 1 means the observed result
disagreed. Exit 2 means the driver could not establish an answer. See `failure.json` when present.
Do not retry an interrupted save in the same workspace. First inspect the recorded head.
The output contains screenshots and recordings of the synthetic chat and counter. Review them
before sharing. Keep raw client streams, browser storage, account details and private logs local.

## Reproduce a slow final read

A read of the Gadget list has 8 seconds, counted from before the CLI connects and signs in.
It ends as soon as the list is complete. To see why
3 was too few, run this with the `counter-demo-codex` Workshop from above. It holds back each API connection
in a small loopback proxy. The browser is not slowed, and nothing is sent to a provider.

```sh
WORKSHOP_ENVIRONMENT=development pnpm -C packages/workshop-frontend exec node --input-type=module -e "import { main } from '../../inferOS/apps/host-demo/slow-read.ts'; process.exitCode = await main(process.argv.slice(1), () => import('playwright'))" -- "$proof/slow"
```

Expect exit 0 and three lines. With a 4 second delay, a 3 second read fails, an 8 second read passes and
the whole demo passes. With a 12 second delay after the edit, the demo is incomplete: both saves stand and the
final read is unverified.

For the deterministic tests run
`pnpm --filter @inferos/core test:run apps/host-demo apps/host-bridge apps/workshop-counter apps/workshop-picker infra/host-clients`.
Use the scripted bridge examples for cancellation, mid-turn loss of access and missing clients.
