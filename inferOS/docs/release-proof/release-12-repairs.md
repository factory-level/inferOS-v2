# M0.2 handoff: bug reports and repair proof

FAC-571, FAC-572, FAC-573 and FAC-574, on 1 January 2027, with Node 24.19.0, pnpm 11.17.0 and the frozen
lockfile.

**None of the four issues is done.** The local rules work with stand-ins. No Slack post, Linear issue,
repair job, client session, pull request or merge was real. Real Chromium runs now verify a repair of a
[planted defect](#chromium-evidence-on-412a2352d), not of a reported bug.

## Revisions

| Commit | Holds |
| --- | --- |
| `a37192f8307de484ba57ba99eda7fb51dda5a2ef` | The start: bug intake and repair evidence, already committed |
| `bb4f7a2b996a1e68061ca5b2282acc10c5fd1cbe` | The case dispatcher and its document, byte-identical to the uncommitted files |
| `6f2c61e61de86dda1caaadb5a3f40c45bd1f8bbd` | The follow-up and the `trace` command |
| `12ab2e8d53c5f21b2261764834a3c03dfa0f9be2` | Test changes only: a time limit, and made-up tokens joined at run time |
| `412a2352db251681ca768eb6c6dcf3ed8ff189fd` | On the follow-on branch: browser results become repair evidence |

The commits between the last two change only this file, and later ones change only documents. Code changed in
`inferOS/apps/case-dispatch/`, `repair-evidence/` and `workshop-journey/`. No protected file or dependency changed.

## From one report to one follow-up

| Step | Code | Proven with stand-ins | Still missing |
| --- | --- | --- | --- |
| Report to case | `dispatch.ts` | One case per root post, issue and workflow run | A collector for Slack and Linear |
| Case to job | `dispatch.ts`, `journal.ts` | One request per failure, after repeats, a lost answer and a killed process | A real queue, and the owner's decision |
| Job to repair | `repair-evidence` | Failing test first, one budget, no reset under a new name | A client session that writes the receipts |
| Repair to proof | `repair-evidence` | A separate read-only verifier, faulty and healthy controls, one exact commit | A run for a reported bug, by a separate session |
| Proof to thread | `followup.ts` (new) | One post per status and revision, read back, private text refused | Slack access, and who may post |

Before this work, the last step did not exist, and nothing compared the evidence with the dispatched job.

## Synthetic proof

```sh
node inferOS/apps/case-dispatch/cli.ts demo     # 12 deliveries
node inferOS/apps/case-dispatch/cli.ts trace    # 12 steps of one case
pnpm --filter @inferos/core test:run apps/case-dispatch
```

| What | Expected | Observed |
| --- | --- | --- |
| `demo`, on the unchanged files | Exit 0, 12 steps `ok` | The same |
| `trace`, on the files of `6f2c61e61` | Exit 0, 1 job and 3 posts in total | The same |
| Follow-up tests against an empty `followUp` | They fail | 42 failed, 68 passed |
| The same tests with the code of `6f2c61e61` | They pass | 110 passed |

The 3 posts are the first status, the verified repair and the merged revision. In `trace`:

- **Failing, then corrected:** the first repair shows the right text but saves twice. The verifier rejects it
  and nothing is posted. The second passes on the same budget.
- **Wrong revision:** with another commit on the pull request, nothing is posted.
- **Lost answer:** the post arrives and its answer does not. After a restart it is found, not repeated.

The tests also refuse evidence for another job, build, test, fixture, issue, root, owner, scope or budget.
A post in another thread or with other words stays `pending`. A text or job ID that looks like a credential
is never posted.

## Real Chromium, on `12ab2e8d5`

The [Workshop journey](../workshop-journey.md) ran twice against one Workshop that started from a clean
worktree. Chromium was 159.0.8154.6, with no agent or model. The server was stopped afterwards.

| Run | Expected | Observed | SHA-256 of `result.json` |
| --- | --- | --- | --- |
| `demo --fault accept-unbound` | Exit 1 at `accept once`, 0 writes | Exit 1 there, `before` stays, 0 writes | `78084a12a1977ac7c20e5c03d32b54eeac444ca34e51d16d54f717e21ae06f14` |
| `demo` | Exit 0, 1 write | Exit 0, `before` to `after`, 1 write | `1eae9e630cdb3a4b3627d4835a53927a35fb24d481631a322bc80c29025a9a1a` |

The API read the stored value and revisions separately from the page. **This is not repair proof:** the
fault is switched on in the browser, so both runs used one build and no code was repaired. Recordings and
pictures stayed on the host, and nobody has looked through them yet.

## Chromium evidence, on `412a2352d`

`repair-evidence browser` turns journey results into a verification receipt. See
[how to use it](../repair-evidence.md#use-a-real-browser-run). To try it, one defect was planted in the source of
the **Accept changes** button and repaired in another way than the original code. Each commit below was checked
out in turn, clean, and its own Workshop was started from it. Chromium was 159.0.8154.6, without an agent or model.

| Run | Commit | Expected and observed | SHA-256 of `result.json` |
| --- | --- | --- | --- |
| Before the repair | `5b69930ee` | Stops at `accept once`, 0 writes | `1aa1dd4da3297968980579feda0dc2b3796c5085af01d5ccf68d05fa6ffcdb58` |
| Faulty | `53631716a` | Stops at `accept once`, 0 writes | `0bb37e5e4d5654e734368bce8c651521488e1117df16585db5003fe14cedd51f` |
| Healthy | `412a2352d` | Passes, 1 write | `8467ed85ba852d7acf4ad85bdba3894b30237cde2886d4104613978bfd4125bc` |
| Repaired, first | `a6a66831f` | Passes, 1 write | `1665b9e45cbf6ed7df11c518c505985640353feb7f113fe5767676ea96b52605` |
| Repaired, second | `a6a66831f` | Passes, 1 write | `92062a1352a638276683489bd24140ddc84c4dec23bce1d2ada6b2d3de11805f` |

The ledger accepted the receipt and reported `verified`, with 1 of 3 attempts and 7 of 30 minutes used. With the
same files, the command refused the healthy and faulty runs swapped, one repair run given twice, and the unrepaired
run as a replay. It also refused the older result above, which has no start time.

What this does not show:

- One script planted, repaired and verified the defect. The ledger's separate roles were only names here.
- The case, before-test and fix receipts were written by that script. Only the verification was converted.
- The failing checkpoint only pinned the browser test's fingerprint. The repair has no regression test of its own.
- The trial commits are on no branch, so Git will remove them in time. The results stay on the host.
- The handoff text still says that no real build or browser ran, because the case is marked `synthetic`.

## Checks

**On `e66c3e760`, with the browser evidence:** every required check exits with 0. The whole suite passed on its first
run, 2,261 tests with `--maxWorkers=3`. The mutation report noticed 82 of 82 changes. The protected files and duplicate
checks since `a37192f83`, `demo`, `trace` and `repair-evidence demo` pass too. Later commits change only this file.
The converter's 31 tests failed against an empty version before it was written.

**On the earlier `12ab2e8d5`:**

The [required checks](../development.md#checks) all exit with 0 on `12ab2e8d5`: types, strict types, import
fences, lint, critical domains, mutation report (82 of 82 changes noticed), client files and instructions.
So do the duplicate check since `a37192f83` and both `case-dispatch` commands.

The whole test suite needed three runs. The machine was shared, with a load of 27 to 57 on 14 cores:

| Run | Commit | Result |
| --- | --- | --- |
| 1 | `6f2c61e61` | 2 of 2,225 failed, both at the 5-second limit |
| 2, beside the mutation report and a Workshop build | `12ab2e8d5` | 20 of 2,225 failed, most at the same limit |
| 3, alone, with `--maxWorkers=3` | `12ab2e8d5` | 2,225 passed |

- One failure in run 1 was the dispatcher's kill test. Its child may take 20 seconds, so its limit is now 30.
  No assertion changed.
- The others are in code that this work did not touch. They passed in run 3 without a change, but remain
  sensitive to load.
- Client files failed once, on `6f2c61e61`, because of five made-up tokens and paths in a test. That is fixed.
- The edit hook often ran out of its 100 seconds before the duplicate check finished. Run directly, that check passes.

Not run: upstream's `pnpm lint` and `pnpm test`, because nothing outside `inferOS/` changed, and CI.

## Live requirements left

Every acceptance box in the four issues stays open. Grouped, with what each still needs:

**FAC-571, intake and dispatch: incomplete**

- A filing with `@Linear` from a real thread, its synced issue, and the automatic workflow run and handoff.
- A dispatcher that picks up the handoff itself. Today a caller has to supply the event.
- An acknowledgement in the thread, and one question when details are missing.
- Two real Chromium attempts, a base run and a minimized failure, as the replay of a case.
- Exploratory findings without their own root post.
- The worker's own receipt for the job.

**FAC-572, repair: incomplete**

- A session with a chosen client, model and effort on the developer's subscription, started by the job.
- The owner's decision before it starts. Every receipt says `ownerDecision: "not-recorded"`.
- A real diagnosis, failing checkpoint and minimal repair commit.
- A budget stop and a protected change in a real run.

**FAC-573, verification and delivery: incomplete**

- A verifier session in its own clean worktree, on separately built faulty, healthy and repaired commits.
- Signed results. The converter trusts the `result.json` it reads, and the caller's check results.
- Mappings for other journeys. The converter knows only the save in the Workshop journey.
- A check that the repair does not only undo a planted fault.
- Real posts in the source thread, read back, with permalinks and links to evidence. Links are refused today.
- A replay on a really merged commit, and a recurrence that reopens a real case.
- A follow-up for a defect that the base also has. It needs a pinned healthy build.

**FAC-574, the whole flow: not started**

- Three instances, two live subscriptions and a sealed defect injected by a maintainer.
- One continuous run from a Slack post to the merged revision, without a hand-started step.
- The five verifier roles in isolated trials.

## Decisions

**Decided by the maintainer on 1 January 2027:** this project has one maintainer, who approves each repair.
No step may need a second reviewer.

The maintainer asked for good defaults for the rest. These were chosen for the live work, and can be changed.
**None of them is built or switched on**, and choosing them gives no access.

| Question | Default | Why |
| --- | --- | --- |
| Where a repair approval is recorded | A statement signed with the maintainer's key, as in [change approval](../change-approval.md). It names the case, job, target commit, scope and budget | An agent cannot make one without the passphrase, and no second account is needed |
| Slack identity (**connection deferred**) | Reuse the InferOps Project Manager bot from the inferops repo, and reply in the source thread only | Its four declared scopes fit: read mentions, read channels and their history, and post. No new app is needed |
| Host manifest | A folder on the host, outside the worktrees and denied to agents, with the pin in a second such place | A report or an agent cannot widen its own scope |
| Repair client | Claude Code with `claude-opus-5-6`, on the subscription. Stop if it is unavailable, never fall back | The model is explicit, and no API key is billed |
| Verifier client | Codex, in its own session and clean worktree, read-only | A different client is less likely to share the repairer's mistake |
| Budget | 3 attempts, 30 minutes, and 5 USD where the client reports a cost | The existing limits, and the cap in the evidence examples |
| Evidence links | Stay refused. A follow-up may name evidence by its SHA-256, and files stay on the host | Nothing private is published by accident |

**The maintainer deferred a new Slack bot on 1 January 2027 and suggested reusing one from inferops.** It is
not connected. Until it is, follow-ups go only to the stand-in thread, and the live Slack requirements above
stay open. The inferops SRE bot is not a fit: it can also read private channels and direct messages, upload
files and post in any public channel.

The choice comes from declarations in an October 2026 checkout of inferops, not from Slack. Before connecting:

- Confirm that the bot is installed in the same workspace, with only those four scopes, and add it to the channel.
- Make sure its own inferops agent ignores this channel, or both could answer the same post.
- Give the dispatcher the token from the host's secret store, outside every agent's reach. The token is shared,
  so replacing or withdrawing it affects inferops too.
- Accept that replies appear under the name InferOps Project Manager.

The signing key still needs the maintainer. No agent should create it. An approval claim that works for anything but a merge also has to be built first.

## Limits

- Receipts are not signed. One writer could invent the repair and its verification.
- The token and address patterns know common shapes only. A person reads each text before it goes live.
- If a process dies while a post is on its way, the next lookup can miss it and the thread could show it twice.
