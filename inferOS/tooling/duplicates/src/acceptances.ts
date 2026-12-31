// Reads the reviewed exceptions in accepted.json.

import { z } from "zod";
import type { Acceptance } from "./matching.ts";
import { IncompleteCheckError } from "./ports.ts";

const functionName = z.string().regex(/^[^#]+#.+$/, "expected path/to/file.ts#symbol");
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/, "expected a SHA-256 fingerprint");

const acceptedFile = z.strictObject({
  accepted: z.array(
    z.strictObject({
      functions: z.tuple([functionName, functionName]),
      fingerprints: z.tuple([fingerprint, fingerprint]),
      reason: z.string().trim().min(10, "say why both functions should exist"),
    }),
  ),
});

/** Parses accepted.json. A malformed file makes the check incomplete rather than silently accepting nothing. */
export function parseAcceptances(json: string): Acceptance[] {
  try {
    return acceptedFile.parse(JSON.parse(json)).accepted;
  } catch (error) {
    const detail = error instanceof z.ZodError ? z.prettifyError(error) : "it is not valid JSON";
    throw new IncompleteCheckError(`accepted.json cannot be read: ${detail}`, { cause: error });
  }
}
