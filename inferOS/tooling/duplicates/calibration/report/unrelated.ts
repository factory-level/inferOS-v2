// Pairs that look alike but do different jobs. Used only to report error rates:
// never adjust the threshold, the model or the extractor to suit these.

export const pairs = {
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
      for (const key of keys) if (key in source) inverted[source[key]!] = key;
      return inverted;
    },
  ],
  queues: [
    async function drain(queue: string[], send: (message: string) => Promise<void>): Promise<number> {
      let sent = 0;
      while (queue.length > 0) {
        await send(queue.shift()!);
        sent += 1;
      }
      return sent;
    },
    async function firstAvailable(hosts: string[], probe: (host: string) => Promise<boolean>): Promise<number> {
      let index = 0;
      while (index < hosts.length) {
        if (await probe(hosts[index]!)) return index;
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
};
