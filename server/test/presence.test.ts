import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeNickname } from "../src/services/presence";

test("nicknames normalize whitespace and strip controls before truncating by code point", () => {
  assert.equal(sanitizeNickname(" \tSam\u0000 \n \u0080 Lee  "), "Sam Lee");
  assert.equal(sanitizeNickname("\u{1F600}".repeat(25)), "\u{1F600}".repeat(24));
  assert.equal(sanitizeNickname("a".repeat(23) + " b"), "a".repeat(23));
});

test("missing or empty nicknames use a deterministic four-digit fallback", () => {
  assert.equal(sanitizeNickname(undefined, 12), "Guest 0012");
  assert.equal(sanitizeNickname(" \u0001\n ", 9999), "Guest 9999");
});
