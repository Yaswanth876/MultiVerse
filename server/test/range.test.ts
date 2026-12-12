import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRange } from "../src/services/range";

test("inclusive, open-ended, suffix and clipped byte ranges", () => {
  assert.deepEqual(parseRange("bytes=0-0", 10), { start: 0, end: 0 });
  assert.deepEqual(parseRange("bytes=3-6", 10), { start: 3, end: 6 });
  assert.deepEqual(parseRange("bytes=5-", 10), { start: 5, end: 9 });
  assert.deepEqual(parseRange("bytes=-3", 10), { start: 7, end: 9 });
  assert.deepEqual(parseRange("bytes=8-15", 10), { start: 8, end: 9 });
});

test("unsatisfiable, malformed and multiple ranges", () => {
  for (const value of ["bytes=10-", "bytes=4-2", "bytes=-0", "bytes=-", "bytes=a-", "bytes=0-1,4-5", "items=0-3"]) {
    assert.equal(parseRange(value, 10), null, value);
  }
  assert.equal(parseRange("bytes=0-", 0), null);
});
