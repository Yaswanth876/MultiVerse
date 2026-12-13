import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigurationError, parseConfig } from "../src/configSchema";

const local = {
  PORT: "5000",
  NODE_ENV: "test",
  MONGO_URI: "mongodb://127.0.0.1:27017/video_stream_mvp",
  CLIENT_ORIGIN: "https://watch.example:443/, http://localhost:5173, https://watch.example",
  STORAGE_DRIVER: "local",
  UPLOAD_DIR: "./uploads",
  MAX_UPLOAD_MB: "2.5",
  SIGNED_URL_TTL_SECONDS: "900",
};

test("local configuration is typed, normalized and frozen without R2 settings", () => {
  const config = parseConfig({ ...local, R2_BUCKET: "", UNRELATED: "ignored" });
  assert.deepEqual(config, {
    ...local,
    PORT: 5000,
    CLIENT_ORIGIN: ["https://watch.example", "http://localhost:5173"],
    MAX_UPLOAD_MB: 2.5,
    SIGNED_URL_TTL_SECONDS: 900,
    ROOM_TTL_DAYS: 7,
    MAX_ACTIVE_ROOMS: 1000,
    MAX_ROOMS_PER_CLIENT: 5,
  });
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.CLIENT_ORIGIN));
});

test("room capacity limits are configurable positive integers", () => {
  const config = parseConfig({ ...local, MAX_ACTIVE_ROOMS: "90", MAX_ROOMS_PER_CLIENT: "2" });
  assert.equal(config.MAX_ACTIVE_ROOMS, 90);
  assert.equal(config.MAX_ROOMS_PER_CLIENT, 2);
  assert.throws(() => parseConfig({ ...local, MAX_ACTIVE_ROOMS: "0" }), /MAX_ACTIVE_ROOMS/);
  assert.throws(() => parseConfig({ ...local, MAX_ROOMS_PER_CLIENT: "1.5" }), /MAX_ROOMS_PER_CLIENT/);
});

test("room retention accepts only positive whole days", () => {
  assert.equal(parseConfig({ ...local, ROOM_TTL_DAYS: "14" }).ROOM_TTL_DAYS, 14);
  for (const value of ["0", "-1", "1.5", "", "never"]) {
    assert.throws(() => parseConfig({ ...local, ROOM_TTL_DAYS: value }), /ROOM_TTL_DAYS/);
  }
});

test("every common variable is required and reported together", () => {
  assert.throws(() => parseConfig({}), (error: unknown) => {
    assert.ok(error instanceof ConfigurationError);
    for (const key of Object.keys(local)) assert.ok(error.message.includes(key), key);
    assert.doesNotMatch(error.message, /R2_/);
    return true;
  });
});

test("invalid settings are reported together without exposing supplied values", () => {
  const invalid = {
    PORT: "65536",
    NODE_ENV: "private-value",
    MONGO_URI: "mongodb://name:private-value@",
    CLIENT_ORIGIN: "https://watch.example,https://name:private-value@other.example",
    STORAGE_DRIVER: "private-value",
    UPLOAD_DIR: " ",
    MAX_UPLOAD_MB: "0",
    SIGNED_URL_TTL_SECONDS: "1.5",
  };
  assert.throws(() => parseConfig(invalid), (error: unknown) => {
    assert.ok(error instanceof ConfigurationError);
    assert.doesNotMatch(error.message, /private-value/);
    for (const key of Object.keys(invalid)) assert.ok(error.message.includes(key), key);
    return true;
  });
});

test("origins must be explicit HTTP(S) origins with no empty list entries", () => {
  for (const value of ["*", "https://*.example", "file:///tmp", "https://watch.example/path",
    "https://watch.example?query", "https://watch.example,", "https://watch.example#fragment"]) {
    assert.throws(() => parseConfig({ ...local, CLIENT_ORIGIN: value }), /CLIENT_ORIGIN/);
  }
  assert.throws(() => parseConfig({ ...local, CLIENT_ORIGIN: "https://watch.example, " }),
    /CLIENT_ORIGIN \(entry 2\): Required$/);
});

test("R2 requires all four settings even if common settings also fail", () => {
  const r2 = { ...local, STORAGE_DRIVER: "r2" };
  const settings = {
    R2_ACCOUNT_ID: "test-account",
    R2_ACCESS_KEY_ID: "test-key",
    R2_SECRET_ACCESS_KEY: "test-secret",
    R2_BUCKET: "test-bucket",
  };
  assert.throws(() => parseConfig({ ...r2, PORT: undefined, R2_BUCKET: " " }), (error: unknown) => {
    assert.ok(error instanceof ConfigurationError);
    assert.match(error.message, /PORT/);
    for (const key of Object.keys(settings)) assert.ok(error.message.includes(key), key);
    return true;
  });
  const config = parseConfig({ ...r2, ...settings });
  assert.equal(config.STORAGE_DRIVER, "r2");
  assert.equal(config.R2_BUCKET, settings.R2_BUCKET);
  assert.throws(() => parseConfig({ ...r2, ...settings, PORT: "0" }), (error: unknown) => {
    assert.ok(error instanceof ConfigurationError);
    assert.doesNotMatch(error.message, /test-secret|test-key/);
    return true;
  });
});
