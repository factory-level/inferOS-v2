# Critical domains

A domain is a folder in `inferOS/domains/`. A critical one holds rules whose failure would harm a
person or their data, so it needs requirements, a contract, property tests, saved regressions and
mutation tests.

The [registry](../tooling/critical-domains/registry.ts) lists every domain. It and the suites are
[protected files](import-fences.md#protected-files), so a person approves each change.

The [development guide](development.md#checks) has the command that compares the registry with the file
tree. The contract, [acceptance](acceptance-tests.md), regression and [mutation](test-the-tests.md)
commands each cover every critical domain. To run one implementation of a domain, add
`--domain parcel-fixture memory`. A name alone means drafts. The mutation command takes only
`--domain parcel-fixture`.

## Rules

1. Every folder in `domains/` is classified by a person, with a reason: `critical` or `supporting`.
2. A critical domain is registered once. The contract, acceptance, regression and mutation commands
   all read that registration.
3. The check lists domains, storage adapters, source files and requirement files from the file tree
   and compares them with the registry. What is missing from the registry fails. The source files
   include every library in `libs/` that the domain imports, so moving a rule there does not hide it.
4. A suite that is skipped, empty or cannot load has no verdict, which is not a pass.
5. A person reviews every exception: a `supporting` domain, a file left out of mutation tests and a
   domain without storage.

### A domain without storage

Some domains only decide, and keep nothing. They register as `pure`, with a reason, and not with an
empty list of implementations, which fails. The domain itself is then the one implementation, and
every suite still has to run against it. A `pure` domain fails the check if it has an `adapter.ts` or
a folder of its own name in `infra/`.

## The example

[`domains/parcel-fixture`](../domains/parcel-fixture/index.ts) is a made-up second domain. It proves
that the checks are not written around drafts. No product code uses it. Delete it once a real second
domain is registered.

| Kind of rule | In the example | When it is broken |
|---|---|---|
| Refined input | A `ParcelId` and a `CourierId` have their own type and prefix | `invalid_payload`, before any write |
| Precondition | A table says which state each state may follow | `invalid_transition`, before any write |
| Precondition | Only the courier who holds a parcel can deliver it | `wrong_courier`, before any write |
| Postcondition | The parcel is read back inside the transaction | It throws, and the store keeps nothing |

The postcondition catches a store that keeps the wrong thing. It cannot catch one that also lies when
the parcel is read back. The contract has to look at stored data for that.

The tests beside this code are ordinary unit tests. They do not stand in for the contract and
acceptance suites, which are protected so that a code change cannot quietly change what is expected.

## How the Location Gatekeeper will register

This is for FAC-509. Nothing about places is built yet.

**The check does not see `packages/gatekeeper-*`.** It reads only `inferOS/domains/` and the adapters
in `inferOS/infra/`. Rules written inside a Gatekeeper package would be invisible to it, with no
failure to say so. So:

- **Rules go in `domains/places/`:** place IDs, telling two units at one address apart, ambiguous
  matches, ownership and who may read or update a place. Callers import its `index.ts`.
- **Storage goes in `infra/places/`,** through `domains/places/adapter.ts`.
- **The Gatekeeper stays thin.** It handles the upstream interface, observation logging and write
  approval, and asks `domains/places` for each decision. Upstream packages may not import from
  `inferOS/`, so decide where the Worker lives before writing it. See
  [extension points](extension-points.md).

Then register `places` as critical with:

- **Requirements** for at least these: an ID survives a changed label, a retry creates no duplicate,
  two units are never merged silently, a second account can neither read nor update, and a revoked
  grant stops the next read
- **Implementations:** each store, with its adapter file
- **Broken implementations** that each requirement must catch, such as one that merges by address and
  one that ignores a revoked grant
- **Property tests, regressions and mutation targets,** as for drafts

That no app receives a provider credential is a rule about the Gatekeeper's own interface. This check
cannot show it, so it needs a test where the Worker lives.
