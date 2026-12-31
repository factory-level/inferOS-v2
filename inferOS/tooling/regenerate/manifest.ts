import { z } from 'zod'

export const MANIFEST_NAME = 'generated.manifest.json'

const text = z.string().min(1)
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)

/** Rendered from a spec by one of our generators, so the same input always gives the same bytes. */
const rendered = z.strictObject({
  kind: z.literal('rendered'),
  output: text,
  spec: text,
  generator: text,
  generatorRevision: z.int().min(1),
  template: text,
  command: text,
})

/** Written by a model, so it is judged by what it does. The hashes tie it to its provenance. */
const recorded = z.strictObject({
  kind: z.literal('recorded'),
  output: text,
  /** True when the output only stands in for a model's and no model was called. */
  synthetic: z.boolean(),
  model: text,
  modelRevision: text,
  prompt: text,
  promptSha256: sha256,
  outputSha256: sha256,
  /** The export to call, and a handwritten file of inputs with the results they must give. */
  behavior: z.strictObject({ export: text, cases: text }),
  command: text,
})

/** Lists every file in the `generated/` folder beside it. Paths are relative to the manifest. */
export const manifest = z.strictObject({
  version: z.literal(1),
  outputs: z.array(z.discriminatedUnion('kind', [rendered, recorded])).min(1),
})

export const behaviorCases = z.array(z.strictObject({ input: z.string(), expected: z.string() })).min(1)

export type Manifest = z.infer<typeof manifest>
export type Output = Manifest['outputs'][number]
export type RenderedOutput = Extract<Output, { kind: 'rendered' }>
export type RecordedOutput = Extract<Output, { kind: 'recorded' }>
