// Runs the embedding model on this device with ONNX Runtime.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { verifiedModelDirectory } from "./model-files.ts";
import { z } from "zod";
import { type Model, modelId } from "./models.ts";
import { type Embedder, IncompleteCheckError } from "./ports.ts";

// Otherwise ONNX Runtime reports its use to Microsoft. It reads this when the first session starts.
process.env["ORT_DISABLE_TELEMETRY"] = "1";

const TOKEN_VECTORS = "last_hidden_state";

/** Leaves room for whatever else the device is doing, such as other agents and their tests. */
const MAX_THREADS = 3;

/** The tokenizer library checks the rest. The files are pinned by checksum. */
const tokenizerFile = z.record(z.string(), z.unknown());

/** Averages the token vectors, as the model card asks, and scales the result to unit length. */
export function pool(tokens: Float32Array, dimensions: number): Float32Array {
  const count = tokens.length / dimensions;
  const vector = new Float32Array(dimensions);
  for (let token = 0; token < count; token++) {
    for (let i = 0; i < dimensions; i++) {
      vector[i] = (vector[i] ?? 0) + (tokens[token * dimensions + i] ?? 0);
    }
  }
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length === 0) {
    throw new IncompleteCheckError("the embedding model returned an unusable vector");
  }
  return vector.map((value) => value / length);
}

async function load(cache: string, model: Model): Promise<(text: string) => Promise<Float32Array>> {
  const directory = await verifiedModelDirectory(cache, model);
  const json = async (path: string) => {
    const value: unknown = JSON.parse(await readFile(join(directory, path), "utf8"));
    return tokenizerFile.parse(value);
  };
  const tokenizer = new Tokenizer(await json(model.tokenizer.path), await json(model.tokenizerConfig.path));
  const session = await InferenceSession.create(join(directory, model.graph.path), {
    intraOpNumThreads: MAX_THREADS,
  });
  if (!session.outputNames.includes(TOKEN_VECTORS)) {
    throw new IncompleteCheckError(`the model has no ${TOKEN_VECTORS} output, only ${session.outputNames.join(", ")}`);
  }

  // One function per run. Quantized models scale by the largest value in a batch, so batching would
  // make a vector depend on its neighbours, and the same function could pass or fail by chance.
  return async (text) => {
    const { ids } = tokenizer.encode(text);
    // Keep the closing token when cutting a long function short.
    const kept = ids.length > model.maxTokens ? [...ids.slice(0, model.maxTokens - 1), ...ids.slice(-1)] : ids;
    const tensor = (value: (id: number) => number) =>
      new Tensor("int64", BigInt64Array.from(kept, (id) => BigInt(value(id))), [1, kept.length]);
    const inputs: Record<string, Tensor> = { input_ids: tensor((id) => id), attention_mask: tensor(() => 1) };
    if (session.inputNames.includes("token_type_ids")) inputs["token_type_ids"] = tensor(() => 0);

    const output = (await session.run(inputs, [TOKEN_VECTORS]))[TOKEN_VECTORS];
    const dimensions = output?.dims.at(-1);
    if (!(output?.data instanceof Float32Array) || dimensions === undefined) {
      throw new IncompleteCheckError("the embedding model returned an unexpected type");
    }
    return pool(output.data, dimensions);
  };
}

/** An embedder that verifies and loads the model when it is first needed, and not before. */
export function createOnnxEmbedder(cache: string, model: Model): Embedder {
  let loading: ReturnType<typeof load> | undefined;
  return {
    modelId: modelId(model),
    async embed(text) {
      loading ??= load(cache, model);
      return (await loading)(text);
    },
  };
}
