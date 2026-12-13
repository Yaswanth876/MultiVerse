import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fileWarning, uploadVideo, type UploadProgress } from "../src/lib/upload";

const file = new File(["abcdefghijklmn"], "movie.mp4", { type: "video/mp4" });

function setup(t: TestContext, rejectCompletion = false) {
  const controller = new AbortController();
  const progress: UploadProgress[] = [];
  const requests: { action: string; body: unknown }[] = [];
  const puts: Put[] = [];
  const slices = t.mock.method(file, "slice");
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.match(url, /^\/api\/rooms\/room\/uploads\//);
    const action = url.split("/").at(-1)!;
    assert.equal(new Headers(options.headers).get("clientId"), "host");
    const body = JSON.parse(String(options.body)) as { partNumber?: number };
    requests.push({ action, body });
    if (action === "init") return Response.json({ uploadId: "id", partSize: 4, partCount: 4 });
    if (action === "part-url") return Response.json({ url: `https://storage.example/${body.partNumber}` });
    if (action === "abort") return new Response(null, { status: 204 });
    if (rejectCompletion) return Response.json({ error: "Invalid MP4 file type box" }, { status: 400 });
    return Response.json({ hasVideo: true });
  });

  class Put {
    upload = { onprogress: (event: { loaded: number; total: number; lengthComputable: boolean }) => {} };
    onload = (): void => {};
    onloadend = (): void => {};
    onabort = (): void => {};
    status = 0;
    aborted = false;
    etag = "";
    size = 0;
    part = 0;
    open(method: string, url: string): void {
      assert.equal(method, "PUT");
      this.part = Number(url.split("/").at(-1));
    }
    send(blob: Blob): void {
      this.size = blob.size;
      puts.push(this);
    }
    getResponseHeader(name: string): string {
      assert.equal(name, "ETag");
      return this.etag;
    }
    abort(): void {
      this.aborted = true;
      this.onabort();
      this.onloadend();
    }
    finish(status = 200, etag = `"tag-${this.part}"`): void {
      this.status = status;
      this.etag = etag;
      this.upload.onprogress({ loaded: this.size, total: this.size, lengthComputable: true });
      this.onload();
      this.onloadend();
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
  Object.defineProperty(globalThis, "XMLHttpRequest", { value: Put, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  function start(): Promise<void> {
    return uploadVideo({
      file, roomId: "room", clientId: "host", signal: controller.signal,
      onProgress: value => progress.push(value),
    });
  }
  return { controller, progress, requests, puts, slices, start };
}

const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

test("warns before init for invalid files and allows uppercase MP4", () => {
  assert.ok(fileWarning(new File(["x"], "movie.mov")));
  assert.ok(fileWarning(new File([], "movie.mp4")));
  assert.ok(fileWarning(new File(["x"], "movie.mp4", { type: "text/plain" })));
  const large = new File(["x"], "movie.mp4");
  Object.defineProperty(large, "size", { value: 1024 ** 3 + 1 });
  assert.ok(fileWarning(large));
  assert.equal(fileWarning(new File(["x"], "movie.MP4")), null);
});

test("slices lazily with three concurrent PUTs, counts bytes and orders ETags", async t => {
  const { start, requests, puts, slices, progress } = setup(t);
  const result = start();
  await tick();
  assert.equal(puts.length, 3);
  assert.equal(slices.mock.callCount(), 3);
  puts[1].finish();
  await tick();
  assert.equal(progress.at(-1)?.uploaded, 4);
  assert.equal(puts[3].size, 2);
  puts[3].finish();
  puts[0].finish();
  puts[2].finish();
  await result;
  assert.equal(progress.at(-1)?.uploaded, file.size);
  assert.ok(progress.at(-1)?.finalizing);
  assert.ok(progress.some(value => value.bytesPerSecond > 0));
  assert.deepEqual(requests.at(-1), { action: "complete", body: {
    uploadId: "id", parts: [1, 2, 3, 4].map(partNumber => ({ partNumber, etag: `"tag-${partNumber}"` })),
  } });
});

test("cancel during init waits for the ID before aborting, without slicing", async t => {
  const { start, controller, requests, slices } = setup(t);
  const result = start();
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(requests.map(r => r.action), ["init", "abort"]);
  assert.deepEqual(requests.at(-1)?.body, { uploadId: "id" });
  assert.equal(slices.mock.callCount(), 0);
});

test("missing ETag stops the other PUTs and aborts the upload exactly once", async t => {
  const { start, puts, requests } = setup(t);
  const result = start();
  await tick();
  puts[0].finish(200, "");
  await assert.rejects(result, /ETag/);
  assert.ok(puts[1].aborted && puts[2].aborted);
  assert.deepEqual(requests.map(r => r.action), ["init", "part-url", "part-url", "part-url", "abort"]);
});

test("a rejected completion calls abort and preserves the server's error", async t => {
  const { start, puts, requests } = setup(t, true);
  const result = start();
  await tick();
  for (const put of puts) put.finish();
  await tick();
  puts[3].finish();
  await assert.rejects(result, /Invalid MP4/);
  assert.deepEqual(requests.slice(-2).map(r => r.action), ["complete", "abort"]);
});

test("cancel interrupts a retry delay and releases all active PUTs", async t => {
  const { start, controller, requests, puts } = setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = start();
  await tick();
  puts[0].finish(503);
  await tick();
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  t.mock.timers.tick(5000);
  await tick();
  assert.ok(puts[1].aborted && puts[2].aborted);
  assert.equal(puts.length, 3);
  assert.equal(requests.at(-1)?.action, "abort");
});

test("retries three times with exponential delays and rolls back failed progress", async t => {
  const { start, requests, puts, progress } = setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = start();
  await tick();
  for (const [index, delay] of [500, 1000, 2000].entries()) {
    puts.at(index ? -1 : 0)!.finish(503);
    await tick();
    assert.equal(progress.at(-1)?.uploaded, 0);
    t.mock.timers.tick(delay - 1);
    await tick();
    assert.equal(puts.length, 3 + index);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(puts.length, 4 + index);
    assert.equal(puts.at(-1)?.part, 1);
  }
  puts.at(-1)!.finish(503);
  await assert.rejects(result, /503/);
  assert.equal(requests.at(-1)?.action, "abort");
  assert.ok(puts[1].aborted && puts[2].aborted);
});
