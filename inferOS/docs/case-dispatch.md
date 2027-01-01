# Case dispatch

The local step between the Linear handoff (FAC-571) and a repair (FAC-572). It takes one authorized
handoff with real identifiers, has the bug replayed, requests at most one repair, posts one status in
the source thread and keeps a receipt.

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

## Not covered

- It acknowledges a case only through the final status. It asks no question about missing details, and
  nothing is posted for a pending case.
- Exploratory findings need a root post in the channel, like any other report.
- It cannot tell whether an effect is honest or reached a real service. Receipts say
  `liveProof: "not-claimed"`.
- If a process dies while a post is still on its way, the next lookup can miss that post. Slack would
  then show the status twice. The queue's own key check prevents this for jobs.

[Bug intake](bug-intake.md) and [repair evidence](repair-evidence.md) are separate and unchanged. They
do not read these receipts.
