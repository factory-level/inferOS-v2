// The embedding model, pinned to exact files. The files themselves are never committed.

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
  readonly tokenizer: ModelFile;
  readonly tokenizerConfig: ModelFile;
  /** Longer functions are compared by their first this many tokens. */
  readonly maxTokens: number;
  /** Lowest similarity that counts as a duplicate, or null until it has been calibrated. */
  readonly threshold: number | null;
}

/**
 * The model the check uses. Hugging Face publishes the SHA-256 of the graph. The tokenizer files have
 * none, so those hashes are ours, recorded at first download from the pinned revision.
 *
 * inferOS/docs/duplicates.md explains the choice of model and threshold. Changing either means
 * calibrating again.
 */
export const MODEL: Model = {
  repository: "jinaai/jina-embeddings-v2-base-code",
  revision: "516f4baf13dec4ddddda8631e019b5737c8bc250",
  license: "Apache-2.0",
  graph: {
    path: "onnx/model_quantized.onnx",
    bytes: 161_895_621,
    sha256: "ed45870251c9f0cf656e78aab0d37a23489066df8a222bb1c8caf8a45f2cb16d",
  },
  tokenizer: {
    path: "tokenizer.json",
    bytes: 2_561_316,
    sha256: "b01c78a902aa4facb2f47f95449f48e2f7bbfea5d2472ee2f6ce92323c6f86e5",
  },
  tokenizerConfig: {
    path: "tokenizer_config.json",
    bytes: 493,
    sha256: "f477aeb15ff9f78d3c1ddf2361d2b0b8b20cf55220f839f29a37f3a18efddd89",
  },
  maxTokens: 512,
  threshold: 0.88,
};

/** The files a model consists of. */
export function modelFiles(model: Model): ModelFile[] {
  return [model.graph, model.tokenizer, model.tokenizerConfig];
}

/** Identifies the vectors a model produces. Changes with the weights, the pooling or the length limit. */
export function modelId(model: Model): string {
  return `${model.repository}@${model.revision.slice(0, 12)}/${model.graph.sha256.slice(0, 12)}/mean/${model.maxTokens}`;
}
