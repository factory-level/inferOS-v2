# Duplicate check

Law 2, `inferOS-workflow-02-no-duplicates`: functions in `inferOS/` are compared by
meaning with every function in the repository, upstream included, so a copy can be
found after renaming and restructuring.

## Check

```sh
node inferOS/tooling/duplicates/src/cli.ts download              # once per device: the model, 165 MB
node inferOS/tooling/duplicates/src/cli.ts index                 # once per device: slow, can be resumed
node inferOS/tooling/duplicates/src/cli.ts check --changed main  # files changed since main
node inferOS/tooling/duplicates/src/cli.ts check --all           # everything in inferOS/
```

It exits 0 when clean, 1 when it finds a duplicate and 2 when it could not reach a
verdict, which is not a pass. That covers a missing model, a damaged index and a file
that does not parse. With `--changed` it also covers an index missing more than 200
functions, so that an edit hook never waits for a first index. `--max-new` changes
that limit and `--json` prints the result for other programs.

## When it finds a match

1. Open both functions. If the existing one does the job, call it and delete yours.
2. If yours needs a little more, extend the existing one, unless it is upstream
   code: wrap that from `infra/` instead.
3. If both should exist, for example because a domain may not import upstream code,
   add the printed entry to [`accepted.json`](../tooling/duplicates/accepted.json)
   with a reason. A person reviews it in the pull request.

An entry stops applying when either function is changed, moved or renamed.

A line that starts with `note: near the limit` does not fail the check. That pair scores
up to 0.013 below the limit here and may be above it in CI, whose answer counts. Read
the two functions now and treat a real copy as above.

## How far to trust it

It catches most copies, not all, and some matches are false. On 20 labelled pairs that
played no part in choosing the threshold, it found 8 of 10 copies and also reported 2
of 10 lookalikes. One of the two it missed, `stripPrefix`, is below the size limit. On the
52 pairs used for tuning, it found 19 of 26 copies and reported 6 of 26 lookalikes. The
pairs were written to be hard, and the samples are small.
`node inferOS/tooling/duplicates/src/calibrate.ts` prints every score.

On real code, expect false alarms. The first full check flagged 10 functions in
`inferOS/`. Two were copies of another function and two were test cases, which are
now skipped. The other six only looked alike.

It does not see:

- functions whose body has fewer than 20 syntax nodes, about one expression, and unnamed
  callbacks on their own
- tests, declarations, and generated, vendored or bundled-blueprint code. In
  `inferOS/tooling/`, a file that imports an assertion library counts as a test
- the end of long functions: only the first 512 tokens are compared, which cuts
  short about 3% of them
- JavaScript files

## Different processors, different scores

The same function gets slightly different numbers on processors with AVX-512 and
without it. We compared this machine with 14 CI machines on 31 December 2026 (UTC). Every
machine without AVX-512, this one included, gave identical numbers, and so did every
machine with it. GitHub hands out both kinds, so CI can also disagree with itself, and
an index keeps the numbers of the machine that built it.

No ONNX Runtime setting we tried removed the difference: precision mode, one thread,
less or no graph optimization, no prepacking. The WebAssembly build may give the same
numbers everywhere, which we did not test. It took about five times as long per
function here, 164 ms against 33 ms.

So 0.88 stays the only limit that fails, and pairs down to 0.867 are listed as notes.
Among the 97 pairs in `inferOS/` that score 0.84 or more, 95% moved by at most 0.013
between the two kinds; the most was 0.022. One pair crossed the limit: `openEditor` and
`createDraftModel`, 0.878 without AVX-512 and 0.882 with it. A pair that moves
further than 0.013 can still fail in CI without a note here.

## Demonstration

Each command uses the real model on copies of real upstream files, and shows a passing
case and a failing one:

```sh
node inferOS/tooling/duplicates/demo.ts rename      # a restructured copy fails, a lookalike passes
node inferOS/tooling/duplicates/demo.ts stale       # moved and deleted functions
node inferOS/tooling/duplicates/demo.ts incomplete  # no model, no index, damaged index
```

## The cache folder

The model and the index are in `~/.cache/inferos/duplicates`, or in
`$XDG_CACHE_HOME/inferos/duplicates` if that is set. `INFEROS_DUPLICATES_CACHE`
overrides both. The folder is outside the repository, so Git never sees it and all
worktrees share it. Several checks can use and extend it at once.

Expect about 165 MB for the model and 100 MB for the index. To start again, stop any
running check and delete the folder: `rm -r ~/.cache/inferos/duplicates`.

The index maps the content of files and functions to parsed functions and vectors.
It holds no paths: those are read from the working tree on every run, so a moved or
deleted function cannot leave a stale match. Entries unused for 30 days are removed.

## Speed

Measured on 30 December 2026 with three threads, with other work running on the
same machine. It has not been measured on a quiet one.

| Step | Time |
|---|---|
| First index: 18,224 functions | 55 min 36 s |
| Check after editing one function | 3.4 to 4.1 s |
| `check --all` | 17 to 29 s |

The first index skips functions below the size limit, tests, generated and vendored
code, and identical functions. Comparing only the
first 256 tokens would take a little over half the time, but would cut short many more
functions, so it was not done.

## Choices

**Model:** [`jina-embeddings-v2-base-code`](https://huggingface.co/jinaai/jina-embeddings-v2-base-code),
quantized, Apache-2.0. It runs on this device. ONNX Runtime, which runs it, contacts Microsoft for
telemetry unless `ORT_DISABLE_TELEMETRY` is 1, which the check sets for itself. Its maker
marks it deprecated in favour of newer models, but IBM's newer
`granite-embedding-small-english-r2`, also quantized, could barely tell the labelled
copies from the lookalikes: it ranked a copy above a lookalike 52% of the time, against
80% for Jina.

**Checksums:** every file is pinned to a commit and a SHA-256 in
[`models.ts`](../tooling/duplicates/src/models.ts) and verified each time the model is
loaded. The vendor publishes the hash of the model itself. The two tokenizer hashes are
ours, recorded at first download.

**Threshold, 0.88:** at first 0.92, which missed too many copies. Among the functions
in `inferOS/` at the time, matches between 0.88 and 0.92 included real ones, such as the same transaction code in
two stores (0.885). A higher threshold gives fewer false alarms and misses more copies.
If you change the model, the threshold or how functions are read, move the pairs in
`calibration/report/` to `calibration/tune/` and write new ones before scoring them.

**Size limit, 20 syntax nodes:** chosen from the labelled pairs and the size of the
repository's functions, before looking at which matches it would remove. Bodies below it
are about one expression, and many of those are alike by chance. It drops 18% of the
functions but only about 4% of the indexing work, because they are short. Of the 36
labelled copies it gives up 3: `clamp`, which was missed anyway, `slug` and
`stripPrefix`. Every other labelled copy that was found before is still found. A limit
of 25 would have given up 7, including `escapeMarkup`.

**One function at a time:** a quantized model scales its numbers by the largest in the
batch, so in a batch the same function could score differently next to other functions.

**SQLite, not pgvector:** pgvector finds neighbours in tables too large to scan and
lets many machines share them. This is one device's cache of about 18,000 vectors,
small enough to compare in full, which is also exact. pgvector would add a database
server to every device and CI job. This was decided from the size of the data, not from
a benchmark of pgvector. Storage sits behind the `IndexStore` interface, so it can
change without touching the rules.
