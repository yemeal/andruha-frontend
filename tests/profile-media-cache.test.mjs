import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const bannerId = "01a298d3-7ced-7583-8751-7b5be6157dfe";
const posterId = "01a299da-99b2-743c-83de-4869ed6e11b0";
let vite;
let createProfileMediaCache;

before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ createProfileMediaCache } = await vite.ssrLoadModule(
    "/src/messaging/profileAvatars.ts",
  ));
});
after(() => vite?.close());

test("повторное открытие своего баннера использует один билет и один файл за сессию", async (t) => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    return url.startsWith("/api/")
      ? Response.json({ url: "https://storage.invalid/banner", expiresAt: "" })
      : new Response("banner");
  });
  const session = new AbortController();
  const cache = createProfileMediaCache(session.signal, () => "owner");
  const signal = new AbortController().signal;
  const [first, second] = await Promise.all([
    cache.readBanner("owner", bannerId, false, signal),
    cache.readBanner("owner", bannerId, false, signal),
  ]);
  assert.equal(first, second);
  now += 90_000;
  assert.equal(await cache.readBanner("owner", bannerId, false, signal), first);
  assert.equal(calls.length, 2);
  await cache.readBanner("owner", posterId, true, signal);
  assert.equal(calls.length, 4);
  assert.match(calls[2], /poster=true/);
  cache.invalidate("owner", "banner");
  await cache.readBanner("owner", bannerId, false, signal);
  assert.equal(calls.length, 6);
  session.abort();
  await assert.rejects(cache.readBanner("owner", bannerId, false, signal), {
    name: "AbortError",
  });
});

test("чужой баннер повторно проверяет приватность без повторной загрузки файла", async (t) => {
  let now = 100;
  let allowed = true;
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    if (!url.startsWith("/api/")) return new Response("banner");
    return allowed
      ? Response.json({ url: "https://storage.invalid/banner", expiresAt: "" })
      : Response.json({}, { status: 404 });
  });
  const cache = createProfileMediaCache(
    new AbortController().signal,
    () => "me",
  );
  const signal = new AbortController().signal;
  const first = await cache.readBanner("other", bannerId, false, signal);
  now += 59_999;
  assert.equal(await cache.readBanner("other", bannerId, false, signal), first);
  assert.equal(fetch.mock.callCount(), 2);
  now++;
  assert.equal(await cache.readBanner("other", bannerId, false, signal), first);
  assert.equal(fetch.mock.callCount(), 3);
  allowed = false;
  now += 60_000;
  await assert.rejects(cache.readBanner("other", bannerId, false, signal), {
    status: 404,
  });
  assert.equal(fetch.mock.callCount(), 4);
});
