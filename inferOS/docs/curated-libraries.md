# Curated libraries

Use an existing project helper first. If a third-party library fits better, check the
[protected catalog](../tooling/curated-libraries/catalog.json) for the exact use. A match
can save a second selection review. Every change to the catalog needs a human decision.

The catalog starts empty. Existing dependencies keep their current rules. The example
below is fictional. No library gains access to a Gadget, a user's data or the network
through this process.

## Check a proposed use

Copy [request.example.json](../tooling/curated-libraries/request.example.json) into your
task scratch space. Replace the example with the **resolved** package details. One
request covers one entry point in one environment.

| Field | What to supply |
| --- | --- |
| `name`, `version`, `registry`, `integrity` | Exact npm name, stable `x.y.z`, public npm registry and SHA-512 integrity from the resolved package. No ranges, tags or Git sources. |
| `license`, `entry` | Checked SPDX expression and exact public export, such as `.` or `./geometry`. |
| `target`, `runtime` | One of `libs`, `domains`, `infra`, `apps`, `tests` or `tooling` and the actual `node`, `worker` or `browser` runtime. Use the specific distribution targets below for shipped code. |
| `purpose`, `capabilities` | One stable use name and the complete set of effects, in lower-case kebab case. Use `[]` for pure computation. Include storage, location, telemetry, network and binding needs when applicable. |
| `bundleSha256` | Use `null` for repository code. For a distributed library, supply the 64 lowercase hex digits of the exact library bundle's SHA-256. |

Run from the repository root with a current, trusted `origin/main`. Substitute your
request path for the example. No package install is needed.

```sh
node inferOS/tooling/curated-libraries/cli.ts check inferOS/tooling/curated-libraries/request.example.json
```

The command reads the committed catalog from the local remote-tracking ref. It prints
the base SHA and never fetches, installs or runs the package. Confirm that SHA matches
the current reviewed main revision before relying on a match. A proposal in this branch
cannot serve as its own approval. Before the first catalog lands on main, a lookup
returns `unavailable`.

| Result | Next action |
| --- | --- |
| `match` (0) | Read the linked review and usage guidance. Reuse an already available library within scope if all independent checks pass. |
| `review` (1) | A new release, changed use or expired decision needs review. Prepare the request below once. Continue unrelated work. |
| `blocked` (1) | Stop using that selection. Resolve integrity drift, migrate off deprecated code or follow the revocation procedure. |
| `invalid` (1) or `unavailable` (2) | Correct malformed input or restore missing evidence and retry. No decision can be inferred. |

The lookup compares supplied metadata. It cannot authenticate a reviewer, measure
the bundle or establish that the code behaves as declared. Verify the actual artifact,
lockfile and PR evidence separately. [Import fences](import-fences.md), client permissions,
dependency review, required checks and product consent still apply on a match.

## Request one decision

Use this template in the task or draft PR. Attach the request JSON and sanitized
evidence. State what remains unknown. Ask before any operation that needs permission,
including installation. A person handles operations the client denies.

```md
### Library decision

- Operation ID, PR, reviewed base/head and owner —
- Requested change and reason the current helpers or a smaller alternative fall short —
- Package, exact export, target, use, capabilities and affected consumers —
- Registry, integrity, license obligations, maintenance and known advisories —
- Direct and transitive changes, install scripts and inherited findings —
- Size and performance delta, runtime tests and denied-use test —
- SBOM, artifact digest and verified build provenance, where applicable —
- Migration, rollback, review deadline and any time-limited exception —
- Recommendation and outstanding decisions —
```

Group related triggers under [the escalation policy](https://github.com/factory-level/inferOS-v2/pull/25).
An authorized maintainer approves once, requests changes or rejects. Record the reviewer,
time, rationale, scope and exact base/head in the review system. Recheck after any change
to those revisions, the artifact, the policy or the reviewer's authority. A label or
a proposed entry alone cannot approve anything. Failed mandatory checks must be fixed.

## Add a reviewed entry

1. In the review PR, a permitted editor proposes one row in `entries`. Put the complete
   request object under `use`. Set `status` to `active` for proposed reuse, `owner` to the
   accountable team, `reviewBy` to the first excluded UTC date (`YYYY-MM-DD`),
   `reviewPR` to the positive PR number and `guidance` to a short usage rule or a link
   to approved examples. Never put credentials, customer data or a self-approval in the row.
2. Check the proposed catalog and run the [project checks](development.md#checks).

   ```sh
   node inferOS/tooling/curated-libraries/cli.ts validate
   ```

   A valid structure proves only that the entries are well formed. The fork tests also
   check the committed catalog and its protected path.
3. Review the final diff including evidence and any manifest or lockfile changes. A
   maintainer must approve that revision before merge. After merge, confirm the updated
   main SHA, repeat the lookup and verify the intended use matches.
4. For an upgrade, review a new exact version and plan retirement of the old one.
   `deprecated` blocks new selection of that scope. `revoked` blocks that version across
   all scopes. Keep the revocation record. Identify affected builds and installed copies,
   stop promotion, replace or roll back, retest and report remaining exposure.
   A catalog edit cannot recall copies already distributed.

## Generated apps and blueprints

A repository dependency, a blueprint bundle and a directly importable Gadget module
have separate reviews. Use `blueprint-client` or `gadget-client` with `browser`, and
`blueprint-server` or `gadget-server` with `worker`. Review the exact bundled bytes,
redistribution terms, public API, documentation and a sandbox test for each target.
Changing the bundle, target or granted capabilities needs a new decision.

For example, an offline distance helper in `infra` does not cover the same code in
a map Gadget. The browser bundle needs its own review. Access to a user's position
or an external tile service also needs an independently authorized integration.

Existing [blueprint builds](../../packages/bundled-blueprints/libraries/README.md) and
[UI imports](../../packages/workshop-backend/src/ui-bundle.ts) keep their restrictions.
An unsupported import stays unavailable until a separately reviewed integration exists.
Do not paste a dependency into generated JavaScript to bypass review.

## Verification responsibilities

[FAC-534](https://linear.app/factorylevel/issue/FAC-534) owns trusted approval.
[FAC-556](https://linear.app/factorylevel/issue/FAC-556) owns reconciliation with the
resolved dependency graph, SBOM and candidate artifact. The [offline demonstration](dependency-evidence.md)
shows the evidence and its limits. The lookup evaluates requests supplied to it.
Scanning actual imports belongs to the integration work. [FAC-558](https://linear.app/factorylevel/issue/FAC-558)
tracks review deadlines, remediation and expiring exceptions. Preserve before/after
evidence for FAC-549 and the FAC-550 walkthrough.
