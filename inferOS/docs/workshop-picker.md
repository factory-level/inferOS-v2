# Workshop agent picker

FAC-566. A panel for choosing Codex or Claude Code, a model and a reasoning effort inside a chat. It
also has two buttons that ask for a made-up counter to be created or edited. The code is in
[`apps/workshop-picker`](../apps/workshop-picker/picker.ts).

The picker only shows choices and holds one request. It starts no agent, makes no network request and
has no field for a message or command. The host reads the request and does the work.

## Try the demo

```sh
node inferOS/apps/workshop-picker/cli.ts
```

Open the printed `127.0.0.1` address. A scripted host answers, and everything on the page is made up.
Use **Scripted host** to use up a limit, take an agent offline, withdraw a model, fail a run or change
account.

## Mount it in a Workshop chat

`pickerScript()` is one JavaScript expression whose value is `{ mount }`. It adds no global. This
driver code runs in Node with a Playwright `page` that already shows the disposable chat:

```ts
import { pickerScript } from './inferOS/apps/workshop-picker/bundle.ts'
import { acceptRequest, readHostState } from './inferOS/apps/workshop-picker/selection.ts'

const host = readHostState({ binding, catalogs }) // from your adapters
const library = await page.evaluateHandle(pickerScript())
const picker = await library.evaluateHandle(
  ({ mount }, { selector, options }) => mount(document.querySelector(selector), options),
  { selector: '#chat-panel', options: { ...host, simulated: false } },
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
```

- Choose a container that the Workshop's own code does not redraw, or the panel can disappear.
- Set `simulated: true` if any part of the binding, catalogs or answers is made up.
- Check with `acceptRequest` every time. Other scripts on the page could press the buttons or change
  what the page returns.

## What the host supplies

- **`binding`**: `origin`, `runId`, `owner`, `workspace`, `conversation` and `accountGeneration`.
  The origin must be the page's own. Use a new `accountGeneration` (text or a whole number) after every
  sign-in to either client. None of these is shown.
- **`catalogs`**: exactly one for `codex` and one for `claude`, in the shape of `Catalog` in
  [`selection.ts`](../apps/workshop-picker/selection.ts). Other fields are dropped.
- **`savedDefault`** (optional): what `savedDefault()` returned earlier. The picker stores nothing
  itself, so the host keeps it.

## What the picker offers

| Call | Result |
|---|---|
| `read()` | The waiting request or `null`. Reading twice returns the same `requestId`. |
| `claim(requestId)` | `true` once. Start work only after `true`. |
| `report(requestId, report)` | Shows `running`, `done` or `failed`, also for a chat that is not on screen. A failure is one of the codes in [`session.ts`](../apps/workshop-picker/session.ts), never provider text. |
| `update({ binding, catalogs })` | Moves to another chat, run, account or catalog. |
| `savedDefault()` | The current owner's default, or `null`. |
| `dispose()` | Removes the panel. |

## Rules it keeps

- **No substitutes.** A model, effort or agent that is no longer offered stays visible and is refused.
  The picker never chooses another.
- **Pinned runs.** A request keeps its settings. Later changes apply to the next run.
- **Withdrawn requests.** An unclaimed request is dropped if the chat, run, account or selection
  changes, or its model is no longer offered. `claim` then returns `false`.
- **Separate chats.** Each origin, owner, workspace and conversation has its own selection and run.
- **Account change.** It clears selections and ignores defaults from the earlier sign-in.
- **New session.** `startsNewSession` is `false` only if the last claimed run in this chat used the
  same client and account. A change of model alone leaves it `false`, so the adapter must decide
  whether that model can continue the thread.
- **Invalid host state.** `update` throws and the picker locks until a valid update.

## Limits

- Selections and runs live in memory. After a page reload, the host must remember which `requestId`s
  it started and wait for them before it mounts again.
- A model with no effort levels cannot be chosen, because a selection needs an effort.
- There are no stop, resume or reconnect controls. Sign-in type, time limit and spending are not part
  of the host data, so the panel says they are not reported.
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
