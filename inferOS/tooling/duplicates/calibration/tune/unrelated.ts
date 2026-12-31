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
};
