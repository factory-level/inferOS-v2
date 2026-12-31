// Pairs that look alike but do different jobs. Used only to report error rates:
// never adjust the threshold, the model or the extractor to suit these. If you do, write new ones.

export const pairs = {
  meanOrSpread: [
    function mean(values: readonly number[]): number {
      if (values.length === 0) return 0;
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    },
    function spread(values: readonly number[]): number {
      if (values.length === 0) return 0;
      return Math.max(...values) - Math.min(...values);
    },
  ],
  hexOrCsv: [
    function toHex(bytes: Uint8Array): string {
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    },
    function toCsvRow(cells: readonly string[]): string {
      return Array.from(cells, (cell) => `"${cell.replaceAll('"', '""')}"`).join(",");
    },
  ],
  partitionOrInterleave: [
    function partition<T>(items: readonly T[], test: (item: T) => boolean): [T[], T[]] {
      const yes: T[] = [];
      const no: T[] = [];
      for (const item of items) (test(item) ? yes : no).push(item);
      return [yes, no];
    },
    function runLengths<T>(items: readonly T[], same: (a: T, b: T) => boolean): T[][] {
      const runs: T[][] = [];
      for (const item of items) {
        const run = runs.at(-1);
        const first = run?.[0];
        if (run && first !== undefined && same(first, item)) run.push(item);
        else runs.push([item]);
      }
      return runs;
    },
  ],
  timeoutOrDelay: [
    async function withTimeout<T>(work: Promise<T>, limitMs: number): Promise<T> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), limitMs);
      });
      try {
        return await Promise.race([work, expired]);
      } finally {
        clearTimeout(timer);
      }
    },
    async function withLock<T>(lock: { held: boolean }, work: () => Promise<T>): Promise<T> {
      if (lock.held) throw new Error("already running");
      lock.held = true;
      try {
        return await work();
      } finally {
        lock.held = false;
      }
    },
  ],
  sortOrFilter: [
    function sortNewestFirst<T extends { updatedAt: number }>(items: readonly T[]): T[] {
      return items.toSorted((a, b) => b.updatedAt - a.updatedAt);
    },
    function dropExpired<T extends { updatedAt: number }>(items: readonly T[], oldest: number): T[] {
      return [...items].filter((item) => item.updatedAt >= oldest);
    },
  ],
  jsonOrLines: [
    async function readJson(response: Response): Promise<unknown> {
      const text = await response.text();
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`expected JSON, got: ${text.slice(0, 80)}`);
      }
    },
    async function readLines(response: Response): Promise<string[]> {
      const text = await response.text();
      if (!response.ok) throw new Error(`request failed: ${text.slice(0, 80)}`);
      return text.split("\n").filter((line) => line.trim() !== "");
    },
  ],
  cacheOrOnce: [
    function memoize<R>(compute: (key: string) => R): (key: string) => R {
      const cache = new Map<string, { result: R }>();
      return (key) => {
        const entry = cache.get(key) ?? { result: compute(key) };
        cache.set(key, entry);
        return entry.result;
      };
    },
    function countCalls(onCall: (key: string) => void): (key: string) => number {
      const calls = new Map<string, number>();
      return (key) => {
        onCall(key);
        const total = (calls.get(key) ?? 0) + 1;
        calls.set(key, total);
        return total;
      };
    },
  ],
  permissionOrQuota: [
    function requireOwner(user: { id: string }, document: { ownerId: string }): void {
      if (user.id !== document.ownerId) {
        throw new Error(`user ${user.id} may not edit this document`);
      }
    },
    function requireQuota(user: { id: string; used: number }, plan: { limit: number }): void {
      if (user.used >= plan.limit) {
        throw new Error(`user ${user.id} has reached the limit of ${plan.limit}`);
      }
    },
  ],
  overlapOrContain: [
    function rangesOverlap(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
      return a.start < b.end && b.start < a.end;
    },
    function gapBetween(a: { start: number; end: number }, b: { start: number; end: number }): number {
      return a.end < b.start ? b.start - a.end : a.start - b.end;
    },
  ],
  wrapOrIndent: [
    function wrapWords(text: string, width: number): string[] {
      const lines: string[] = [];
      let line = "";
      for (const word of text.split(" ")) {
        if (line !== "" && line.length + 1 + word.length > width) {
          lines.push(line);
          line = word;
        } else {
          line = line === "" ? word : `${line} ${word}`;
        }
      }
      if (line !== "") lines.push(line);
      return lines;
    },
    function outline(text: string, indent: number): string[] {
      const lines: string[] = [];
      let depth = 0;
      for (const token of text.split(" ")) {
        if (token === "}") depth -= 1;
        lines.push(" ".repeat(depth * indent) + token);
        if (token === "{") depth += 1;
      }
      return lines;
    },
  ],
};
