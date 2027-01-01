# Dependency evidence

FAC-556 provides an offline dependency report and a simulated promotion. **Both are advisory.**
Neither installs packages, fetches from a remote, changes access or releases software.

## See what a change does

```sh
node inferOS/apps/dependency-evidence/cli.ts delta origin/main HEAD
# With separate, already installed checkouts for the two commits
node inferOS/apps/dependency-evidence/cli.ts delta origin/main HEAD ../base-checkout .
```

The command resolves each ref once and reads its committed lockfile and install permissions. Each of
the optional checkout paths defaults to the current directory. A checkout supplies license and script
metadata only if `node_modules/.pnpm/lock.yaml` matches that revision's lockfile byte for byte.
The command records lifecycle command digests and the presence of a native build file. It never prints
the commands or executes them. Local metadata is a comparison aid, with no guarantee of authenticity.

The JSON includes the revisions, a sorted delta, a digest and separate `missing.base` and `missing.head`
lists. A package is direct if a workspace requests it. Importer changes name that workspace and whether
the package runs in development or ships. A license change or an edit to a lifecycle command counts
even at the same version.

| Exit | Meaning |
|---|---|
| 0 | Both inventories have complete metadata and no measured changes. |
| 1 | Both inventories have complete metadata and changes need review. |
| 2 | The comparison failed or is incomplete. Keep any partial findings and restore the missing inputs. |

A single-platform install often lacks packages for other platforms. These still appear under `missing`.
For a complete result, supply both matching inventories with all package metadata available.

The `notInspected` list records two remaining gaps, vendored code and advisories.
The `dependencies` check still decides about advisories and keeps
[inherited and new ones](verification.md#accepting-a-finding) apart.

## See a build being checked

```sh
node inferOS/apps/dependency-evidence/cli.ts walkthrough
pnpm --filter @inferos/core test:run dependency-evidence
```

The walkthrough uses a made-up draft D-17, synthetic package metadata and an ephemeral test signing key.
Each JSON line records the expected and observed outcome of one step. Exit 0 means those outcomes agreed.
An unexpected outcome exits 1. Missing prerequisites exit 2. The focused tests also check the rule names
and count the writes independently.

| Step | Operation | Outcome | Continue at |
|---|---|---|---|
| Library already available and in scope | op-41 | promoted, nobody is asked | |
| Dependency change without a decision | op-42 | blocked | the decision |
| Package missing from the SBOM | op-42 | blocked | the build |
| No provenance | op-42 | unavailable | the build |
| Another artifact | op-42 | blocked | the build |
| Corrected | op-42 | promoted | |
| Repeated | op-42 | already promoted, no second write | |
| Changed content, same operation | op-42 | conflict, no write | |
| Vendored in a gadget, lockfile unchanged | op-43 | blocked | library review |
| Offline helper asks for location | op-44 | blocked | library review |
| Repeated after the library is revoked | op-42 | denied, no write | the base |
| Library removed | op-45 | promoted | |

The [catalog command](curated-libraries.md) reads a disposable Git repository. The reviewed inventory
and catalog belong to the same base commit. The reuse case starts with an inventory that already
contains the helper. The change case starts with one that lacks it. Answers are cached only within a
catalog revision, so repeated steps are faster. The candidate revision is a deterministic synthetic
identifier derived from fixture inputs. Neither ID identifies the working repository.

## What has to agree

[`gate.ts`](../infra/dependency-evidence/gate.ts) compares the submission against separately supplied
baseline and build inventories. It derives the delta from those inventories. The candidate cannot
select its own baseline or workspace. Missing metadata on either side stops simulated promotion,
including for development tools. A known violation blocks even when other evidence is missing.

- **The bill of materials** is CycloneDX 1.6. It has to name every shipped package and all vendored code, with
  the right bytes, license and dependencies, and the digests of the artifact and the lockfile.
- **Provenance** is a signed in-toto statement with a SLSA v1 predicate. The signature is checked before
  anything in it is read. It names the artifact, commit, lockfile, SBOM and builder.
- **The decision** for a dependency change covers one operation, base, head, artifact, exact use and
  set of changes until it expires or is revoked. It cannot excuse a new advisory or a foreign source.
- **Each new direct use** needs a request for its workspace and dependency group. Moving from development
  to production requires a new request. Production uses must be reachable from the selected build.
  The catalog checks the requested target, runtime, export, license, purpose and capabilities. The gate
  compares the approved integrity and license with the selected package. Each distributed target needs
  a separate request and the reviewed bundle digest.

The SBOM omits development tools, which the lockfile digest covers. It may also omit a package on
the reviewed exclusion list. The SBOM must name those exclusions. The demonstration uses none.

A match allows a selection. It gives no access to location, the network or a runtime import.

## Evidence records

A record has digests, revisions, rule names, the library scope, the decision's ID and verdict, and where to
continue. It leaves out the reviewer, their reasons, and messages from tools.

The following retention periods await a maintainer's decision.

| What | Keep |
|---|---|
| Records and human decisions | As long as the artifact can be used, and at least until M0.1 is signed off |
| SBOM and provenance of a promoted build | As long as the artifact can be used |
| Revoked library versions | Always |
| Blocked or made-up builds and their keys | Not at all |

Nothing enforces this yet.

[Security evidence](security-evidence.md) shows how such a record expires and is replaced after a fix.

## What is not proven

- **Build identity.** The SBOM and provenance describe synthetic bytes. A trusted builder must still
  supply independent observations for an actual artifact. No approved builder or real signing key is used.
- **Decisions and advisory data.** The fixture supplies both. The gate compares the reviewer name with
  a list. Authenticating the human decision belongs to FAC-534. There is no live advisory lookup.
- **Use inventory.** The fixture supplies target, runtime, import and bundle facts. Nothing discovers
  undeclared copies or measures a real distribution. Matching lockfiles cannot establish actual usage.
- **Enforcement.** The demo lives outside the [protected files](import-fences.md#protected-files).
  A maintainer must review protection, CI adoption, retention and exception handling before sign-off.
  FAC-549 needs evidence from the actual candidate. A synthetic walkthrough does not supply it.
