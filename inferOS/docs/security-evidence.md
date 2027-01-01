# Security evidence

How a static analysis report (FAC-555) and a dependency check (FAC-556) become evidence that expires
(FAC-558). **Everything here is advisory and the demonstrations are made up.** Nothing starts a scan,
registers a schedule, uses the network or approves anything.

## There is no static analysis evidence yet

At this revision no workflow, pipeline stage or saved report contains static analysis of this repository.
`read` without a report says `NOT RUN` and exits 2. That is the true state, and not a pass.

| Check | Pull request | After merge to `main` | Schedule | Defined in |
| -- | -- | -- | -- | -- |
| Static analysis | no | no | no | nothing; a proposed workflow is on the unmerged `fac-555` branch |
| `dependencies`, `sources`, `secrets` | yes | yes | no | `inferOS-workflow-11-one-pipeline.yml` |
| Import fences, protected files | yes | no | no | `inferOS-workflow-03-import-fences.yml` |
| Signed change approval | yes, to `main` | no | no | `inferOS-workflow-03-change-approval.yml` |
| `Lint`, `Build and test` | yes | yes | no | `ci.yml` |
| SBOM, provenance, freshness | no | no | no | offline demonstrations only |

The table says when a workflow file runs. Which checks GitHub *requires*, and from which app, is a
repository setting that these files cannot show.

## Try it

```sh
node inferOS/apps/security-evidence/cli.ts reports     # how a report is judged
node inferOS/apps/security-evidence/cli.ts timeline    # how evidence ages, fails and is repaired
pnpm --filter @inferos/core test:run static-analysis security-evidence
```

Both print JSON with the expected and observed result of each step. They exit 0 when those agree, 1 when one
does not and 2 when they could not run. `sourceRevision` is null unless the checkout was clean.

To judge reports that an approved scanner has already written:

```sh
node inferOS/apps/security-evidence/cli.ts read --input <scan> --policy <folder> --revision <commit> \
  --trigger push --run <link to the run> --details <link to the restricted findings>
```

`<scan>` holds `manifest.json`, `candidate/<language>.sarif`, `baseline/<language>.sarif` and GitHub's upload
receipt `receipt-<language>.json`. The policy folder holds `policy.json` and `exceptions.json`. Take the policy from
the reviewed base and never from the candidate, which could relax it for itself.

## How a report is judged

The [rules](../libs/static-analysis/report.ts) come from commit `ffb1f1edb` on `fac-555`, with their tests.

| Report | Result | Exit |
| -- | -- | -- |
| Clean, or only advisory, inherited or excepted findings | pass | 0 |
| A new finding at or above the policy's severity, or one whose exception ended | fail | 1 |
| Missing, damaged, too old, incomplete or for another revision | not run | 2 |

A missing report shows `unknown` counts, never zero. The summary and the record hold counts, versions, IDs and
links. They name no rule, file or message. Those stay in the scanner's restricted location.

## From a verdict back to its record

[Freshness](evidence-freshness.md) accepts any text as the name of its evidence. Here each run is made from a
[receipt](../apps/security-evidence/receipts.ts), which is the exact text of a record, named by its SHA-256.

| Question | Where the answer is |
| -- | -- |
| What was built, and from which inputs? | FAC-556 record: artifact, base, revision, changes, scope and decision ID |
| Was it scanned? | FAC-555 record: the same revision, coverage and policy version |
| Is that still current? | `expiresAt`, 24 hours after the run finished, and `next` |
| Why was a finding accepted, and until when? | the exception, limited to one policy version |
| What closed it? | `closedBy`: a clean scan of the repaired revision that no longer needed the exception |

- **An edited or contradictory receipt** is listed under `unreadable`. The result is then never `ready`, because
  the lost receipt could have been a failure.
- **A pull request or a run by hand** never fills a merge or daily slot.
- **`ready`** means that this evidence is complete. Releasing is still a person's decision.

## Timeline

| Simulated UTC | What happens | Decision | Work resumes with |
| -- | -- | -- | -- |
| 2 Jan, 00:10 | Both suites pass on the merge. One finding has an exception | ready | |
| 2 Jan, 06:20 | The daily scan left no report | incomplete | the owner's rerun |
| 2 Jan, 06:30 | A rerun by hand passes. It does not count | incomplete | the owner's rerun |
| 2 Jan, 06:40 | The scheduled rerun passes | ready | |
| 3 Jan, 06:16 | No run overnight, and the exception ended | incomplete | the owner's rerun |
| 3 Jan, 06:30 | The finding counts as new, and the library was revoked | paused | a person's review |
| 3 Jan, 08:10 | A new revision drops the library and the finding | ready | |
| 3 Jan, 08:10 | The same, but the failed receipt was edited to say `passed` | incomplete | restoring the receipt |

## What is not proven

- **Who wrote a receipt.** A hash finds an edit. It does not identify the author, and a deleted receipt leaves no
  trace. A real store needs write protection and a signature from the trusted builder.
- **Which artifact was scanned.** A scanner names a revision. The artifact is supplied beside it, and only the
  FAC-556 provenance ties the two together.
- **The other suites.** The timeline judges FAC-555 and FAC-556 only.
- **Critical status.** The rules sit in `libs/`, so neither the [domain registry](critical-domains.md) nor its
  mutation tests cover them. They should, before a required check depends on them.

## Decisions for the maintainer

1. **Provider and policy.** The `fac-555` branch says that CodeQL, a blocking score of 7.0 and an 8-day age limit
   were chosen on 2026-12-31. That text is not merged, and no approval was found beside it.
2. **How often.** That branch scans weekly with a 90-minute limit. The freshness proposal expects a daily report
   within 10 minutes. Under both, FAC-555 would be stale on most days. Pick one.
3. **Adoption.** The workflow, the registry entry, the required-check setting and the receipt store all need
   protected files or repository settings.
