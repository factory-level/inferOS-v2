import { homedir } from "node:os";
import { join } from "node:path";

/**
 * The folder holding the index and the model. It is outside the repository so that all worktrees on
 * a device share it and Git never sees it. `INFEROS_DUPLICATES_CACHE` moves it, for CI or a sandbox.
 */
export function cacheDirectory(): string {
  const base = process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache");
  return process.env["INFEROS_DUPLICATES_CACHE"] || join(base, "inferos", "duplicates");
}
