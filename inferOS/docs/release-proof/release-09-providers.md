# M0.2 host providers and picker: local proof

FAC-563, FAC-564, FAC-565 and FAC-566. Scope: the host bridge, the two provider adapters and the picker.
The counter demonstration and saved-revision checks belong to another workstream and were not changed.

**Every result here is scripted. No provider was called, and no record of a real provider turn was found.**
The live evidence that FAC-564 and FAC-565 ask for is still missing.

## Revisions

| Revision | What it is |
|---|---|
| `a36cc1eba953c4adcef05ab64a0ddadbf7bca80c` | the base, from `m02-copper` |
| `5424f280ae65c35f13ae77ac1e76a600f6524a5c` | the code and tests proved below |
| the commit that adds this file | this file only |

Node 24.19.0, pnpm 11.17.0, Linux. Dependencies came from the local cache with the frozen lockfile.

## What changed

- **Tests for the real adapters.** `codex.ts` and `claude.ts` start the clients, and had no tests of their own.
  [Stand-in programs](../../infra/host-clients/client-double-program.ts) now run as real child processes, and
  [42 tests](../../infra/host-clients/adapters.test.ts) use them.
- **One trace from end to end.** [9 tests](../../apps/host-bridge/provider-trace.test.ts) follow a request from the
  picker, through the host's check, the adapter, the bridge and the client's process, to its receipt.
- **A defect fixed.** A client that is not installed is now reported as `unavailable`. Before, Claude Code said
  "sign in on the host" and Codex said "client stopped". The counter demo hides this reason at discovery, so its
  screen looks the same as before.
- **Two lint errors fixed** in `channel.ts` and `channel.test.ts`. `ClientStopped` errors now carry that name.

Changed files: the four named above, `infra/host-clients/client-double.ts`, `channel.ts`, `channel.test.ts` and
`claude.ts` in the same folder, and `docs/host-bridge.md`.

## The request and its receipt

| Step | What is checked | Where |
|---|---|---|
| Provider selection | a request is checked again outside the page; the other provider is never used instead | trace, `selection.test.ts` |
| Model and effort | the same values are in the picker request, the bridge binding and what the client received; an alias is sent as its resolved model | trace, adapters |
| Another model reported | the turn stops with `client mismatch` | adapters |
| Bounded use | two turns at most; a known Codex limit refuses the first turn or the edit | adapters |
| Stop | the client process ends, its folder is removed and nothing is applied | trace, adapters |
| Reconnect | the connection drops while the client works; one prompt and one receipt result | trace |
| Sign-out or account change between turns | the edit is refused before a second prompt; the first receipt stays | trace, adapters |
| Sign-out or account change during a turn | the answer is discarded | adapters |
| After a new sign-in | the picker clears the choice, and the old request belongs to another binding | trace |
| Keys and endpoints | the client's environment has none, and API-key sign-in is refused | adapters |

"Receipt" here is the list of applied designs. The stored Workshop revision belongs to the counter workstream.

## Scripted or real

| Evidence | What is real | What is scripted |
|---|---|---|
| Adapter tests | the adapters, child processes, environment and signals | both client programs |
| Trace tests | the same, with the picker's logic, the bridge and its in-memory link | both client programs, the page and the Gadget |
| Bridge tests and nine demos | both ends of the bridge | the client, the tools and the link |
| Picker browser journey | Chromium 159.0.8154.6, keyboard and focus | the host and every catalog |
| A provider turn | none found | – |

The search covered this repository and the output files in the reference checkout. Other worktrees were not searched.
The stand-ins copy the message shapes that the adapters expect. They cannot show what an installed client sends.

## Results at `5424f280a`

Run from the repository root. The machine was shared and busy, with a load of 28 to 64 on 14 processors.

| Command | Expected | Observed |
|---|---|---|
| `pnpm --filter @inferos/core test:run apps/host-demo apps/host-bridge apps/workshop-counter apps/workshop-picker infra/host-clients` | pass | exit 0, 355 tests |
| `node inferOS/apps/host-bridge/cli.ts` | 9 demos pass | exit 0, 9 passed |
| picker journey, as in [its guide](../workshop-picker.md#test-it) | 14 steps | 14 passed on the second attempt; the first timed out |
| types (`vp run` build) | pass | exit 0 |
| `pnpm lint:check --quiet` | pass | **exit 1**, one error, on a line unchanged since the base |
| `pnpm --filter @inferos/core test:run` | pass | **exit 1**, 2,319 of 2,328 passed |
| `node inferOS/tooling/mutation-report/cli.ts` | pass | exit 0, every change was noticed |
| strict types, import fences, critical domains, client files, instructions, duplicates since the base | pass | exit 0 for all six, with this file also present |

**Lint.** `apps/host-demo/exercise.ts:59` breaks `no-unmodified-loop-condition`. That file belongs to the counter
workstream.

**Full tests.** This is not a pass. The failures were in `tooling/protected-files/` and `apps/workshop-launch/`,
which this work does not touch. Most were five-second timeouts. There were three attempts, and each failed a
different set of tests:

1. All tests, on an earlier draft of the same commit (`ea80d1ee0`): 8 failed, one of them in `apps/agent-evaluation/`.
2. All tests at `5424f280a`: 9 failed.
3. Only the suites that had failed, at `5424f280a`: 4 failed of 69.

The same 69 then passed with `--testTimeout=60000`. That suggests load and does not replace the check. Run the
full command on a quiet machine.

**Picker journey.** The first attempt waited for a warning that shows only during a 1.5-second scripted run. An
earlier run, before the commit and with the same picker code, also passed.

## Failing and corrected cases

| Case | Before | After |
|---|---|---|
| The final adapter tests with the base's `channel.ts` and `claude.ts` | 2 of 42 fail: both "not installed" cases | 42 pass |
| Answer kept after the account changed (Codex) | 2 fail | pass once restored |
| Alias sent instead of the resolved model (Claude Code) | 1 fails | pass once restored |
| Effort fixed at `low` (Codex) | 1 fails | pass once restored |
| Whole environment passed to the client | 2 fail | pass once restored |
| Account not checked before a turn (Claude Code) | 3 fail | pass once restored |

The last five were made on purpose in throwaway copies, shortly before the commit.

## Not verified

- **Real clients.** Sign-in, catalogs, a turn with a follow-up, quota errors and cancellation with Codex or Claude Code.
- **Claude Code limits.** They are unknown before a turn, and the adapter ignores its rate-limit notices. A turn that
  starts to use paid extras would not be noticed.
- **Why a turn failed.** If a client reports a failed turn, a used-up plan included, the run stops safely but says
  only `client_failed`.
- **Resume after a stop.** The scripted picker shows it. Neither real adapter supports it, so no Resume is offered there.
- **Live use in the picker.** Turns and time used are not shown, only the limits.
- **The kernel.** The bridge is not connected to it, and its link works only inside one process.

## Decisions for a person

1. **Live runs.** May each provider be asked for two synthetic turns on the owner's account? Paid extras cannot be
   ruled out from here, so check the account's settings first. FAC-564 and FAC-565 cannot close without this.
2. **Account in the bridge binding.** The bridge ties a session to a person, worktree and provider, but not to an
   account. Today only the adapters notice an account change. Decide whether the protocol should carry it before
   the bridge is connected to the kernel (FAC-534).
3. **The lint error** in `apps/host-demo/exercise.ts` needs its owner.

## Next step

Rerun the full tests on a quiet machine, then take decision 1.
