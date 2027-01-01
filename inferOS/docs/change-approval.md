# Approving a critical change

The rule that decides whether a reviewed change may go ahead, in
[`domains/change-approval`](../domains/change-approval/index.ts). It belongs to FAC-534 and follows the
[escalation rules](../../ESCALATION_RULES.md).

**It does not decide merges yet.** The CI job `inferOS-workflow-03-change-approval` applies it and shows
the result, but the label described under [protected files](import-fences.md#approving-a-change) still
decides. [Switching over](#switching-over) says what has to happen first.

## The rule

`decideRelease(request, decision, current)` returns `{ release: true, operationId }`, or
`{ release: false, reason }` with the first reason that applies, in this order:

| Reason | It stops because |
|---|---|
| `state-unavailable` | the current state, or whether the operation already ran, could not be read, or an identifier is blank |
| `no-decision` | nobody has decided, or the decision lacks a time or a reason |
| `signer-unregistered` | the key that signed is not registered |
| `not-human` | no verified signature shows that a person decided |
| `authority-revoked`, `authority-unknown` | the key was withdrawn, or nobody could tell |
| `rejected`, `changes-requested` | that was the decision |
| `wrong-action`, `wrong-target` | the operation, repository, pull request or base branch is another one |
| `head-changed`, `base-changed`, `diff-changed`, `policy-changed` | it is no longer what was reviewed |
| `check-failed`, `check-pending`, `check-missing` | a required check has not passed, or none is listed |
| `already-consumed`, `outcome-uncertain` | it already ran, or started without a recorded end |

The scope has to be the same in the request, the decision and the current state. After a push, ask again
and get a new decision.

## What the caller has to do

The rule reads nothing itself, so **it is only as trustworthy as the evidence it gets.** It believes a
caller that calls an agent a human, or a missing check passed. The caller must:

- **Read `current` from the source, just before the operation.** Never copy it from the request.
- **Say `human` only after checking a signature** by a registered key over the exact scope. A label, an
  agent's message and silence are not decisions. Pass `undefined`.
- **List every required check,** with `missing` for one that did not report.
- **Derive the request's `id` from its scope,** so that another scope cannot reuse it.
- **Pass on a refusal** when signed decisions about one scope disagree.
- **Claim `operationId` before starting,** in a way that only one caller can win. Two callers that read
  `unused` at the same moment are both released. The claim picks one of them. If it stops without
  recording the end, find out what happened. Do not retry.

An approval covers one operation. It never permits deploying, reading secrets or anything else that
agents are denied.

## How a person decides

One person maintains this fork, with one GitHub account that the agents' pull requests also use. GitHub
therefore cannot tell reviewer and author apart. A **signature** can: the person signs the verdict,
scope, time and reason with an SSH key that has a passphrase and is kept for this only.

Make the key once, in your own terminal, never through an agent:

```sh
install -d -m 700 ~/.ssh/inferos-approval
ssh-keygen -t ed25519 -a 100 -C inferos-approval -f ~/.ssh/inferos-approval/key
printf 'maintainer namespaces="inferos-change-approval" %s\n' "$(cat ~/.ssh/inferos-approval/key.pub)"
```

Add the printed line to
[`allowed-signers`](../tooling/protected-files/approvals/allowed-signers). Make a second key the same way,
keep it offline and register it too. It is the way back if you lose the first.

To decide about a pull request, wait for its other checks. Then, from a clean checkout of `main`:

```sh
git fetch origin main <head commit> && git checkout --detach origin/main
git diff origin/main...<head commit>
node inferOS/tooling/protected-files/statement-cli.ts --pull <number> --head <head commit> --reason "<why>" > decision.txt
cat decision.txt
env -u SSH_AUTH_SOCK ssh-keygen -Y sign -n inferos-change-approval -f ~/.ssh/inferos-approval/key decision.txt
```

Paste `decision.txt` and `decision.txt.sig` into one comment on the pull request, inside a code block.
Then run the job again from the pull request's checks. A comment does not start it. Use
`--verdict reject` or `request-changes` to refuse. A signed refusal outranks an approval of the same scope.

The job reads the keys, the checker and this rule from the tip of `main`, so a pull request cannot
register its own key or relax the check for itself. It works out the scope again and believes nothing in
the comment but a valid signature.

This differs from FAC-534, which asks for a separate identity for the agent's pull requests. A signature
shows that **someone with the passphrase approved this exact scope**, and no more:

- It is not an independent review by a second person.
- It does not stop somebody who controls the maintainer's computer account.
- An agent runs as the same system user. It could change what the terminal shows, or watch the
  passphrase being typed. Its sandbox makes that harder, not impossible.
- Whoever can use the GitHub account can delete a comment, and with it a signed rejection. To withdraw
  an approval for certain, push a new commit or withdraw the key.
- No program can tell whether a key belongs to a person. Never register one that an agent can use.

## Using an approval once

GitHub's own record of the pull request is the claim for a merge. Open means unused and merged means
used. Anything else, or an answer that cannot be read, stops the merge. GitHub merges a pull request only
once, and the scope names one pull request, so a copied signature is worth nothing elsewhere.

No other operation has a claim store. A file on this computer would not do, because an agent could write
it. FAC-547 and FAC-548 have to settle that before anything but a merge relies on `operationId`.

## What only GitHub settings can guarantee

- **That a failed check stops a merge.** Require this job on `main`, without bypass.
- **That the base is still the reviewed one.** A passed check stays green when `main` moves. Require
  branches to be up to date before merging.
- **That the check of this name is this job.** A pull request can add its own workflow with a job of the
  same name. That is an edit under `.github/`, so read it before you sign. The ruleset rule **Require
  workflows to pass before merging** closes it, if our plan has it.

Whoever can use the maintainer's account can also change these settings. So keep an agent away from it.

## Switching over

1. Merge the checker with an empty key list. The label still decides.
2. Register your two public keys in a pull request of their own, still by label.
3. Open a pull request with a protected change, sign it, and see the job pass. Push once more and see it fail.
4. Require the job on `main`. Stop requiring the old protected files job, if you did.
5. Merge the pull request that takes the label's power away. It needs a signature itself.

## If you lose a key

- **You have the other key.** Open a pull request that puts the lost public key in
  [`revoked-keys`](../tooling/protected-files/approvals/revoked-keys) and registers a new one. Sign it with
  the key you still have.
- **You have neither.** No signature can approve anything, not even a new key. Stop requiring the job in the
  settings of `main`, merge one pull request that only revokes the old keys and registers new ones, and
  require the job again at once. Then sign a test pull request. Only someone who administers the
  repository can do this, and it leaves a trace in its audit log.
- **Somebody else may have it.** Revoke it first, then look at what was merged since you last had it alone.

## When the base branch moves

`base` is the commit at the tip of the target branch, not where the pull request left it. **Every merge
into that branch therefore ends all pending approvals.** Those pull requests need their checks and
decision again, so approve and merge them one at a time.

We accept that cost because a change can be safe on the old base and unsafe next to what was merged since.

## Try it

```sh
node inferOS/tooling/deep-interfaces/contract-cli.ts --domain change-approval domain
node inferOS/tooling/acceptance/cli.ts --domain change-approval domain
node inferOS/tooling/acceptance/cli.ts --domain change-approval bad-waives-checks   # exits 1
```

The [approval model](approval-model.md) explores revocation, retries and crashes around this rule.

It is a [critical domain](critical-domains.md), so its requirements, broken implementations and mutation
tests are registered. They use made-up names and check no real signature.
