// Pairs that do the same job with different names and structure. Used only to report error rates:
// never adjust the threshold, the model or the extractor to suit these. If you do, write new ones.

export const pairs = {
  capitalize: [
    function titleCase(text: string): string {
      return text
        .split(" ")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(" ");
    },
    function capitalizeEachWord(phrase: string): string {
      const words: string[] = [];
      for (const part of phrase.split(" ")) {
        const [initial = "", ...others] = part;
        words.push(initial.toUpperCase() + others.join("").toLowerCase());
      }
      return words.join(" ");
    },
  ],
  mergeRanges: [
    function mergeRanges(ranges: readonly { start: number; end: number }[]): { start: number; end: number }[] {
      const merged: { start: number; end: number }[] = [];
      for (const range of ranges.toSorted((a, b) => a.start - b.start)) {
        const last = merged.at(-1);
        if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
        else merged.push({ ...range });
      }
      return merged;
    },
    function joinOverlaps(spans: readonly { start: number; end: number }[]): { start: number; end: number }[] {
      const ordered = [...spans];
      ordered.sort((left, right) => left.start - right.start);
      return ordered.reduce<{ start: number; end: number }[]>((result, span) => {
        const previous = result[result.length - 1];
        if (previous === undefined || span.start > previous.end) return [...result, span];
        const end = previous.end > span.end ? previous.end : span.end;
        return [...result.slice(0, -1), { start: previous.start, end }];
      }, []);
    },
  ],
  semver: [
    function compareVersions(a: string, b: string): number {
      const [left, right] = [a.split(".").map(Number), b.split(".").map(Number)];
      for (let i = 0; i < 3; i++) {
        const difference = (left[i] ?? 0) - (right[i] ?? 0);
        if (difference !== 0) return difference;
      }
      return 0;
    },
    function versionOrder(first: string, second: string): number {
      const [major = 0, minor = 0, patch = 0] = first.split(".").map(Number);
      const [otherMajor = 0, otherMinor = 0, otherPatch = 0] = second.split(".").map(Number);
      if (major !== otherMajor) return major - otherMajor;
      if (minor !== otherMinor) return minor - otherMinor;
      return patch - otherPatch;
    },
  ],
  onceOnly: [
    function once(action: () => void): () => void {
      let called = false;
      return () => {
        if (called) return;
        called = true;
        action();
      };
    },
    function runFirstTime(callback: () => void): () => void {
      const pending = [callback];
      return function invoke() {
        const next = pending.pop();
        if (next) next();
      };
    },
  ],
  countWords: [
    function wordFrequencies(text: string): Map<string, number> {
      const counts = new Map<string, number>();
      for (const word of text.toLowerCase().split(/\s+/)) {
        if (word) counts.set(word, (counts.get(word) ?? 0) + 1);
      }
      return counts;
    },
    function tallyTerms(document: string): Map<string, number> {
      const terms = document.toLowerCase().split(/\s+/).filter(Boolean);
      const tally: Record<string, number> = {};
      terms.forEach((term) => {
        tally[term] = term in tally ? (tally[term] ?? 0) + 1 : 1;
      });
      return new Map(Object.entries(tally));
    },
  ],
  poll: [
    async function waitUntil(isReady: () => Promise<boolean>, timeoutMs: number, delayMs: number): Promise<void> {
      for (let waited = 0; ; waited += delayMs) {
        if (await isReady()) return;
        if (waited >= timeoutMs) throw new Error("timed out");
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    },
    async function pollFor(condition: () => Promise<boolean>, limit: number, interval: number): Promise<void> {
      let remaining = limit;
      while (!(await condition())) {
        if (remaining <= 0) throw new Error("timed out");
        await new Promise((wake) => setTimeout(wake, interval));
        remaining -= interval;
      }
    },
  ],
  stripPrefix: [
    function removePrefix(text: string, prefix: string): string {
      return text.startsWith(prefix) ? text.slice(prefix.length) : text;
    },
    function withoutLeading(value: string, lead: string): string {
      if (value.substring(0, lead.length) !== lead) return value;
      return value.substring(lead.length);
    },
  ],
  zip: [
    function zip<A, B>(left: readonly A[], right: readonly B[]): [A, B][] {
      const pairs: [A, B][] = [];
      left.forEach((item, i) => {
        const other = right[i];
        if (other !== undefined) pairs.push([item, other]);
      });
      return pairs;
    },
    function pairUp<X, Y>(xs: readonly X[], ys: readonly Y[]): [X, Y][] {
      return xs.slice(0, ys.length).flatMap((x, position): [X, Y][] => {
        const y = ys[position];
        return y === undefined ? [] : [[x, y]];
      });
    },
  ],
  parseFlag: [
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
    function readSwitch(setting: string | undefined, otherwise: boolean): boolean {
      if (setting === undefined) return otherwise;
      const text = setting.trim().toLowerCase();
      if (["true", "1"].includes(text)) return true;
      if (["false", "0"].includes(text)) return false;
      return otherwise;
    },
  ],
  postJson: [
    async function postJson(url: string, body: object, token: string): Promise<unknown> {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`request failed: ${response.status}`);
      return response.json();
    },
    async function submit(endpoint: string, payload: object, credential: string): Promise<unknown> {
      const headers = new Headers();
      headers.set("Authorization", "Bearer " + credential);
      headers.set("Content-Type", "application/json");
      const request = new Request(endpoint, { method: "POST", headers, body: JSON.stringify(payload) });
      const reply = await fetch(request);
      if (reply.ok) return reply.json();
      throw new Error("request failed: " + reply.status);
    },
  ],
};
