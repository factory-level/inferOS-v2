import assert from "node:assert/strict";
import { test } from "vitest";
import { errorsAt } from "../src/calibration.ts";

test("counts duplicates below the threshold and unrelated pairs at or above it", () => {
  const pair = (duplicate: boolean, similarity: number) => ({ name: `${duplicate} ${similarity}`, duplicate, similarity });
  const pairs = [pair(true, 0.9), pair(true, 0.5), pair(true, 0.4), pair(false, 0.5), pair(false, 0.1)];
  const { missed, falseAlarms } = errorsAt(0.5, pairs);
  assert.deepEqual([missed, falseAlarms], [[pair(true, 0.4)], [pair(false, 0.5)]]);
});
