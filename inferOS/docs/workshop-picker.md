# Workshop agent picker

FAC-566. A panel for choosing Codex or Claude Code, a model and a reasoning effort inside a chat. It
also has two buttons that ask for a made-up counter to be created or edited, and controls to stop, resume
and reconnect. The code is in
[`apps/workshop-picker`](../apps/workshop-picker/picker.ts).

The picker only shows choices and holds what was pressed. It starts and stops no agent, makes no network
request and has no field for a message or command. The host reads each press and does the work.

## Try the demo

```sh
node inferOS/apps/workshop-picker/cli.ts
```

Open the printed `127.0.0.1` address. A scripted host answers, and everything on the page is made up.
Use **Scripted host** to use up a limit, take an agent offline, withdraw a model, lose the host, fail a run,
ignore Stop or change account. Only its Codex can resume a stopped run.

## Mount it in a Workshop chat

`pickerScript()` is one JavaScript expression whose value is `{ mount }`. It adds no global. This
driver code runs in Node with a Playwright `page` that already shows the disposable chat:

```ts
import { pickerScript } from './inferOS/apps/workshop-picker/bundle.ts'
import { acceptControl, acceptRequest, readHostState } from './inferOS/apps/workshop-picker/selection.ts'

const host = readHostState({ binding, catalogs }) // from your adapters
const library = await page.evaluateHandle(pickerScript())
const picker = await library.evaluateHandle(
  ({ mount }, { selector, options }) => mount(document.querySelector(selector), options),
  { selector: '#chat-panel', options: { ...host, simulated: false, limits: { maxTurns: 2, timeoutMs: 90_000 } } },
)

// Repeat until there is a request.
const waiting = await picker.evaluate((p) => p.read())
if (waiting !== null) {
  const { requestId, selection, action, startsNewSession } = acceptRequest(waiting, host)
  if (await picker.evaluate((p, id) => p.claim(id), requestId)) {
    // Start the run here: selection is { client, model, effort } and action is 'create' or 'edit'.
    await picker.evaluate((p, { id, report }) => p.report(id, report),
      { id: requestId, report: { state: 'done', resolved: 'the-model-the-client-reported' } })
  }
}

// In the same loop, and also while a run is going:
const pressed = await picker.evaluate((p) => p.readControl())
if (pressed !== null) {
  const { requestId, action } = acceptControl(pressed)
  // Act here, then answer as the table below says.
}
```

- Choose a container that the Workshop's own code does not redraw, or the panel can disappear.
- Set `simulated: true` if any part of the binding, catalogs or answers is made up.
- Read controls while a run is going. A loop that waits for the run to end never sees **Stop run**.
- Check with `acceptRequest` and `acceptControl` every time. Other scripts on the page could press the buttons or change
  what the page returns.

## What the host supplies

- **`binding`**: `origin`, `runId`, `owner`, `workspace`, `conversation` and `accountGeneration`.
  The origin must be the page's own. Use a new `accountGeneration` (text or a whole number) after every
  sign-in to either client. None of these is shown.
- **`catalogs`**: exactly one for `codex` and one for `claude`, in the shape of `Catalog` in
  [`selection.ts`](../apps/workshop-picker/selection.ts). Other fields are dropped.
- **`simulated`**: `false` shows "Live mode, subscription sign-in only", and "Subscription" for an
  available client. The picker cannot check that, so mark a client `available` only after its adapter has
  confirmed a subscription sign-in, and refuse API keys in the host.
- **`limits`** (optional): `{ maxTurns, timeoutMs }`, whole numbers above 0. They are shown as budgets, and
  the host must enforce them. Left out, the panel says "Not reported".
- **`savedDefault`** (optional): what `savedDefault()` returned earlier. The picker stores nothing
  itself, so the host keeps it.

## What the picker offers

| Call | Result |
|---|---|
| `read()` | The waiting request or `null`. Reading twice returns the same `requestId`. |
| `claim(requestId)` | `true` once. Start work only after `true`. |
| `readControl()` | The next press as `{ requestId, action }`, or `null`. Each press is returned once. |
| `report(requestId, report)` | Shows `running`, `done` or `failed`, also for a chat that is not on screen. A failure is one of the codes in [`session.ts`](../apps/workshop-picker/session.ts), never provider text. |
| `update({ binding, catalogs })` | Moves to another chat, run, account or catalog. |
| `savedDefault()` | The current owner's default, or `null`. |
| `dispose()` | Removes the panel. |

## Answer a control

Until it is answered, the panel keeps saying "Stopping", "Resuming" or "Reconnecting".

| `action` | `requestId` | It worked | It did not |
|---|---|---|---|
| `stop` | the run's | `report` `{ state: 'failed', code: 'stopped' }` | `report` `{ state: 'running', stopFailed: true }` |
| `resume` | the run's | `report` `running`, then the result | `report` `failed` with a code |
| `reconnect` | its own | a valid `update`, or `report` `done` | an `update` that throws, or `report` `failed` with a code |

- **Resume** appears only after `{ state: 'failed', code, resumable: true }`, and only while the same
  settings, run and account are in use. Send `resumable` only if the client can continue that session.
- **Resume** gives back the run's first `requestId`. Do not `claim` it again or repeat finished work.
- **Reconnect** must attach to a run in progress, not start it again. The panel keeps showing that run.
- A plain `running` report does not answer a stop, because it may have been sent before the stop arrived.

## Rules it keeps

- **No substitutes.** A model, effort or agent that is no longer offered stays visible and is refused.
  The picker never chooses another.
- **Pinned runs.** A request keeps its settings. Later changes apply to the next run.
- **Withdrawn requests.** An unclaimed request is dropped if the chat, run, account or selection
  changes, or its model is no longer offered. `claim` then returns `false`.
- **Stops get through.** A stop is handed over even after a change of chat or an invalid update. Stopping an
  unclaimed request cancels it in the page, so the host sees nothing.
- **Separate chats.** Each origin, owner, workspace and conversation has its own selection and run.
- **Account change.** It clears selections and ignores defaults from the earlier sign-in.
- **New session.** `startsNewSession` is `false` only if the last claimed run in this chat used the
  same client, model, effort and account. The panel warns when a change will start a new session.
- **Invalid host state.** `update` throws and the picker locks until a valid update.

## Limits

- Selections and runs live in memory. After a page reload, the host must remember which `requestId`s
  it started and wait for them before it mounts again.
- A model with no effort levels cannot be chosen, because a selection needs an effort.
- Nothing times out a control that the host never answers.
- While the picker is locked only **Reconnect agents** works, so reconnect before stopping a run.
- Turns used, time used and spending are not part of the host data. Paid extra usage is always "Unknown".
- Ollama is not offered here. That is FAC-508.

## Test it

```sh
pnpm --filter @inferos/core test:run apps/workshop-picker
```

These use a stand-in for the page. Keyboard order, focus and accessible names need the
[browser journey](../apps/workshop-picker/journey.ts), which no CI job runs. It borrows the Workshop
frontend's Playwright and saves screenshots in the folder you name:

```sh
mkdir -p /tmp/picker && node --input-type=module -e "
import { createRequire } from 'node:module'
import { runJourney } from './inferOS/apps/workshop-picker/journey.ts'
const { chromium } = createRequire(process.cwd() + '/packages/workshop-frontend/package.json')('playwright')
const browser = await chromium.launch()
try { console.log((await runJourney(await browser.newPage(), '/tmp/picker')).join('\n')) } finally { await browser.close() }
"
```
