import { RpcTarget } from "cloudflare:workers";
import { MAX_REQUESTS } from "./gate";
import type Isolate from "./isolate";
import type { ScriptResult } from "./isolate";

export type RunScriptOptions = {
  script: string;
  accountId: string;
  loader: WorkerLoader;
  /** What `scripts/bundle-isolate.ts` builds: `isolate.js`, and files for `cf` to read. */
  isolateModules: Record<string, string>;
  /** Receives every request the script makes, and must pass each one to the gate. */
  gate: (request: Request) => Promise<Response>;
  /** How long the script may take. Tests shorten it. */
  timeoutMs?: number;
};

const TIMEOUT_MS = 5 * 60_000;

/** For the shell to stop by itself, which says why, before it is cut off. */
const GRACE_MS = 5_000;

/** Stops a loop that never yields, which no timer can. Not enforced by a local `workerd`. */
const CPU_MS = 30_000;

/** The one capability a script's isolate is given. */
export class GateStub extends RpcTarget {
  readonly #gate: (request: Request) => Promise<Response>;

  constructor(gate: (request: Request) => Promise<Response>) {
    super();
    this.#gate = gate;
  }

  send(request: Request): Promise<Response> {
    return this.#gate(request);
  }
}

/**
 * Runs one script in a new isolate. Isolates are never shared: `cf` keeps its state in globals, so
 * two scripts in one isolate mix up their output.
 */
export async function runScript(options: RunScriptOptions): Promise<ScriptResult> {
  const { loader, isolateModules, gate, script, accountId, timeoutMs = TIMEOUT_MS } = options;
  // A job the script leaves behind must not read or queue anything once its
  // result is out, when nobody would connect the two.
  let open = true;
  // Refused requests cost Cloudflare nothing, but checking them still takes work.
  let requests = 0;
  const pass = async (request: Request) => {
    if (!open) throw new Error("Not sent: this script has ended.");
    if (!(request instanceof Request)) throw new Error("Not sent: this is not a request.");
    requests += 1;
    if (requests > MAX_REQUESTS) {
      throw new Error(`Not sent: a script can make at most ${MAX_REQUESTS} requests.`);
    }
    return gate(request);
  };
  // One at a time: the gatekeeper holds each answer whole, up to 10 MiB, to check it, and a few
  // large ones together would run it out of memory.
  let last: Promise<unknown> = Promise.resolve();
  const stub = new GateStub((request) => {
    const answer = last.then(() => pass(request));
    last = answer.catch(() => {});
    return answer;
  });
  const worker = loader.load({
    compatibilityDate: "2026-09-04",
    compatibilityFlags: ["nodejs_compat"],
    mainModule: "isolate.js",
    modules: Object.fromEntries(
      Object.entries(isolateModules).map(([name, text]) => [
        name,
        name.endsWith(".js") ? text : { text },
      ]),
    ),
    env: {},
    // No network at all: `fetch` and sockets fail, which leaves the gate as the only way out.
    globalOutbound: null,
    limits: { cpuMs: CPU_MS },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cutOff = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The script was stopped after ${timeoutMs / 1000} seconds.`)),
      timeoutMs + GRACE_MS,
    );
  });
  try {
    const running = worker.getEntrypoint<Isolate>().run({ script, accountId, timeoutMs }, stub);
    const { stdout, stderr, exitCode } = await Promise.race([running, cutOff]);
    return { stdout, stderr, exitCode };
  } finally {
    open = false;
    clearTimeout(timer);
  }
}
