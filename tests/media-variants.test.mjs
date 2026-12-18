import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createServer } from "vite";

let vite;
let createMediaDownloads;
let createMediaCache;
before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ createMediaDownloads } = await vite.ssrLoadModule(
    "/src/messaging/mediaDownloads.ts",
  ));
  ({ createMediaCache } = await vite.ssrLoadModule(
    "/src/messaging/mediaCache.ts",
  ));
});
after(async () => vite?.close());

test("повторяется только неготовая миниатюра, без запроса оригинала", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const bytes = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    bytes.push(url);
    return new Response(url);
  });
  const download = createMediaDownloads({
    async thumbnailTickets(id, items) {
      assert.equal(id, "chat");
      calls.push(items.map((item) => item.objectId));
      if (calls.length === 1)
        return [
          { url: "ready" },
          { code: "variant_pending" },
          { code: "variant_unavailable" },
          { code: "not_found" },
        ];
      return [{ url: "recovered" }];
    },
    attachmentDownload() {
      assert.fail("Для миниатюр нельзя использовать оригинал");
    },
  });
  const jobs = ["a", "b", "c", "d"].map((objectId) =>
    download(
      {
        id: "chat",
        messageId: "message",
        objectId,
        signal: new AbortController().signal,
      },
      "thumbnail",
    ),
  );
  const failed = assert.rejects(jobs[2], {
    status: 422,
    code: "variant_unavailable",
  });
  const denied = assert.rejects(jobs[3], { status: 404 });
  t.mock.timers.tick(16);
  await setImmediate();
  await Promise.all([failed, denied]);
  assert.equal(await (await jobs[0]).text(), "ready");
  assert.deepEqual(bytes, ["ready"]);
  t.mock.timers.tick(1000);
  await setImmediate();
  t.mock.timers.tick(16);
  assert.equal(await (await jobs[1]).text(), "recovered");
  assert.deepEqual(calls, [["a", "b", "c", "d"], ["b"]]);
  assert.deepEqual(bytes, ["ready", "recovered"]);
});

test("оригинал и копии кэшируются независимо и удаляются вместе", async () => {
  const cache = createMediaCache({
    get: async () => undefined,
    put() {},
    forget() {},
  });
  const signal = new AbortController().signal;
  const object = ["dialog", "message", "file"];
  const keys = [
    object,
    [...object, "preview"],
    [...object, "thumbnail"],
    [...object, "thumb320-v1"],
  ];
  let requests = 0;
  async function read(key) {
    const blob = await cache.read(key, signal, async () => {
      requests++;
      return new Blob([key[3] ?? "original"]);
    });
    return blob.text();
  }
  const expected = ["original", "preview", "thumbnail", "thumb320-v1"];
  assert.deepEqual(await Promise.all(keys.map(read)), expected);
  assert.deepEqual(await Promise.all(keys.map(read)), expected);
  assert.equal(requests, 4);
  cache.forget("dialog", "message");
  assert.deepEqual(await Promise.all(keys.map(read)), expected);
  assert.equal(requests, 8);
  cache.close();
});

test("источник оригинала определяется при том же чтении кэша", async () => {
  const stored = new Blob(["stored"]);
  const downloaded = new Blob(["downloaded"]);
  let lookups = 0;
  let requests = 0;
  const cache = createMediaCache({
    async get(key) {
      lookups++;
      return key[2] === "stored" ? stored : undefined;
    },
    put() {},
  });
  const signal = new AbortController().signal;
  const sources = [];
  const read = (object) =>
    cache.read(
      ["dialog", "message", object],
      signal,
      async () => {
        requests++;
        return downloaded;
      },
      (source) => sources.push(source),
    );
  assert.equal(await read("stored"), stored);
  assert.equal(await read("stored"), stored);
  assert.deepEqual(await Promise.all([read("new"), read("new")]), [
    downloaded,
    downloaded,
  ]);
  assert.equal(await read("new"), downloaded);
  assert.deepEqual(sources, ["cache", "cache", "network", "network", "cache"]);
  assert.equal(lookups, 2);
  assert.equal(requests, 1);
  cache.close();
});
