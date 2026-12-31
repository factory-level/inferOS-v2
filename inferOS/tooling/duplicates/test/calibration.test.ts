import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseThreshold, errorsAt, type ScoredPair } from "../src/calibration.ts";

const pairs = (duplicate: boolean, ...similarities: number[]): ScoredPair[] =>
  similarities.map((similarity) => ({ name: `${duplicate} ${similarity}`, duplicate, similarity }));

test("takes the middle of the gap when the labels separate", () => {
  assert.equal(chooseThreshold([...pairs(true, 1, 0.75), ...pairs(false, 0.25, 0)]), 0.5);
});

test("minimizes errors when they do not", () => {
  const overlapping = [...pairs(true, 0.9, 0.8, 0.3), ...pairs(false, 0.5, 0.4, 0.1)];
  const { missed, falseAlarms } = errorsAt(chooseThreshold(overlapping), overlapping);
  assert.deepEqual([missed.map((pair) => pair.similarity), falseAlarms], [[0.3], []]);
});

test("needs both labels", () => {
  assert.throws(() => chooseThreshold(pairs(true, 0.9, 0.8)), RangeError);
  assert.throws(() => chooseThreshold([]), RangeError);
});
