import { FakeQueue } from "@gadgets/gatekeeper-kit/http-gate/testing";
import { expect, test } from "vitest";
import { API_WORKER, deploy, upload, world } from "./gate-setup";

test.each([
  ["a dropped connection", async () => Promise.reject(new Error("reset")), "did not answer"],
  ["HTTP 500", async () => ({ status: 500 }), "HTTP 500"],
  ["HTTP 408", async () => ({ status: 408 }), "HTTP 408"],
  ["a redirect", async () => ({ status: 302 }), "HTTP 302"],
])("%s is reported as unknown and never sent again", async (_, send, message) => {
  const w = world(send);
  const { ask, approve } = w.start();
  await ask(deploy());
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await approve(1);
    expect(result).toMatchObject({
      applied: [],
      failed: { action: 1, retryable: false, outcomeUnknown: true },
    });
    expect(result.failed!.message).toContain(message);
  }
  expect(w.changes()).toBe(1);
});

test.each([
  ["no answer", async () => Promise.reject(new Error("reset")), 0],
  ["HTTP 500", async () => ({ status: 500 }), 0],
  ["HTTP 429, which can be approved again", async () => ({ status: 429 }), 1],
  ["success", async () => ({ status: 200 }), 0],
])("an upload's files after %s", async (_, send, kept) => {
  const w = world(send);
  const { ask, approve } = w.start();
  await ask(upload("index.js"));
  expect(w.files()).toBe(1);
  await approve(1);
  expect(w.files()).toBe(kept);
});

test("a change that was sent stays done when its files cannot be deleted", async () => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(upload("index.js"));
  const { delete: remove } = w.storage.kv;
  w.storage.kv.delete = (key) => {
    if (key.startsWith("change-file")) throw new Error("storage unavailable");
    return remove(key);
  };
  for (let attempt = 0; attempt < 2; attempt++) expect(await approve(1)).toEqual({ applied: [1] });
  expect(w.changes()).toBe(1);
});

test("a crash while sending is reported as unknown and never sent again", async () => {
  const w = world(() => new Promise(() => {}));
  const before = w.start();
  await before.ask(deploy());
  void before.approve(1);
  await expect.poll(w.changes).toBe(1);
  expect(await w.start().approve(1)).toMatchObject({
    applied: [],
    failed: { action: 1, retryable: false, outcomeUnknown: true },
  });
  expect(w.changes()).toBe(1);
});

test("Cloudflare's refusal is final, shown to the user, and known to change nothing", async () => {
  const body = { errors: [{ code: 10021, message: "No such version" }] };
  const { ask, approve } = world(async () => ({ status: 400, body })).start();
  await ask(deploy());
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ retryable: false });
  expect(failed).not.toHaveProperty("outcomeUnknown");
  expect(failed!.message).toContain("so nothing changed: No such version [10021].");
});

test("a rate-limited change stays queued, and is sent again only when approved again", async () => {
  const statuses = [429, 200];
  const w = world(async () => ({ status: statuses.shift()! }));
  const { ask, approve } = w.start();
  await ask(deploy());
  expect((await approve(1)).failed).toMatchObject({ retryable: true });
  expect(w.changes()).toBe(1);
  expect(await approve(1)).toEqual({ applied: [1] });
});

test("a rejected change is never sent, and the same request can then be queued anew", async () => {
  const w = world();
  const { gate, ask, approve } = w.start();
  await ask(deploy());
  await gate.rejectAction(1);
  await approve(1);
  expect(w.changes()).toBe(0);
  expect(await ask(deploy())).toContain("Queued for approval as action 2,");
});

test("a change queued under an earlier connection is not sent, and says which one", async () => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(deploy());
  w.signIn = "two";
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ action: 1, retryable: false });
  expect(failed!.message).toMatch(/Request 1, .*was not sent: .*reconnected/);
  expect(w.changes()).toBe(0);
});

test.each([
  ["may have happened", 500, "may or may not have happened"],
  ["Cloudflare refused", 400, "was refused by Cloudflare"],
])("a change that %s still says so after a reconnect", async (_, status, message) => {
  const w = world(async () => ({ status }));
  const { ask, approve } = w.start();
  await ask(deploy());
  await approve(1);
  w.signIn = "two";
  const { failed } = await approve(1);
  expect(failed!.message).toContain(message);
  expect(failed!.message).not.toContain("was not sent");
  expect(w.changes()).toBe(1);
});

test.each([
  ["before the live state is read", 0],
  ["only when the change is sent", 2],
])("a reconnect noticed %s stops the change for good", async (_, reads) => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(deploy());
  w.asked = [];
  w.fetchAs = () => (w.asked.length >= reads ? "replaced" : undefined);
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ action: 1, retryable: false });
  expect(failed).not.toHaveProperty("outcomeUnknown");
  expect(failed!.message).toMatch(/Request 1, .*was not sent: .*reconnected/);
  expect(w.changes()).toBe(0);
});

test("a script does not go on with a sign-in made after it started", async () => {
  const w = world();
  using session = await w.start().session();
  const read = async () =>
    (await session.fetch(new Request("https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/workers/scripts/api/deployments"))).text();
  expect(await read()).toContain('"d1"');
  w.asked = [];
  w.signIn = "two";
  expect(await read()).toContain("disconnected or reconnected meanwhile");
  expect(await (await session.fetch(deploy())).text()).toContain("disconnected or reconnected meanwhile");
  expect(w.asked).toEqual([]);
  expect(w.queue.submitted).toEqual([]);
});

test("without a working sign-in a change stays queued, and is known not to be sent", async () => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(deploy());
  w.signIn = null;
  w.lapsed = true;
  expect((await approve(1)).failed).toMatchObject({
    action: 1,
    retryable: true,
    message: expect.stringMatching(/^Not sent. Cloudflare access has expired. Reconnect the account/),
  });
  w.signIn = "one";
  w.connectError = new Error("the-refresh-token");
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ retryable: true, message: expect.stringContaining("Try again") });
  expect(failed!.message).not.toContain("the-refresh-token");
  w.connectError = undefined;
  expect(w.changes()).toBe(0);
  expect(await approve(1)).toEqual({ applied: [1] });
});

test.each([
  ["while it is checked", 0],
  ["as it is sent", 2],
])("a sign-in that lapses %s is named, and never reported as unknown", async (_, reads) => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(deploy());
  w.asked = [];
  w.fetchAs = () => (w.asked.length >= reads ? "lapsed" : undefined);
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ action: 1, retryable: true });
  expect(failed).not.toHaveProperty("outcomeUnknown");
  expect(failed!.message).toMatch(/Request 1, .*Cloudflare access has expired. Reconnect the account\./);
  expect(w.changes()).toBe(0);
});

test("a different change gets its own approval", async () => {
  const { ask } = world().start();
  expect(await ask(deploy("v1"))).toContain("Queued for approval as action 1,");
  expect(await ask(deploy("v1"))).toContain("Already queued for approval as action 1,");
  expect(await ask(deploy("v2"))).toContain("Queued for approval as action 2,");
});

test("a change is not sent once what it was prepared against is different", async () => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(deploy());
  w.deployment = "d2";
  // The waiting one can no longer be sent, so asking again queues a new one.
  expect(await ask(deploy())).toContain("Queued for approval as action 2,");
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ action: 1, retryable: false });
  expect(failed!.message).toContain("the live deployment changed");
  expect(w.changes()).toBe(0);
  expect(await approve(2)).toEqual({ applied: [2] });
});

test("a change waits when what is live cannot be checked", async () => {
  const w = world();
  const { ask, approve } = w.start();
  await ask(deploy());
  w.down = true;
  const { failed } = await approve(1);
  expect(failed).toMatchObject({ action: 1, retryable: true });
  expect(failed).not.toHaveProperty("outcomeUnknown");
  expect(w.changes()).toBe(0);
  w.down = false;
  expect(await approve(1)).toEqual({ applied: [1] });
});

test.each([
  ["a file cannot be stored", 0],
  ["the card cannot be built", 0],
  ["the Workshop did not get it", 0],
  ["the Workshop may have it", 2],
])("files of a change that was not queued: %s", async (what, kept) => {
  const w = world();
  const { get } = w.storage.kv;
  if (what.startsWith("a file")) {
    let full = false;
    const { transactionSync } = w.storage;
    w.storage.transactionSync = (run) => {
      if (!full && w.files() === 1) {
        full = true;
        throw new Error("storage is full");
      }
      return transactionSync(run);
    };
  }
  if (what.startsWith("the card")) {
    w.storage.kv.get = <T>(key: string) => {
      if (key.startsWith("change-file:")) throw new Error("cannot be read");
      return get<T>(key);
    };
  }
  if (what.endsWith("may have it")) w.queue.losing = true;
  if (what.endsWith("did not get it")) {
    w.queue.submitAction = async () => Promise.reject(new Error("no answer"));
    w.queue.holdsAction = async () => false;
  }
  const { ask, approve } = w.start();
  expect(await ask(upload("a.js", "b.js"))).toMatch(/^Not sent/);
  expect(w.files()).toBe(kept);
  if (kept) {
    expect(await approve(1)).toMatchObject({ applied: [1] });
    expect(w.files()).toBe(0);
  }
});

test("a change from before a reconnect is not reported as queued again", async () => {
  const w = world();
  const { gate, ask } = w.start();
  await ask(deploy());
  w.signIn = "two";
  expect(await ask(deploy())).toContain(
    "already waiting as action 1, but the Cloudflare account was reconnected",
  );
  await gate.rejectAction(1);
  expect(await ask(deploy())).toContain("Queued for approval as action 2,");
});

test.each([
  ["a script that ends while its approval card is prepared", "this session has ended"],
  ["a script that ends during the last check", "this session has ended"],
  ["a turn the user stops while its approval card is prepared", "the user stopped this turn"],
])("%s queues nothing and keeps no files", async (what, message) => {
  const w = world();
  const { session } = w.start();
  const open = await session();
  if (what.includes("last check")) w.queue.requireLive = async () => open[Symbol.dispose]();
  if (what.includes("stops")) w.queue.stopped = true;
  if (what.includes("ends while")) w.queue.authorizeObservation = async () => open[Symbol.dispose]();
  // As when the script's own queue is gone with it.
  w.queue.holdsAction = async () => Promise.reject(new Error("disposed"));
  expect(await (await open.fetch(upload("index.js"))).text()).toContain(message);
  expect(w.queue.submitted).toEqual([]);
  expect(w.files()).toBe(0);
  w.queue = new FakeQueue();
  expect(await w.start().ask(upload("index.js"))).toContain("Queued for approval");
});

test("the same change asked for by two scripts at once is queued once", async () => {
  const w = world();
  const { ask, approve } = w.start();
  const answers = await Promise.all([ask(upload("index.js")), ask(upload("index.js"))]);
  expect(answers.map((answer) => /^(Already q|Q)ueued for approval as action 1,/.test(answer!))).toEqual([true, true]);
  expect(answers.filter((answer) => answer!.startsWith("Already"))).toHaveLength(1);
  expect(w.queue.submitted).toHaveLength(1);
  // The other's copy is gone, and the one that is waiting still has its own.
  expect(w.files()).toBe(1);
  expect(await approve(1)).toEqual({ applied: [1] });
  expect(w.changes()).toBe(1);
});

test("a change that could not be queued does not hold up the next one", async () => {
  const w = world();
  const { ask } = w.start();
  const failing = new FakeQueue();
  failing.submitAction = async () => Promise.reject(new Error("no answer"));
  const answers = await Promise.all([ask(deploy(), failing), ask(deploy())]);
  expect(answers[0]).toMatch(/^Not sent: what is live now/);
  expect(answers[1]).toContain("Queued for approval as action");
});

test("asking for a change records only what its card shows", async () => {
  for (const binding of [undefined, API_WORKER]) {
    const w = world(undefined, binding);
    await w.start().ask(deploy());
    expect(w.queue.observations.map(({ title }) => title)).toEqual(['Versions of Worker "api"']);
    expect(w.queue.observations[0]!.subresources).toContain(`account/${API_WORKER.accountId}/worker/w1`);
  }
});

test("no script's request goes through the gate's own routes for changes", async () => {
  const w = world();
  const { ask } = w.start();
  const url = `https://api.cloudflare.com/client/v4/accounts/${API_WORKER.accountId}/workers/workers/w1/versions`;
  expect(await ask(new Request(url, { method: "POST", body: "{}" }))).toContain("is not a change this connection offers");
  await ask(deploy());
  // The gate's own card for it would have a space in its kind, and say nothing of what is live.
  expect(w.queue.submitted.map(({ description }) => description.fields![0]!.label)).toEqual(["Live now"]);
  expect(w.changes()).toBe(0);
});
