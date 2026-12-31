import assert from "node:assert/strict";
import { test } from "vitest";
import { checkDuplicates, NEAR_LIMIT, updateIndex } from "../src/check.ts";
import { functionId, type Acceptance, type IndexedFunction } from "../src/matching.ts";
import { type Embedder, IncompleteCheckError } from "../src/ports.ts";
import { formatText } from "../src/report.ts";
import { fakeFunction, memoryStore, wordEmbedder } from "./fakes.ts";

const existing = fakeFunction("packages/kit/round.ts", "roundUp", "ceil value to step");
const copy = fakeFunction("inferOS/domains/price.ts", "ceilTo", "ceil value to step");
const other = fakeFunction("inferOS/domains/name.ts", "initials", "first letters of each word");

function check(tree: IndexedFunction[], options: { acceptances?: Acceptance[]; store?: ReturnType<typeof memoryStore> } = {}) {
  return checkDuplicates({
    tree,
    isChecked: (fn) => fn.file.startsWith("inferOS/"),
    store: options.store ?? memoryStore(),
    embedder: wordEmbedder(),
    threshold: 0.9,
    acceptances: options.acceptances ?? [],
  });
}

const pairsIn = ({ findings }: Awaited<ReturnType<typeof check>>) =>
  findings.flatMap(({ checked, matches }) => matches.map((match) => [functionId(checked), functionId(match.existing)]));

test("names both functions of a duplicate and passes an unrelated one", async () => {
  assert.deepEqual(pairsIn(await check([existing, copy, other])), [
    ["inferOS/domains/price.ts#ceilTo", "packages/kit/round.ts#roundUp"],
  ]);
});

test("a function never matches itself, nor the function it is written inside", async () => {
  const outer = { ...copy, symbol: "outer", line: 1, endLine: 20 };
  const inner = { ...copy, symbol: "outer.inner", line: 5, endLine: 8 };
  assert.deepEqual(pairsIn(await check([outer, inner])), []);
});

test("reports a pair once when both functions are checked", async () => {
  assert.equal(pairsIn(await check([copy, { ...copy, file: "inferOS/libs/price.ts" }])).length, 1);
});

test("a pair just below the threshold is noted without failing, and one further below is not", async () => {
  // The checked function points along the first axis, so its score is the other's first coordinate.
  const scoring = (score: number): Embedder => ({
    modelId: "scores",
    embed: async (text) =>
      text === copy.text ? Float32Array.of(1, 0) : Float32Array.of(score, Math.sqrt(1 - score ** 2)),
  });
  const upstream = fakeFunction("packages/kit/other.ts", "other", "something else");
  const checkAt = (score: number, acceptances: Acceptance[] = []) =>
    checkDuplicates({
      tree: [copy, upstream],
      isChecked: (fn) => fn === copy,
      store: memoryStore(),
      embedder: scoring(score),
      threshold: 0.9,
      acceptances,
    });
  const counts = ({ findings, nearLimit }: Awaited<ReturnType<typeof checkAt>>) => [findings.length, nearLimit.length];

  assert.deepEqual(counts(await checkAt(0.901)), [1, 0]);
  const near = await checkAt(0.899);
  assert.deepEqual(counts(near), [0, 1]);
  assert.match(formatText(near), /^note: near the limit, CI may flag this: .*ceilTo resembles .*other \(similarity 0\.899\)$/m);
  assert.match(formatText(near), /: passed \(/);
  assert.deepEqual(counts(await checkAt(0.9 - NEAR_LIMIT - 0.001)), [0, 0]);

  const acceptance: Acceptance = {
    functions: [functionId(copy), functionId(upstream)],
    fingerprints: [copy.fingerprint, upstream.fingerprint],
    reason: "they only look alike",
  };
  assert.deepEqual(counts(await checkAt(0.899, [acceptance])), [0, 0]);
});

test("moving or deleting a function leaves no stale match in a reused store", async () => {
  const store = memoryStore();
  assert.equal(pairsIn(await check([existing, copy], { store })).length, 1);

  const moved = { ...existing, file: "packages/kit/numbers.ts" };
  assert.deepEqual(pairsIn(await check([moved, copy], { store })), [
    ["inferOS/domains/price.ts#ceilTo", "packages/kit/numbers.ts#roundUp"],
  ]);
  assert.deepEqual(pairsIn(await check([copy, other], { store })), []);
});

test("an acceptance covers its pair until either function changes", async () => {
  const acceptance: Acceptance = {
    functions: [functionId(existing), functionId(copy)],
    fingerprints: [existing.fingerprint, copy.fingerprint],
    reason: "the domain may not import upstream code",
  };
  const accepted = await check([existing, copy], { acceptances: [acceptance] });
  assert.deepEqual([accepted.findings, accepted.lapsed], [[], []]);

  const edited = fakeFunction(copy.file, copy.symbol, "to step ceil value");
  const lapsed = await check([existing, edited], { acceptances: [acceptance] });
  assert.equal(lapsed.findings.length, 1);
  assert.deepEqual(lapsed.lapsed, [acceptance]);
});

test("embeds only what is new, and everything again for another model", async () => {
  const store = memoryStore();
  await updateIndex({ tree: [existing, copy], store, embedder: wordEmbedder() });
  const second = wordEmbedder();
  await updateIndex({ tree: [existing, copy, other], store, embedder: second });
  assert.deepEqual(second.seen, [other.text]);

  const newModel = wordEmbedder("words-2");
  await updateIndex({ tree: [existing, copy, other], store, embedder: newModel });
  assert.equal(newModel.seen.length, 2);
});

test("keeps finished groups when indexing is interrupted", async () => {
  const tree = Array.from({ length: 100 }, (_, i) => fakeFunction(`packages/${i}.ts`, "f", `text ${i}`));
  const store = memoryStore();
  const working = wordEmbedder();
  let calls = 0;
  const failing = {
    ...working,
    async embed(text: string) {
      if (++calls > 70) throw new Error("killed");
      return working.embed(text);
    },
  };
  await assert.rejects(updateIndex({ tree, store, embedder: failing }), /killed/);
  assert.equal(store.rows.size, 64);
});

test("refuses a cold index before embedding anything, and an empty tree", async () => {
  const embedder = wordEmbedder();
  const store = memoryStore();
  await assert.rejects(updateIndex({ tree: [existing, other], store, embedder, maxNew: 1 }), IncompleteCheckError);
  assert.deepEqual(embedder.seen, []);
  await assert.rejects(updateIndex({ tree: [], store, embedder }), IncompleteCheckError);
});
