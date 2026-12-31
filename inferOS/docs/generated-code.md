# Generated code

Law 6, `inferOS-workflow-06-regenerate`: never hand-edit a generated file. Fix what
it is generated from, then regenerate. This covers only files listed in a
`generated.manifest.json`, not everything an agent writes.

## Fix a generated file

Run these from the repository root.

```sh
# After changing the spec: rewrite the generated files
node inferOS/tooling/regenerate/cli.ts
# Do they match their sources? Writes nothing
node inferOS/tooling/regenerate/cli.ts --check
```

Both exit 0 when everything matches, 1 on a violation and 2 when they could not run,
which is not a pass.

## Layout

The worked example is [`apps/draft-form/`](../apps/draft-form/), a form for
[saving a draft](save-draft.md).

- `generated.manifest.json`: every generated file, its source and its command
- `generated/`: those files and nothing else. A file that is not listed is reported,
  never deleted.
- Beside them: specs, prompts, adapters and tests, all handwritten

A manifest can only list files in its own folder. Upstream's generated files, such as
`wrangler.jsonc` and `worker-configuration.d.ts`, keep upstream's generators and checks.

## Two kinds of output

**`rendered`** files come from a spec and a template in
[`tooling/regenerate/generators/`](../tooling/regenerate/generators/). The check renders
them again and compares every byte. If you change what a template writes, raise its
`revision`, and `generatorRevision` in each manifest that uses it.

**`recorded`** files were written by a model, which may answer differently each time.
The manifest keeps the model, its revision, and hashes of the prompt and the output.
The check never calls a model. It compares the hashes, then runs the code against
handwritten cases. To replace one, change the prompt, have the model write the file
again, and record it:

```sh
node inferOS/tooling/regenerate/cli.ts record <manifest> <output> --revision <model revision>
```

Recording is refused if a case fails. The example, `suggest-title.ts`, is marked
`synthetic`: no model was called to make it.

The hashes catch accidental edits. They cannot catch someone who edits the file and
then records it, so a manifest change needs review.

## See it work

```sh
# Passing and known-bad cases, on throwaway copies
node inferOS/tooling/regenerate/demo.ts
# Regenerate in an export of the last commit, then run the form's own tests
node inferOS/tooling/regenerate/clean-checkout.ts
# The same with a hand-edited file: exits 1
node inferOS/tooling/regenerate/clean-checkout.ts --known-bad
```
