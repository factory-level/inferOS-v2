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
        .map((field) => `${encodeURIComponent(field)}=${encodeURIComponent(fields[field] ?? "")}`)
        .join("&");
    },
  ],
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
      const [left, right] = [Object.entries(a), new Map<string, unknown>(Object.entries(b))];
      return left.length === right.size && left.every(([key, value]) => sameJson(value, right.get(key)));
    },
    function structurallyEqual(first: unknown, second: unknown): boolean {
      const bothObjects = first && second && typeof first === "object" && typeof second === "object";
      if (!bothObjects) return first === second;
      const keys = Object.keys(first);
      if (keys.length !== Object.keys(second).length) return false;
      for (const key of keys) {
        if (!structurallyEqual(Reflect.get(first, key), Reflect.get(second, key))) return false;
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
  average: [
    function mean(values: readonly number[]): number {
      if (values.length === 0) return 0;
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    },
    function averageOf(samples: readonly number[]): number {
      let total = 0;
      for (const sample of samples) total += sample;
      return samples.length > 0 ? total / samples.length : 0;
    },
  ],
  parseCookies: [
    function parseCookies(header: string): Map<string, string> {
      const cookies = new Map<string, string>();
      for (const part of header.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        cookies.set(part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim()));
      }
      return cookies;
    },
    function readCookieJar(line: string): Map<string, string> {
      const entries = line
        .split(";")
        .filter((piece) => piece.includes("="))
        .map((piece): [string, string] => {
          const [name = "", ...rest] = piece.split("=");
          return [name.trim(), decodeURIComponent(rest.join("=").trim())];
        });
      return new Map(entries);
    },
  ],
  retryAfter: [
    function retryAfterMs(response: Response, now: number): number | undefined {
      const header = response.headers.get("Retry-After");
      if (header === null) return undefined;
      const seconds = Number(header);
      if (Number.isFinite(seconds)) return seconds * 1000;
      const date = Date.parse(header);
      return Number.isNaN(date) ? undefined : Math.max(0, date - now);
    },
    function serverRequestedDelay(reply: Response, currentTime: number): number | undefined {
      const wait = reply.headers.get("Retry-After");
      if (!wait) return undefined;
      if (/^\d+$/.test(wait)) return parseInt(wait, 10) * 1000;
      const until = new Date(wait).getTime();
      if (isNaN(until)) return undefined;
      return until > currentTime ? until - currentTime : 0;
    },
  ],
  partition: [
    function partition<T>(items: readonly T[], test: (item: T) => boolean): [T[], T[]] {
      const yes: T[] = [];
      const no: T[] = [];
      for (const item of items) (test(item) ? yes : no).push(item);
      return [yes, no];
    },
    function splitBy<Row>(rows: readonly Row[], matches: (row: Row) => boolean): [Row[], Row[]] {
      return [rows.filter((row) => matches(row)), rows.filter((row) => !matches(row))];
    },
  ],
  hexEncode: [
    function toHex(bytes: Uint8Array): string {
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    },
    function hexadecimal(data: Uint8Array): string {
      let text = "";
      for (const octet of data) {
        if (octet < 16) text += "0";
        text += octet.toString(16);
      }
      return text;
    },
  ],
  timeout: [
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
    function giveUpAfter<R>(pending: Promise<R>, milliseconds: number): Promise<R> {
      return new Promise<R>((resolve, reject) => {
        const alarm = setTimeout(() => reject(new Error("timed out")), milliseconds);
        pending.then(resolve, reject).finally(() => clearTimeout(alarm));
      });
    },
  ],
  sortByField: [
    function sortNewestFirst<T extends { updatedAt: number }>(items: readonly T[]): T[] {
      return items.toSorted((a, b) => b.updatedAt - a.updatedAt);
    },
    function byRecency<E extends { updatedAt: number }>(entries: readonly E[]): E[] {
      const copy = entries.slice();
      copy.sort((left, right) => {
        if (left.updatedAt === right.updatedAt) return 0;
        return left.updatedAt < right.updatedAt ? 1 : -1;
      });
      return copy;
    },
  ],
  readJson: [
    async function readJson(response: Response): Promise<unknown> {
      const text = await response.text();
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`expected JSON, got: ${text.slice(0, 80)}`);
      }
    },
    async function decodeBody(reply: Response): Promise<unknown> {
      const body = await reply.text();
      let decoded: unknown;
      try {
        decoded = JSON.parse(body);
      } catch (problem) {
        const preview = body.substring(0, 80);
        throw new Error("expected JSON, got: " + preview, { cause: problem });
      }
      return decoded;
    },
  ],
  memoize: [
    function memoize<R>(compute: (key: string) => R): (key: string) => R {
      const cache = new Map<string, { result: R }>();
      return (key) => {
        const entry = cache.get(key) ?? { result: compute(key) };
        cache.set(key, entry);
        return entry.result;
      };
    },
    function rememberResults<V>(lookup: (name: string) => V): (name: string) => V {
      const known: Record<string, { value: V }> = {};
      return function cached(name) {
        const hit = known[name];
        if (hit) return hit.value;
        const value = lookup(name);
        known[name] = { value };
        return value;
      };
    },
  ],
  wordWrap: [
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
    function breakIntoLines(paragraph: string, columns: number): string[] {
      return paragraph.split(" ").reduce<string[]>((rows, token) => {
        const last = rows.at(-1);
        if (last === undefined || `${last} ${token}`.length > columns) rows.push(token);
        else rows[rows.length - 1] = `${last} ${token}`;
        return rows;
      }, []);
    },
  ],
};
