// Pairs that do the same job with different names and structure. Used only to report error rates:
// never adjust the threshold, the model or the extractor to suit these.

export const pairs = {
  chunk: [
    function chunk<T>(items: readonly T[], size: number): T[][] {
      const chunks: T[][] = [];
      for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
      return chunks;
    },
    function splitIntoPages<Row>(rows: readonly Row[], perPage: number): Row[][] {
      const pageCount = Math.ceil(rows.length / perPage);
      return Array.from({ length: pageCount }, (_, page) => rows.slice(page * perPage, (page + 1) * perPage));
    },
  ],
  debounce: [
    function debounce(callback: () => void, delayMs: number): () => void {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return () => {
        clearTimeout(timer);
        timer = setTimeout(callback, delayMs);
      };
    },
    function afterQuiet(action: () => void, quietMs: number): () => void {
      const state: { pending: ReturnType<typeof setTimeout> | null } = { pending: null };
      function trigger(): void {
        if (state.pending !== null) clearTimeout(state.pending);
        state.pending = setTimeout(() => {
          state.pending = null;
          action();
        }, quietMs);
      }
      return trigger;
    },
  ],
  slug: [
    function slugify(title: string): string {
      return title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    },
    function toPathSegment(heading: string): string {
      const words = heading.toLowerCase().split(/[^a-z0-9]+/);
      return words.filter((word) => word.length > 0).join("-");
    },
  ],
  constantTimeEqual: [
    function timingSafeEqual(a: string, b: string): boolean {
      if (a.length !== b.length) return false;
      let difference = 0;
      for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
      return difference === 0;
    },
    function secretsMatch(expected: string, received: string): boolean {
      let mismatch = expected.length === received.length ? 0 : 1;
      [...expected].forEach((_, index) => {
        mismatch |= expected.charCodeAt(index) ^ received.charCodeAt(index);
      });
      return mismatch === 0;
    },
  ],
  fileSize: [
    function formatBytes(bytes: number): string {
      const units = ["B", "KB", "MB", "GB"];
      let unit = 0;
      while (bytes >= 1024 && unit < units.length - 1) {
        bytes /= 1024;
        unit++;
      }
      return `${bytes.toFixed(1)} ${units[unit]}`;
    },
    function describeSize(size: number): string {
      if (size >= 1024 ** 3) return `${(size / 1024 ** 3).toFixed(1)} GB`;
      if (size >= 1024 ** 2) return `${(size / 1024 ** 2).toFixed(1)} MB`;
      if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
      return `${size.toFixed(1)} B`;
    },
  ],
  pickFields: [
    function pick(source: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
      const picked: Record<string, unknown> = {};
      for (const key of keys) if (key in source) picked[key] = source[key];
      return picked;
    },
    function onlyFields(record: Record<string, unknown>, allowed: readonly string[]): Record<string, unknown> {
      return Object.fromEntries(Object.entries(record).filter(([field]) => allowed.includes(field)));
    },
  ],
  deepEqual: [
    function sameJson(a: unknown, b: unknown): boolean {
      if (a === b) return true;
      if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
      const [left, right] = [Object.entries(a), Object.entries(b)];
      return left.length === right.length && left.every(([key, value]) => sameJson(value, (b as never)[key]));
    },
    function structurallyEqual(first: unknown, second: unknown): boolean {
      const bothObjects = first && second && typeof first === "object" && typeof second === "object";
      if (!bothObjects) return first === second;
      const keys = Object.keys(first);
      if (keys.length !== Object.keys(second).length) return false;
      for (const key of keys) {
        if (!structurallyEqual((first as never)[key], (second as never)[key])) return false;
      }
      return true;
    },
  ],
  bearerToken: [
    function bearerToken(headers: Headers): string | undefined {
      const header = headers.get("Authorization");
      const match = header?.match(/^Bearer (.+)$/i);
      return match?.[1];
    },
    function readAccessToken(incoming: Headers): string | undefined {
      const [scheme, credentials] = (incoming.get("Authorization") ?? "").split(" ", 2);
      if (scheme?.toLowerCase() !== "bearer") return undefined;
      return credentials || undefined;
    },
  ],
};
