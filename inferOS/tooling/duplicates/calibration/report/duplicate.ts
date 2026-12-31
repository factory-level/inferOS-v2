// Pairs that do the same job with different names and structure. Used only to report error rates:
// never adjust the threshold, the model or the extractor to suit these. If you do, write new ones.

export const pairs = {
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
