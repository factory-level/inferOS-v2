import type { Answer } from "./scope";

export type CloudflareError = { code: number; message: string };

/** The JSON Cloudflare answered with, or undefined. */
export async function jsonOf({ body }: Answer): Promise<unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(await body));
  } catch {
    return undefined;
  }
}

/**
 * Cloudflare's own explanation of a refusal, when it sent one. `cf` acts on the code: 10007 on a
 * 404 is a Worker that is not there. The rest of the answer can hold values, and is left out.
 */
export async function errorsOf(answer: Answer): Promise<CloudflareError[]> {
  const { errors } = ((await jsonOf(answer)) ?? {}) as { errors?: unknown };
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((error: Partial<CloudflareError> | null) =>
    typeof error?.code === "number" && typeof error.message === "string"
      ? [{ code: error.code, message: error.message }]
      : [],
  );
}
