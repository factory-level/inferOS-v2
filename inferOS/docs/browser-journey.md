# Draft browser journey

FAC-542 uses [a small draft page](../apps/draft-screen/index.html), a loopback HTTP server and
a disposable SQLite file. Both accounts and all text are synthetic. The owner chose this standalone
fixture on 2026-12-31. Workshop sign-in, frames, Gadgets and Gatekeepers remain outside its scope.
The live contractor demo belongs to FAC-515.

## What runs here

From the repository root with dependencies installed, run the focused tests.

```sh
pnpm --filter @inferos/core test:run apps/draft-screen --reporter=verbose
```

The [server tests](../apps/draft-screen/server.test.ts) exercise local HTTP and count committed draft
writes with triggers on a disposable database and a second SQLite connection. The
[controller tests](../apps/draft-screen/client.test.ts) use simulated controls and replies. They
check attempted focus changes, retry keys, late responses and recovery. Actual keyboard navigation,
accessible names as announced by a browser, screenshots and failure recordings need a separate
Playwright run. This directory contains no Playwright driver or required browser job.

## Start the fixture from a browser driver

Use [`startDraftScreen`](../apps/draft-screen/server.ts) under Node 24.19.0. Supply fresh paths
for the database and the [decision trace](decision-trace.md). The driver supplies a synchronous
`toJavaScript(path, source)` transform. It must return browser ES modules, removing TypeScript types
and preserving the relative `.ts` imports. The page loads only `draft-screen/client.ts` and
`draft-fixture/editor.ts`.

```ts
import { startDraftScreen } from './inferOS/apps/draft-screen/server.ts'

const screen = await startDraftScreen({ database, trace, toJavaScript })
try {
  await page.goto(screen.url)
  await page.getByRole('status').filter({ hasText: 'New draft.' }).waitFor()
  // Drive the controls below with the keyboard.
} finally {
  await screen.close()
}
```

Use `screen.url` or `?as=ada` for Ada. Append `?as=ben` for Ben. Each account can load a draft.
Initially only Ada can save. This follows the [draft permission contract](save-draft.md).
Both clients should start a fresh fixture and run the same steps.

The first Ada page served against an empty database receives `op-42` for its first save attempt.
Navigate to that page directly so a preliminary HTTP request does not consume the reservation.
Start on Site notes (D-17). Later operations, tabs, browser reloads and servers reopened on a used
database get fresh UUIDs. Retrying unchanged text after a lost answer or denial reuses the original
key. Changing text starts a new operation.

## Feature map

Match the role and exact accessible name. Fail the run if a required control is missing or ambiguous.
Use Tab or Shift+Tab to move, arrow keys to select a draft and Enter or Space to activate a button.
Read the single `status` and `alert` regions. Only one should contain a message at a time.

| Control | Operation | Expected state and keyboard focus |
|---|---|---|
| Combobox **Draft** | `draft.load` | Choose **Site notes** (D-17) or **Visit plan** (D-18). Keep focus on Draft. Show `New draft.` or `Opened. Revision N.` |
| Textboxes **Title** and **Body** | Edit locally | Show `Not saved yet.` and retain focus in the edited field. No write. |
| Button **Save** | `draft.save` | Show `Saving…` and then `Saved.` for success. Keep focus on Save. One new revision. |
| Button **Try again** | `draft.save` | After a lost answer or denial this button appears and takes focus. A successful retry moves focus to Save and hides the button. An already committed save creates no second revision. |
| Button **Reload draft** | `draft.load` | Refresh fields and revision, keep focus on Reload draft and clear the alert. No write. |

| Error | Alert | Recovery |
|---|---|---|
| Lost or malformed save answer | No answer. Your draft may or may not be saved. Try again. | Focus Try again. Retry unchanged text. |
| Save denied | You may not save this draft. Your text is still here. | Focus Try again. Restore permission before retrying. |
| Stale revision or changed operation | This draft changed elsewhere. Reload it to see the latest. | Focus Reload draft. Reload and reapply the edit. |
| Blank title | This draft needs a title of up to 200 characters. | Focus Title and correct the text. |
| Failed or malformed load | This draft could not be opened. Reload it to try again. | Focus Reload draft. Keep fields read-only and Save disabled until a successful load. |

## Exercise and observe

1. Open Ada's page, edit D-17 and call `screen.loseNextAnswer()` before saving. This drops the
   answer after the write. Verify one request, one new revision and one write.
2. Call `screen.allow('ada', 'D-17', false)` and retry. Check the denial, retained text and unchanged
   storage. Restore access with `true` and retry again. The first receipt must be replayed.
3. Reload in the browser and compare the stored title, body and revision. Use
   `screen.saveElsewhere(input)` with a new key and the observed revision to create a stale edit.
   Saving from the page should prompt a reload. Check the blank-title and Ben refusals too.
4. Call `const release = screen.holdNextLoad('D-18')`. Switch to D-18 and wait for its request.
   Switch back to D-17 before calling `release()`. The late reply must leave the current text,
   revision and focus alone. For a negative control, deliberately misbind one control in an isolated
   browser run. Verify that the expected step fails, then repeat without the change.

Count incoming save attempts with `screen.saveRequests()`. It excludes `saveElsewhere`. Check
`drafts` and `draft_operations` independently through a second SQLite connection. To observe every
actual write, install a counting trigger on the disposable database before the first save. Check
the trace's committed effects against that observer. Request counts alone cannot distinguish
a retry from a second write.

## Evidence and sign-off

Record the revision and working-tree state, client, browser build, exact rerun command, elapsed
time, expected and observed states, storage checks and any planted fault. Keep a screenshot of the
refused save for human review. Capture a short sanitized video or trace on failure. Use made-up text
and omit private paths, headers, raw request bodies and credentials.

A mismatch in control, visible state, focus, request count, stored result, write count or trace
blocks sign-off. Missing browser evidence leaves the journey incomplete. A person reviews the
screenshot, browser version and timing. The focused tests alone cannot establish a two-client run.

## Handoff to Locations

When a Locations screen exists, extend the feature map and decision trace for its operations.

| Feature | Must show | Stored |
|---|---|---|
| `place.select-pin` | A chosen place by its label, also reachable without a map | No write |
| `visit.simulate-arrival` | One arrival after a lost answer and retry | One write |
| `grant.revoke` | The next read and write refused, with previously readable data cleared | One revocation write and none after it |

Use made-up places and keep coordinates out of evidence. Exercise a late answer for a previous pin,
a duplicate arrival on retry and a read that still works after revocation as negative controls.
