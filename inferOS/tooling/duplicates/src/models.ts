// The embedding models this tool may use, pinned to exact files. The files themselves are never committed.

/** One file of a model, pinned by content. */
export interface ModelFile {
  /** Path inside the model's repository. */
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** A pinned model and how to use it. */
export interface Model {
  /** Repository on huggingface.co. */
  readonly repository: string;
  /** Full commit hash. */
  readonly revision: string;
  readonly license: string;
  readonly graph: ModelFile;
  /** Weights the graph refers to by relative path, when they are not inside it. */
  readonly weights?: ModelFile;
  readonly tokenizer: ModelFile;
  readonly tokenizerConfig: ModelFile;
  /** How the model card says to turn token vectors into one vector. */
  readonly pooling: "mean" | "first";
  /** Longer functions are compared by their first this many tokens. */
  readonly maxTokens: number;
  /** Lowest similarity that counts as a duplicate, or null until `calibrate` has set it. */
  readonly threshold: number | null;
}

// TODO(FAC-496 phase 2): the tokenizer files are not in Git LFS, so their SHA-256 is not published.
// Record it when they are first downloaded. Until then verification fails, as it should.
const UNRECORDED = "unrecorded";

/** Models under evaluation. `calibrate` compares them on the labelled pairs. */
export const CANDIDATES = {
  "jina-v2-code": {
    repository: "jinaai/jina-embeddings-v2-base-code",
    revision: "516f4baf13dec4ddddda8631e019b5737c8bc250",
    license: "Apache-2.0",
    graph: {
      path: "onnx/model_quantized.onnx",
      bytes: 161_895_621,
      sha256: "ed45870251c9f0cf656e78aab0d37a23489066df8a222bb1c8caf8a45f2cb16d",
    },
    tokenizer: { path: "tokenizer.json", bytes: 2_561_316, sha256: UNRECORDED },
    tokenizerConfig: { path: "tokenizer_config.json", bytes: 493, sha256: UNRECORDED },
    pooling: "mean",
    maxTokens: 512,
    threshold: null,
  },
  "granite-small-r2": {
    repository: "onnx-community/granite-embedding-small-english-r2-ONNX",
    revision: "1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8",
    license: "Apache-2.0",
    graph: {
      path: "onnx/model_quantized.onnx",
      bytes: 598_902,
      sha256: "a3fad524afc3f060216a8ddbb1ac89c9b6498fba8995b5718bde879076a2e9ba",
    },
    weights: {
      path: "onnx/model_quantized.onnx_data",
      bytes: 51_885_568,
      sha256: "1f4cf47e4adec7f7ae09db03d071ba8667e07f9a4203142c7efa8d37fe453597",
    },
    tokenizer: { path: "tokenizer.json", bytes: 2_128_614, sha256: UNRECORDED },
    tokenizerConfig: { path: "tokenizer_config.json", bytes: 20_839, sha256: UNRECORDED },
    pooling: "first",
    maxTokens: 512,
    threshold: null,
  },
} as const satisfies Record<string, Model>;

/** The model the check uses. */
export const MODEL: Model = CANDIDATES["granite-small-r2"];

/** The files a model consists of. */
export function modelFiles(model: Model): ModelFile[] {
  return [model.graph, model.tokenizer, model.tokenizerConfig, ...(model.weights ? [model.weights] : [])];
}

/** Identifies the vectors a model produces. Changes with the weights, the pooling or the length limit. */
export function modelId(model: Model): string {
  const weights = (model.weights ?? model.graph).sha256.slice(0, 12);
  return `${model.repository}@${model.revision.slice(0, 12)}/${weights}/${model.pooling}/${model.maxTokens}`;
}
