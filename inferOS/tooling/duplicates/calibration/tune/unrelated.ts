// Pairs that look alike but do different jobs. Used to choose the threshold.

export const pairs = {
  rangeOrLerp: [
    function limitToRange(value: number, low: number, high: number): number {
      return Math.min(Math.max(value, low), high);
    },
    function interpolate(fraction: number, start: number, end: number): number {
      return start + (end - start) * Math.abs(fraction);
    },
  ],
  sumOrMaximum: [
    function totalPrice(lines: readonly { price: number; quantity: number }[]): number {
      let total = 0;
      for (const line of lines) total += line.price * line.quantity;
      return total;
    },
    function largestPrice(lines: readonly { price: number; quantity: number }[]): number {
      let largest = 0;
      for (const line of lines) if (line.price > largest) largest = line.price;
      return largest;
    },
  ],
  groupOrIndex: [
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
    function countBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, number> {
      const counts = new Map<string, number>();
      for (const item of items) {
        const key = keyOf(item);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    },
  ],
  guards: [
    function isRecord(value: unknown): value is Record<string, unknown> {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    },
    function isWebAddress(value: unknown): value is string {
      return typeof value === "string" && value.startsWith("https://") && !value.includes(" ");
    },
  ],
  fetchers: [
    async function loadProfile(baseUrl: string, userId: string): Promise<unknown> {
      const response = await fetch(`${baseUrl}/users/${userId}`);
      if (!response.ok) throw new Error(`loading the profile failed: ${response.status}`);
      return response.json();
    },
    async function removeSession(baseUrl: string, sessionId: string): Promise<void> {
      const response = await fetch(`${baseUrl}/sessions/${sessionId}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`ending the session failed: ${response.status}`);
    },
  ],
  textEdges: [
    function truncate(text: string, limit: number): string {
      return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
    },
    function padStartTo(text: string, width: number): string {
      return text.length >= width ? text : `${" ".repeat(width - text.length)}${text}`;
    },
  ],
  retryOrPoll: [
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
    async function waitUntil(isReady: () => Promise<boolean>, timeoutMs: number, delayMs: number): Promise<void> {
      for (let waited = 0; ; waited += delayMs) {
        if (await isReady()) return;
        if (waited >= timeoutMs) throw new Error("timed out");
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    },
  ],
  dates: [
    function startOfDay(date: Date): Date {
      const copy = new Date(date);
      copy.setHours(0, 0, 0, 0);
      return copy;
    },
    function nextMonth(date: Date): Date {
      const copy = new Date(date);
      copy.setMonth(copy.getMonth() + 1, 1);
      return copy;
    },
  ],
  chunkOrWindow: [
    function chunk<T>(items: readonly T[], size: number): T[][] {
      const chunks: T[][] = [];
      for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
      return chunks;
    },
    function rotations<T>(items: readonly T[], count: number): T[][] {
      const rotated: T[][] = [];
      for (let shift = 0; shift < count; shift += 1) rotated.push([...items.slice(shift), ...items.slice(0, shift)]);
      return rotated;
    },
  ],
  debounceOrInterval: [
    function debounce(callback: () => void, delayMs: number): () => void {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return () => {
        clearTimeout(timer);
        timer = setTimeout(callback, delayMs);
      };
    },
    function startClock(callback: () => void, everyMs: number): () => void {
      const timer = setInterval(callback, everyMs);
      callback();
      return () => {
        clearInterval(timer);
      };
    },
  ],
  slugOrInitials: [
    function slugify(title: string): string {
      return title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    },
    function maskDigits(account: string): string {
      return account
        .trim()
        .replace(/[0-9](?=[0-9]{4})/g, "*")
        .replace(/\s+/g, " ");
    },
  ],
  compareOrHash: [
    function timingSafeEqual(a: string, b: string): boolean {
      if (a.length !== b.length) return false;
      let difference = 0;
      for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
      return difference === 0;
    },
    function hashText(text: string, seed: number): number {
      if (text.length === 0) return seed;
      let hash = seed;
      for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
      return hash >>> 0;
    },
  ],
  sizeOrDuration: [
    function formatBytes(bytes: number): string {
      const units = ["B", "KB", "MB", "GB"];
      let unit = 0;
      while (bytes >= 1024 && unit < units.length - 1) {
        bytes /= 1024;
        unit++;
      }
      return `${bytes.toFixed(1)} ${units[unit]}`;
    },
    function formatElapsed(totalSeconds: number): string {
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = Math.floor(totalSeconds % 60);
      return `${minutes}:${String(seconds).padStart(2, "0")}`;
    },
  ],
  pickOrRename: [
    function pick(source: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
      const picked: Record<string, unknown> = {};
      for (const key of keys) if (key in source) picked[key] = source[key];
      return picked;
    },
    function invert(source: Record<string, string>, keys: readonly string[]): Record<string, string> {
      const inverted: Record<string, string> = {};
      for (const key of keys) if (key in source) inverted[source[key] ?? ""] = key;
      return inverted;
    },
  ],
  queues: [
    async function drain(queue: string[], send: (message: string) => Promise<void>): Promise<number> {
      let sent = 0;
      for (let message = queue.shift(); message !== undefined; message = queue.shift()) {
        await send(message);
        sent += 1;
      }
      return sent;
    },
    async function firstAvailable(hosts: string[], probe: (host: string) => Promise<boolean>): Promise<number> {
      let index = 0;
      for (let host = hosts[index]; host !== undefined; host = hosts[index]) {
        if (await probe(host)) return index;
        index += 1;
      }
      return -1;
    },
  ],
  headers: [
    function bearerToken(headers: Headers): string | undefined {
      const header = headers.get("Authorization");
      const match = header?.match(/^Bearer (.+)$/i);
      return match?.[1];
    },
    function charsetOf(headers: Headers): string | undefined {
      const header = headers.get("Content-Type");
      const match = header?.match(/charset=([^;]+)/i);
      return match?.[1];
    },
  ],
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
