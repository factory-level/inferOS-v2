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

// Hugging Face publishes a SHA-256 for the graphs and weights. The tokenizer files have none, so those
// hashes are ours, recorded at first download from the pinned revision.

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
    tokenizer: { path: "tokenizer.json", bytes: 2_561_316, sha256: "b01c78a902aa4facb2f47f95449f48e2f7bbfea5d2472ee2f6ce92323c6f86e5" },
    tokenizerConfig: { path: "tokenizer_config.json", bytes: 493, sha256: "f477aeb15ff9f78d3c1ddf2361d2b0b8b20cf55220f839f29a37f3a18efddd89" },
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
    tokenizer: { path: "tokenizer.json", bytes: 2_128_614, sha256: "feeb83348dcb033bc6b9d2e1f7906ca9eb2d122845000c9416d894d7c2927149" },
    tokenizerConfig: { path: "tokenizer_config.json", bytes: 20_839, sha256: "ce06781b38bb393db68c9e0709bddd31ef5d88f2c6fbb3fd9f369778fb85e451" },
    pooling: "first",
    maxTokens: 512,
    threshold: null,
  },
} as const satisfies Record<string, Model>;

/** The model the check uses. */
export const MODEL: Model = CANDIDATES["jina-v2-code"];

/** The files a model consists of. */
export function modelFiles(model: Model): ModelFile[] {
  return [model.graph, model.tokenizer, model.tokenizerConfig, ...(model.weights ? [model.weights] : [])];
}

/** Identifies the vectors a model produces. Changes with the weights, the pooling or the length limit. */
export function modelId(model: Model): string {
  const weights = (model.weights ?? model.graph).sha256.slice(0, 12);
  return `${model.repository}@${model.revision.slice(0, 12)}/${weights}/${model.pooling}/${model.maxTokens}`;
}
