// Embeddings in one SQLite file per device, shared by all of its worktrees.
//
// Rows are keyed by content, not by location, so worktrees on different branches can use the same
// file. Unused rows are harmless; they are removed once nothing has read them for a while.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { IncompleteCheckError, type VectorStore } from "./ports.ts";

/** Rows that no run has read for this long are deleted. */
const KEEP_DAYS = 30;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS vectors (
    model TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    vector BLOB NOT NULL,
    used_on INTEGER NOT NULL,
    PRIMARY KEY (model, fingerprint)
  ) WITHOUT ROWID, STRICT
`;

const today = () => Math.floor(Date.now() / 86_400_000);

function unavailable(path: string, cause: unknown): IncompleteCheckError {
  return new IncompleteCheckError(`the index at ${path} cannot be used. If it is damaged, delete it and index again.`, {
    cause,
  });
}

/** Copies out of SQLite's buffer, which need not be aligned for 32-bit floats. */
function toVector(blob: Uint8Array): Float32Array {
  return new Float32Array(Uint8Array.from(blob).buffer);
}

/** Opens the store, creating it if needed. Throws {@link IncompleteCheckError} if it cannot be used. */
export function openSqliteStore(path: string): VectorStore {
  let db: DatabaseSync;
  try {
    mkdirSync(dirname(path), { recursive: true });
    db = new DatabaseSync(path);
    // Several agents may check at once: readers do not block, and writers wait for each other.
    db.exec("PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL");
    db.exec(SCHEMA);
    db.prepare("DELETE FROM vectors WHERE used_on < ?").run(today() - KEEP_DAYS);
  } catch (error) {
    throw unavailable(path, error);
  }

  const attempt = <T>(action: () => T): T => {
    try {
      return action();
    } catch (error) {
      throw unavailable(path, error);
    }
  };

  const transaction = (action: () => void) =>
    attempt(() => {
      db.exec("BEGIN IMMEDIATE");
      try {
        action();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });

  return {
    read(modelId, fingerprints) {
      const found = new Map<string, Float32Array>();
      const stale: string[] = [];
      attempt(() => {
        const select = db.prepare("SELECT vector, used_on FROM vectors WHERE model = ? AND fingerprint = ?");
        for (const fingerprint of fingerprints) {
          const row = select.get(modelId, fingerprint);
          if (!row) continue;
          found.set(fingerprint, toVector(row["vector"] as Uint8Array));
          if (row["used_on"] !== today()) stale.push(fingerprint);
        }
      });
      if (stale.length > 0) {
        transaction(() => {
          const touch = db.prepare("UPDATE vectors SET used_on = ? WHERE model = ? AND fingerprint = ?");
          for (const fingerprint of stale) touch.run(today(), modelId, fingerprint);
        });
      }
      return found;
    },
    write(modelId, vectors) {
      transaction(() => {
        const insert = db.prepare("INSERT OR REPLACE INTO vectors (model, fingerprint, vector, used_on) VALUES (?, ?, ?, ?)");
        for (const [fingerprint, vector] of vectors) {
          insert.run(modelId, fingerprint, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), today());
        }
      });
    },
    [Symbol.dispose]() {
      db.close();
    },
  };
}
