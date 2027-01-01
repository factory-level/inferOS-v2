# Case dispatch

The local steps around a repair. Before it, this takes one authorized Linear handoff (FAC-571) with real
identifiers, has the bug replayed, requests at most one repair (FAC-572) and posts one status in the
source thread. After it, this posts the [proof](repair-evidence.md) of that repair in the same thread
(FAC-573). It keeps a receipt of both.

**It is not connected to anything.** Slack, Linear, the browser and the repair queue are four functions
that the caller supplies, and only stand-ins exist today. Nothing here polls, runs on a timer, starts a
repair or records an approval.

## Try it

From the repo root:

```sh
node inferOS/apps/case-dispatch/cli.ts demo
```

It makes 12 deliveries to one journal, which it opens again each time, and prints the jobs and posts
that each one added. Add `--json` for the full receipts. It exits with 0 if every step ends as written
by hand in [`demo.ts`](../apps/case-dispatch/demo.ts), 1 if one does not, and 2 if it could not run.
All data is made up, and `FAC-999…` issues are not real.

```sh
node inferOS/apps/case-dispatch/cli.ts trace
```

This follows one filing through 12 steps, from the source post to the merged revision: one job, a repair
that the verifier rejects, one that passes, and one follow-up for each proven revision. The lost answer,
the restart and the repeats add no job and no post. The repair, verifier and merge are made-up receipts.

## Interface

```ts
const journal = openJournal(path) // null while another dispatcher has it open
if (journal) await dispatchCase(journal, { text, pinnedDigest }, event, effects, () => new Date())
```

| Input | What it is |
| --- | --- |
| `text` | The host manifest, as JSON |
| `pinnedDigest` | `sha256:` and the digest of those exact bytes. Keep it apart from the manifest. |
| `event` | The normalized post, issue, handoff and report |
| `effects` | The four outside operations, below |

[`schema.ts`](../apps/case-dispatch/schema.ts) has every field. Unknown fields are refused.

### The event

- The issue is `FAC-` and a number, in the project `InferOS v2`, with the label `Bug`.
- The post is an original post by a person in channel `C0D1BEG8UDS`. Bot posts, replies and mirrored
  updates are ignored, so our own status cannot start a case.
- The handoff is the receipt of **InferOS v2 · Prepare Slack bugs for reproduction**, started by the
  issue's creation. It is `null` until it exists.
- The case, issue, creation event and root post must be the same everywhere.
- The report's title and text are checked for length and then dropped. They never reach an effect, the
  journal, a receipt or the thread.

### The host manifest

It names one case, issue and root post. It is the only source of the builds, test, symptom, owners,
scope and budget. It lasts at most 24 hours, and its budget cannot exceed the
[retry limits](retry-limits.md).

`operations` lists what may run: `reproduce`, `enqueue-repair` and `post-status`. `enqueue-repair`
allows a request for a repair. **It is not the owner's approval.** Every job and receipt says
`ownerDecision: "not-recorded"`, and whoever takes the job must get that decision first.

### The effects

| Effect | Must do |
| --- | --- |
| `verifyOrigin(expected)` | Read Slack and Linear again and return what they show, not `expected` |
| `reproduce(request)` | Run two fresh Chromium attempts on the candidate and one on the base |
| `repairQueue` | `find(key)` and `send(key, request)` for the repair request |
| `sourceThread` | `find(key)` and `send(key, request)` for the status |

- `find` returns `{ status: 'found', reference }` or `{ status: 'absent' }`. If it cannot tell, it must
  throw. A wrong `absent` can cause a second job or post.
- `send` returns `{ reference }`. The queue must treat a repeated key as the same job.
- Every effect must limit its own time, because this module has no timers.

## Results

| `status` | Meaning |
| --- | --- |
| `complete` | There is a receipt. `delivery` is `first`, `resumed` or `repeat`. |
| `pending` | It stopped early. `reason` and `next` say why and what to do. |
| `refused` | The records, the manifest or the origin do not match |
| `ignored` | Not an original post by a person |
| `busy` | Another dispatch is using the journal |

| Two attempts and the base | `disposition` | `outcome` | Job |
| --- | --- | --- | --- |
| Both fail, the base does not | `new-regression` | `queued` | 1, for the candidate owner |
| Both fail, and so does the base | `existing-defect` | `queued` | 1, for the maintenance owner |
| As above, but another case has that job | the same | `duplicate` | 0 |
| Both fail, and the requirement allows it | `expected-behavior` | `closed` | 0 |
| Both fail, and the requirement is undecided | `unclear-requirement` | `open` | 0 |
| One fails | `intermittent` | `open` | 0 |
| Neither fails | `not-reproduced` | `open` | 0 |
| A run is unclear or shows another symptom | `unclear-observation` | `open` | 0 |

The status is a fixed sentence with the case, issue and job IDs.

## The follow-up

```ts
await followUp({ journal, ledger, pinned, head, thread, now })
```

`ledger` is the [repair evidence](repair-evidence.md) ledger, `head` is the commit that the pull request
has now, and `pinned` is a current manifest with the same pins. `thread` is `sourceThread` with one more
operation: `read(reference)` returns the `{ root, text }` that the thread shows now.

| The evidence ledger says | Posted |
| --- | --- |
| `verified`, `needs-review`, `paused`, `closed`, `reopened` | One follow-up for each case, status and revision |
| Anything else, or proof for another commit than `head` | Nothing: `pending`, `no-result` |

- **Same job:** the case, issue, root post, job, owner, both builds, test and fixture must be the ones
  that were pinned. The scope and budget may be smaller, never larger.
- **Read back:** it is complete only when the thread shows the saved text under the source post. If not,
  it stays `pending` and is not sent again.
- **Same text:** the text is saved before it is sent, so a retry compares it with what was posted first.
- **Private text:** a text with a link, address, mention, home folder or known kind of token is refused.
  IDs that look like a token are refused everywhere. This knows common shapes only, so it does not replace
  a reader.
- **No authority:** a follow-up starts no repair or check, and says `ownerDecision: "not-recorded"`.

A defect that the base also has gets no follow-up yet, because the manifest pins no healthy build for it.

## Crashes and repeats

Deliver the same event again after any stop. It continues from the last saved step.

- **Writes:** the intent is saved first. Then `find` runs, and `send` only follows a clear `absent`. So a
  job or post whose answer was lost is found again and not repeated.
- **Jobs:** the key comes from the symptom, surface, kind of defect and target commit. Two reports of
  the same failure share it.
- **Replays:** each case gets three starts, counted before they run. A new manifest does not reset them.
- **Authority:** the manifest's time and operations are checked again before each replay and write.
- **Changed manifest:** a new window or other operations continue the case. Other changes replay an
  open case and are refused once a job was intended or the case was decided.
- **One dispatcher:** the journal file stays locked while it is open. The lock ends with the process.

Keep one journal, outside the worktrees. A new file forgets which cases are linked and how often each
was replayed.

## Before it can go live

Each of these needs its own review:

1. A collector that turns the Slack post, Linear issue and handoff into an event.
2. Real versions of the four effects, and access for them.
3. A place for the manifest and its pin that reports and agents cannot write to.
4. A worker that gets the owner's decision, then starts the repair once per key.
5. Something that writes the evidence receipts from real runs. Today nothing turns the `result.json` of the
   [Workshop journey](workshop-journey.md) into a verification, and nothing checks a commit in Git.
6. A caller that reads `head` and the merge from the pull request, then asks for the follow-up.

## Not covered

- It acknowledges a case only through the status after the replays. It asks no question about missing details, and
  nothing is posted for a pending case.
- Exploratory findings need a root post in the channel, like any other report.
- It cannot tell whether an effect is honest or reached a real service. Receipts say
  `liveProof: "not-claimed"`.
- If a process dies while a post is still on its way, the next lookup can miss that post. Slack would
  then show the status twice. The queue's own key check prevents this for jobs.

[Bug intake](bug-intake.md) is separate. It accepts only demo IDs and does not read these receipts.
