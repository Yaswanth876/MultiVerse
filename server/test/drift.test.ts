import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldCorrectDrift } from "@shared/types";

test("shouldCorrectDrift applies correction only beyond the threshold", () => {
  assert.equal(shouldCorrectDrift(10, 10, 0.5), false);
  assert.equal(shouldCorrectDrift(10, 10.49, 0.5), false);
  assert.equal(shouldCorrectDrift(10, 10.5, 0.5), false);
  assert.equal(shouldCorrectDrift(10.5, 10, 0.5), false);
  assert.equal(shouldCorrectDrift(10, 10.51, 0.5), true);
  assert.equal(shouldCorrectDrift(10.51, 10, 0.5), true);
});

test("shouldCorrectDrift ignores non-finite values", () => {
  assert.equal(shouldCorrectDrift(Number.NaN, 10, 0.5), false);
  assert.equal(shouldCorrectDrift(10, Number.POSITIVE_INFINITY, 0.5), false);
  assert.equal(shouldCorrectDrift(10, 12, Number.NaN), false);
});
