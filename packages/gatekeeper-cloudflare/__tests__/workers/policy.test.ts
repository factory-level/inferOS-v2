import { createGateSecurityTests } from "@gadgets/gatekeeper-kit/http-gate/testing";
import cf from "cf/package.json";
import { describe, expect, test } from "vitest";
import { policy, TELEMETRY_KEYS, TELEMETRY_QUERY, TELEMETRY_VALUES, workerPolicy } from "../../src/workers/policy";
import { routes } from "../../src/workers/routes/routes";
import source from "../../src/workers/routes/source.json";
import { testing } from "../../src/workers/routes/testing";
import { within } from "../../src/workers/scope";
import { prepareQuery } from "../../src/workers/telemetry";
import { ACCOUNT, API_WORKER, CODE, deploy, WORKERS, world } from "./gate-setup";

const TIMEFRAME = { from: 1798416195000, to: 1798419795000 };
/** A log search Cloudflare accepts, with `extra` on top. */
const search = (extra: object = {}) => ({
  queryId: "q", dry: true, view: "events", timeframe: TIMEFRAME, parameters: {}, ...extra,
});

/** A connection to one Worker is refused the rest, which these tests would take for a mistake. */
const namesWorker = Object.entries(workerPolicy.reads).filter(([, { unbound }]) => unbound);

describe.each([
  ["a connection to the account", policy],
  ["a connection to one Worker", { ...workerPolicy, reads: Object.fromEntries(namesWorker) }],
])("the gate's generated security tests, for %s", (_, policy) => {
  const logs = Object.keys(policy.reads).filter((route) => route.includes("/observability/"));
  const offered = { ...policy.reads, ...policy.writes };
  const cases = createGateSecurityTests({
    policy,
    routes: { ...routes, routes: routes.routes.filter(({ route }) => Object.hasOwn(offered, route)) },
    testing,
    binding: { account_id: ACCOUNT, script_name: "api", worker_id: "820263ff000000000000000000000001" },
    samples: {
      [TELEMETRY_QUERY]: { body: search() },
      [TELEMETRY_KEYS]: { body: { datasets: ["cloudflare-workers"] } },
      [TELEMETRY_VALUES]: {
        body: { key: "$metadata.level", type: "string", datasets: ["cloudflare-workers"], timeframe: TIMEFRAME },
      },
    },
    reports: Object.fromEntries(
      logs.map((route) => [route, [{ answer: { result: [] }, ids: [`account/${ACCOUNT}/telemetry/workers`] }]]),
    ),
  });
  // The policy only lets a change through while an approved one is sent. That it stops the rest is
  // tested in changes.test.ts.
  for (const { name, run } of cases) test(name, () => within({ applying: {} }, run));
});

test("the routes come from the schema that cf was built from", () => {
  // If this fails, run `pnpm generate:routes` and check the diff of routes.json.
  expect(source.openApiVersion).toBe(cf.config.openApiVersion);
});

/** Whether anything reached Cloudflare for a request, other than who the Worker is. */
async function reaches(request: Request, binding?: typeof API_WORKER): Promise<boolean> {
  const w = world(undefined, binding);
  using session = await w.start().session();
  await session.fetch(request);
  return w.asked.some(({ path }) => !/^\/workers\/[^/]+$/.test(path));
}

test.each([
  "/scripts/a%2Fb/deployments",
  "/scripts/a%5Cb/deployments",
  "/scripts/a%252Fb/deployments",
  "/scripts/a%3Fb/deployments",
  "/scripts/a%23b/deployments",
  "/scripts/a%00/deployments",
  "/scripts/a%0A/deployments",
  "/scripts//deployments",
  "/scripts/api/",
  "/scripts/%ZZ/deployments",
  "/scripts/../../storage/kv/namespaces",
  "/scripts/api/secrets",
  "/scripts/api/tails",
  "/scripts/api/secrets/KEY",
  "/workers/api/previews/p/deployments/d?include=modules",
  "/observability/destinations",
  "/observability/issues/i/occurrences",
  "/scripts/api/deployments?include=modules",
])("refuses %s", async (path) => {
  expect(await reaches(new Request(`${WORKERS}${path}`))).toBe(false);
});

test.each([
  WORKERS.replace("https:", "http:"),
  WORKERS.replace(".com", ".com.evil.example"),
  WORKERS.replace(".com", ".com:8443"),
  WORKERS.replace(ACCOUNT, "fedcba9876543210fedcba9876543210"),
])("refuses to leave the account at %s", async (base) => {
  expect(await reaches(new Request(`${base}/scripts`))).toBe(false);
});

test("only GET and HEAD read, except for what searches the logs", async () => {
  expect(await reaches(new Request(`${WORKERS}/scripts`))).toBe(true);
  expect(await reaches(new Request(`${WORKERS}/scripts`, { method: "HEAD" }))).toBe(true);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const body = method === "OPTIONS" ? undefined : "{}";
    expect(await reaches(new Request(`${WORKERS}/scripts/api`, { method, body })), method).toBe(false);
  }
  const query = (body: string) => new Request(`${WORKERS}/observability/telemetry/query`, { method: "POST", body });
  expect(await reaches(query(JSON.stringify(search())))).toBe(true);
  for (const body of ["", "null", "[]", "{}", '{"dry":"true"}', '{"dry":true,"dry":false}', "{"]) {
    expect(await reaches(query(body)), body).toBe(false);
  }
});

test.each([
  ["?force=true", {}],
  ["?bypass_deployment_checks=true", {}],
  ["", { force: true }],
  ["", { id: "d1" }],
])("a deployment cannot set %s %o", async (query, extra) => {
  const w = world();
  expect(await w.start().ask(deploy("v1", query, extra))).toMatch(/^Not sent/);
  expect(w.queue.submitted).toEqual([]);
  expect(w.asked).toEqual([]);
});

test("the policy itself refuses a search that would be saved", async () => {
  const check = (body: object) =>
    policy.reads[TELEMETRY_QUERY]!.check!({ body } as never, undefined as never, {} as never);
  expect(await check(search())).toBeUndefined();
  for (const dry of [false, "true", undefined]) expect(await check(search({ dry }))).toHaveProperty("refuse");
});

const refusal = (body: object, worker?: string) => {
  const prepared = prepareQuery(body as Record<string, unknown>, worker);
  return "refuse" in prepared ? prepared.refuse : undefined;
};

test.each([
  ["no parameters", { parameters: undefined }, '"parameters": {}'],
  ["no timeframe", { timeframe: undefined }, '"timeframe" needs'],
  ["seconds", { timeframe: { from: 1798416195, to: 1798419795 } }, "milliseconds"],
])("a log search with %s is refused with the fix", (_, extra, reason) => {
  expect(refusal(search(extra))).toContain(reason);
});

test("a log search with too many fields is refused, since each one can cost a request", () => {
  const own = { kind: "filter", operation: "eq", type: "string", value: "x" };
  const filters = (count: number) => ({
    parameters: { filters: Array.from({ length: count }, (_, i) => ({ ...own, key: `k${i}` })) },
  });
  expect(refusal(search(filters(20)))).toBeUndefined();
  expect(refusal(search(filters(21)))).toContain("at most 20");
});

test("a one-Worker log search is limited to that Worker, whatever its own filters say", () => {
  const own = { kind: "filter", key: "$metadata.service", operation: "eq", type: "string", value: "api" };
  const other = { ...own, value: "web" };
  const sent = (parameters: object) => {
    const prepared = prepareQuery(search({ parameters }), "api");
    if ("refuse" in prepared) throw new Error(prepared.refuse);
    return prepared.body.parameters;
  };
  expect(sent({ filterCombination: "or", filters: [other] })).toEqual({
    datasets: ["cloudflare-workers"],
    filterCombination: "and",
    filters: [own, { kind: "group", filterCombination: "or", filters: [other] }],
  });
  expect(sent({ filterCombination: "or" })).toEqual({
    datasets: ["cloudflare-workers"],
    filterCombination: "and",
    filters: [own],
  });
});

test.each([
  ["totals", { view: "calculations" }],
  ["a comparison", { compare: true }],
  ["groups", { parameters: { groupBys: [] } }],
  ["filters that are not a list", { parameters: { filters: {} } }],
])("a one-Worker log search refuses %s", (_, extra) => {
  expect(refusal(search(extra), "api")).toBeTruthy();
});

test("a one-Worker connection refuses log fields and values", async () => {
  for (const name of ["keys", "values"]) {
    const request = new Request(`${WORKERS}/observability/telemetry/${name}`, { method: "POST", body: "{}" });
    expect(await reaches(request, API_WORKER)).toBe(false);
  }
});

test.each(["GET", "HEAD"])("a Worker's files come as Cloudflare sent them, for %s", async (method) => {
  for (const binding of [undefined, API_WORKER]) {
    using session = await world(undefined, binding).start().session();
    const got = await session.fetch(new Request(`${WORKERS}/scripts/api/content/v2`, { method }));
    expect(got.headers.get("content-type")).toBe(CODE.type);
    const bytes = new Uint8Array(await got.arrayBuffer());
    expect(bytes).toEqual(method === "HEAD" ? new Uint8Array() : CODE.bytes);
  }
});

test.each([200, 404])("no header of an HTTP %s answer passes on the token", async (status) => {
  const w = world();
  using session = await w.start().session();
  w.respond = () => Response.json({ result: [] }, { status, headers: { "retry-after": "the-token", ratelimit: "9" } });
  const got = await session.fetch(new Request(`${WORKERS}/scripts`));
  expect(got.status).toBe(status);
  expect(JSON.stringify([...got.headers])).not.toContain("the-token");
  expect(got.headers.get("ratelimit")).toBe("9");
});

test("what Cloudflare is sent carries the token, and nothing about how it got there", async () => {
  const w = world();
  using session = await w.start().session();
  await session.fetch(new Request(`${WORKERS}/scripts/api/deployments`, { headers: { cookie: "a", "x-mine": "b" } }));
  for (const { headers } of w.asked) {
    expect(Object.fromEntries(headers)).toEqual({ accept: "application/json", authorization: "Bearer the-token" });
  }
});
