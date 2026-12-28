import { AsyncLocalStorage } from "node:async_hooks";
import type { NotSent } from "@gadgets/gatekeeper-kit/http-gate";

/** What Cloudflare answered, as it came. The gate passes on neither its error codes nor bytes. */
export type Answer = {
  url: URL;
  status: number;
  headers: Headers;
  /** Undefined when it was too large to hold. */
  body: Promise<Uint8Array | undefined>;
};

/**
 * What the code that is running may do. One gate serves every script of a connection, and it hands
 * neither its policy nor its `fetch` anything that says which script, or which approval, is asking.
 */
export type Scope = {
  /**
   * Set while approved changes are sent: the sign-in the first was queued under, and why the
   * account would not send one.
   */
  applying?: { queuedUnder?: string; stopped?: NotSent };
  /**
   * The sign-in a script started with. After a reconnect, which can be as someone else, the script
   * stops rather than go on with theirs.
   */
  signIn?: string;
  /** Requests a script has left. */
  budget?: { left: number };
  /** Where to keep each answer. */
  answers?: Answer[];
};

const storage = new AsyncLocalStorage<Scope>();

export const scope = (): Scope => storage.getStore() ?? {};
export const within = <T>(added: Scope, run: () => T): T => storage.run({ ...scope(), ...added }, run);
