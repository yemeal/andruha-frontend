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

test("после временного сбоя аватар повторно проверяется один раз для всех экранов", async (t) => {
  let time = 0;
  t.mock.method(Date, "now", () => time);
  let tickets = 0;
  let files = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (!url.startsWith("/api/")) {
      files++;
      return new Response("photo");
    }
    if (++tickets === 2) return Response.json({}, { status: 503 });
    return Response.json({ url: "https://storage.invalid/avatar" });
  });
  const session = new AbortController();
  const cache = createProfileMediaCache(session.signal, () => "me");
  const read = () => cache.readAvatar("peer", bannerId, session.signal);
  const row = await read();
  time += 59_999;
  assert.equal(await read(), row);
  assert.deepEqual([tickets, files], [1, 1]);
  time++;
  const [header, card] = await Promise.all([read(), read()]);
  assert.equal(header, row);
  assert.equal(card, row);
  assert.deepEqual([tickets, files], [3, 1]);
  session.abort();
});

test("аватар не выдаётся без подтверждения доступа, повторов при запрете и Retry-After нет", async (t) => {
  let time = 100;
  t.mock.method(Date, "now", () => time);
  let status = 200;
  let tickets = 0;
  let files = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (!url.startsWith("/api/")) {
      files++;
      return new Response("photo");
    }
    tickets++;
    return Response.json(
      { url: "https://storage.invalid/avatar" },
      {
        status,
        headers: status === 503 ? { "Retry-After": "30" } : {},
      },
    );
  });
  const session = new AbortController();
  const cache = createProfileMediaCache(session.signal, () => "me");
  const read = () => cache.readAvatar("peer", bannerId, session.signal);
  const row = await read();
  time += 60_000;
  status = 503;
  await assert.rejects(read(), { status });
  await assert.rejects(read(), { status });
  assert.equal(tickets, 2);
  time += 30_000;
  status = 200;
  assert.equal(await read(), row);
  time += 60_000;
  status = 403;
  await assert.rejects(read(), { status });
  assert.deepEqual([tickets, files], [4, 1]);
  status = 200;
  assert.notEqual(await read(), row);
  assert.deepEqual([tickets, files], [5, 2]);
  session.abort();
});

test("смена аватара отменяет старую проверку и отключает закрытые компоненты", async (t) => {
  let time = 0;
  t.mock.method(Date, "now", () => time);
  const pending = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let tickets = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (!url.startsWith("/api/")) return new Response(url);
    if (++tickets === 2) {
      requested.resolve();
      return pending.promise;
    }
    return Response.json({ url: "https://storage.invalid/avatar-" + tickets });
  });
  const session = new AbortController();
  const cache = createProfileMediaCache(session.signal, () => "me");
  const row = new AbortController();
  const updates = [];
  const first = await cache.readAvatar("peer", bannerId, row.signal, (photo) =>
    updates.push(photo),
  );
  const offscreen = new AbortController();
  await cache.readAvatar("peer", bannerId, offscreen.signal, () =>
    assert.fail("закрытый компонент"),
  );
  offscreen.abort();
  time += 60_000;
  const old = cache.readAvatar("peer", bannerId, session.signal);
  await requested.promise;
  cache.invalidate("peer", "avatar");
  const current = await cache.readAvatar("peer", posterId, session.signal);
  pending.resolve(Response.json({ url: "https://storage.invalid/old" }));
  await assert.rejects(old, { name: "AbortError" });
  assert.deepEqual(updates, [first, undefined]);
  assert.equal(
    await cache.readAvatar("peer", posterId, session.signal),
    current,
  );
  assert.equal(tickets, 3);
  row.abort();
  session.abort();
});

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
