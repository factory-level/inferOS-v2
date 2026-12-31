# Approving a critical change

The rule that decides whether a reviewed change may go ahead, in
[`domains/change-approval`](../domains/change-approval/index.ts). It belongs to FAC-534 and follows the
[escalation rules](../../ESCALATION_RULES.md).

**Nothing enforces it yet.** No hook, command or CI job calls it, so it cannot stop a merge. Until a
maintainer lands those parts and the branch settings, the label described under
[protected files](import-fences.md#approving-a-change) still decides.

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

## How a person will decide

One person maintains this fork, with one GitHub account that the agents' pull requests also use. GitHub
therefore cannot tell reviewer and author apart. The plan is a **signature** instead: the person signs
the verdict, scope, time and reason with an SSH key that has a passphrase and is kept for this only. The
checker reads the registered keys from the base commit. How the signature travels does not matter.

This differs from FAC-534, which asks for a separate identity for the agent's pull requests. A signature
shows that **someone with the passphrase approved this exact scope**, and no more:

- It is not an independent review by a second person.
- It does not stop somebody who controls the maintainer's computer account.
- An agent runs as the same system user. It could change what the terminal shows, or watch the
  passphrase being typed. Its sandbox makes that harder, not impossible.
- Whoever can use the GitHub account can delete a comment, and with it a signed rejection. To withdraw
  an approval for certain, push a new commit or withdraw the key.
- No program can tell whether a key belongs to a person. Never register one that an agent can use.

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

It is a [critical domain](critical-domains.md), so its requirements, broken implementations and mutation
tests are registered. They use made-up names and check no real signature.
