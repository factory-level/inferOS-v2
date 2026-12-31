# Duplicate check

Enforces law 2, `inferOS-workflow-02-no-duplicates`. It compares functions in
`inferOS/` by meaning with every function in the repository, upstream included,
so a copy is found even after renaming and restructuring.

The code is in [`inferOS/tooling/duplicates/`](../tooling/duplicates).

> Status: written, not yet run. Commands, calibration and timings are added once
> the shared package from FAC-493 is in place.

## When it finds a match

1. Open both functions. If the existing one does the job, call it and delete yours.
2. If yours needs a little more, extend the existing one, unless it is upstream
   code: wrap that from `infra/` instead.
3. If both should exist, for example because a domain may not import upstream
   code, add the printed entry to
   [`accepted.json`](../tooling/duplicates/accepted.json) with a reason. A person
   reviews it in the pull request.

An entry stops applying when either function is changed, moved or renamed.

## Exit codes

- `0`: no duplicates
- `1`: at least one duplicate
- `2`: incomplete. The model is missing, the index is damaged or cold, or a file
  does not parse. This is never a pass.

## What it does not see

- Functions with very small bodies, and unnamed callbacks on their own
- Tests, declarations, and generated, vendored or bundled-blueprint code
- The end of long functions: only the first 512 tokens are compared
- JavaScript files

## Where things are kept

The index and the model live in one cache folder per device, outside the
repository: `~/.cache/inferos/duplicates`, or `INFEROS_DUPLICATES_CACHE`. The index
maps function contents to vectors and holds no paths, so all worktrees share it.
Paths are read from the working tree on every run.

## Why a SQLite file and not pgvector

pgvector finds nearest neighbours in tables too large to scan, and lets many
machines share them. This index is one device's cache of a few tens of thousands
of vectors, small enough to compare in full, which is also exact. pgvector would
add a database server to every device and CI job. Storage sits behind the
`VectorStore` interface, so this can change without touching the rules.
