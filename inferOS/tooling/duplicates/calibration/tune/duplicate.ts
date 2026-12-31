// Pairs that do the same job with different names and structure. Used to choose the threshold.

export const pairs = {
  clamp: [
    function limitToRange(value: number, low: number, high: number): number {
      return Math.min(Math.max(value, low), high);
    },
    function keepWithin(input: number, floor: number, ceiling: number): number {
      if (input < floor) return floor;
      if (input > ceiling) return ceiling;
      return input;
    },
  ],
  groupByKey: [
    function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
      const groups = new Map<string, T[]>();
      for (const item of items) {
        const key = keyOf(item);
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
      }
      return groups;
    },
    function bucket<Row>(rows: readonly Row[], label: (row: Row) => string): Map<string, Row[]> {
      return rows.reduce((buckets, row) => {
        const name = label(row);
        buckets.set(name, [...(buckets.get(name) ?? []), row]);
        return buckets;
      }, new Map<string, Row[]>());
    },
  ],
  escapeMarkup: [
    function escapeHtml(value: string): string {
      return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    },
    function toSafeMarkup(raw: string): string {
      const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
      let output = "";
      for (const character of raw) output += entities[character] ?? character;
      return output;
    },
  ],
  retry: [
    async function withRetries<T>(task: () => Promise<T>, attempts: number, delayMs: number): Promise<T> {
      for (let attempt = 1; ; attempt++) {
        try {
          return await task();
        } catch (error) {
          if (attempt >= attempts) throw error;
          await new Promise((resolve) => setTimeout(resolve, delayMs * 2 ** (attempt - 1)));
        }
      }
    },
    async function persist<R>(operation: () => Promise<R>, triesLeft: number, waitMs: number): Promise<R> {
      try {
        return await operation();
      } catch (reason) {
        if (triesLeft <= 1) throw reason;
        await new Promise((done) => setTimeout(done, waitMs));
        return persist(operation, triesLeft - 1, waitMs * 2);
      }
    },
  ],
  plainObject: [
    function isRecord(value: unknown): value is Record<string, unknown> {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    },
    function isPlainObject(candidate: unknown): candidate is Record<string, unknown> {
      if (candidate === null || Array.isArray(candidate)) return false;
      return typeof candidate === "object";
    },
  ],
  truncateText: [
    function truncate(text: string, limit: number): string {
      return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
    },
    function shorten(message: string, maxLength: number): string {
      if (message.length > maxLength) {
        const kept = message.substring(0, maxLength - 1);
        return kept + "…";
      }
      return message;
    },
  ],
  uniqueById: [
    function dedupe<T extends { id: string }>(items: readonly T[]): T[] {
      const seen = new Set<string>();
      return items.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
    },
    function withoutRepeats<E extends { id: string }>(entries: readonly E[]): E[] {
      const kept: E[] = [];
      const ids: Record<string, true> = {};
      for (const entry of entries) {
        if (ids[entry.id]) continue;
        ids[entry.id] = true;
        kept.push(entry);
      }
      return kept;
    },
  ],
  queryString: [
    function buildQuery(params: Record<string, string | undefined>): string {
      const search = new URLSearchParams();
      for (const [name, value] of Object.entries(params)) {
        if (value !== undefined) search.set(name, value);
      }
      return search.toString();
    },
    function encodeParameters(fields: Record<string, string | undefined>): string {
      return Object.keys(fields)
        .filter((field) => fields[field] !== undefined)
        .map((field) => `${encodeURIComponent(field)}=${encodeURIComponent(fields[field]!)}`)
        .join("&");
    },
  ],
};
