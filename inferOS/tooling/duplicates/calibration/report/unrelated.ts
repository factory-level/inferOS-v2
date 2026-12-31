// Pairs that look alike but do different jobs. Used only to report error rates:
// never adjust the threshold, the model or the extractor to suit these. If you do, write new ones.

export const pairs = {
  titleOrAcronym: [
    function titleCase(text: string): string {
      return text
        .split(" ")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(" ");
    },
    function reverseWords(text: string): string {
      return text
        .split(" ")
        .map((word) => [...word].toReversed().join(""))
        .join(" ");
    },
  ],
  mergeOrGaps: [
    function mergeRanges(ranges: readonly { start: number; end: number }[]): { start: number; end: number }[] {
      const merged: { start: number; end: number }[] = [];
      for (const range of ranges.toSorted((a, b) => a.start - b.start)) {
        const last = merged.at(-1);
        if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
        else merged.push({ ...range });
      }
      return merged;
    },
    function findGaps(ranges: readonly { start: number; end: number }[], limit: number): { start: number; end: number }[] {
      const gaps: { start: number; end: number }[] = [];
      let cursor = 0;
      for (const range of ranges.toSorted((a, b) => a.start - b.start)) {
        if (range.start > cursor) gaps.push({ start: cursor, end: range.start });
        cursor = Math.max(cursor, range.end);
      }
      if (cursor < limit) gaps.push({ start: cursor, end: limit });
      return gaps;
    },
  ],
  onceOrToggle: [
    function once(action: () => void): () => void {
      let called = false;
      return () => {
        if (called) return;
        called = true;
        action();
      };
    },
    function toggle(onChange: (on: boolean) => void): () => void {
      let on = false;
      return () => {
        on = !on;
        onChange(on);
      };
    },
  ],
  prefixOrQuote: [
    function removePrefix(text: string, prefix: string): string {
      return text.startsWith(prefix) ? text.slice(prefix.length) : text;
    },
    function ensureSuffix(text: string, suffix: string): string {
      return text.endsWith(suffix) ? text : text.concat(suffix);
    },
  ],
  zipOrDifference: [
    function zip<A, B>(left: readonly A[], right: readonly B[]): [A, B][] {
      const pairs: [A, B][] = [];
      left.forEach((item, i) => {
        const other = right[i];
        if (other !== undefined) pairs.push([item, other]);
      });
      return pairs;
    },
    function changedPositions<T>(before: readonly T[], after: readonly T[]): number[] {
      const changed: number[] = [];
      before.forEach((item, i) => {
        const now = after[i];
        if (now !== item) changed.push(i);
      });
      return changed;
    },
  ],
  parseBooleanOrLevel: [
    function parseBoolean(value: string | undefined, fallback: boolean): boolean {
      switch (value?.trim().toLowerCase()) {
        case "true":
        case "1":
          return true;
        case "false":
        case "0":
          return false;
        default:
          return fallback;
      }
    },
    function severity(level: string | undefined, fallback: number): number {
      switch (level?.trim().toLowerCase()) {
        case "error":
        case "fatal":
          return 3;
        case "warning":
          return 2;
        default:
          return fallback;
      }
    },
  ],
  postOrUpload: [
    async function postJson(url: string, body: object, token: string): Promise<unknown> {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`request failed: ${response.status}`);
      return response.json();
    },
    async function isReachable(url: string, timeoutMs: number): Promise<boolean> {
      try {
        const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
        return response.status < 500;
      } catch {
        return false;
      }
    },
  ],
  wordsOrLines: [
    function wordFrequencies(text: string): Map<string, number> {
      const counts = new Map<string, number>();
      for (const word of text.toLowerCase().split(/\s+/)) {
        if (word) counts.set(word, (counts.get(word) ?? 0) + 1);
      }
      return counts;
    },
    function lineOffsets(text: string): Map<number, number> {
      const offsets = new Map<number, number>();
      let offset = 0;
      for (const [number, line] of text.split("\n").entries()) {
        offsets.set(number + 1, offset);
        offset += line.length + 1;
      }
      return offsets;
    },
  ],
  versionOrDistance: [
    function compareVersions(a: string, b: string): number {
      const [left, right] = [a.split(".").map(Number), b.split(".").map(Number)];
      for (let i = 0; i < 3; i++) {
        const difference = (left[i] ?? 0) - (right[i] ?? 0);
        if (difference !== 0) return difference;
      }
      return 0;
    },
    function sharedPrefixLength(a: string, b: string): number {
      const [left, right] = [a.split("/"), b.split("/")];
      for (let i = 0; i < left.length; i++) {
        if (left[i] !== right[i]) return i;
      }
      return left.length;
    },
  ],
  invoiceOrShipping: [
    function invoiceTotal(lines: readonly { price: number; quantity: number }[], taxRate: number): number {
      const net = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
      return Math.round(net * (1 + taxRate) * 100) / 100;
    },
    function shippingCost(parcels: readonly { weight: number; distance: number }[], baseFee: number): number {
      const heaviest = parcels.reduce((most, parcel) => Math.max(most, parcel.weight), 0);
      return heaviest > 20 ? baseFee * 2 : baseFee;
    },
  ],
};
