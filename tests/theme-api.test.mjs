import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createServer } from "vite";

const settingsPath = "/api/v1/settings/me";
const ownerId = "test-user";
const signal = new AbortController().signal;
let vite;
let createAppearanceSettings;
let getMyTheme;
let updateMyTheme;

before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ getMyTheme, updateMyTheme } = await vite.ssrLoadModule("/src/api.ts"));
  ({ createAppearanceSettings } =
    await vite.ssrLoadModule("/src/appearance.ts"));
});

after(async () => {
  await vite?.close();
});

test("возвраты во вкладку читают тему не чаще раза в минуту, сохранение проверяет версию сразу", async (t) => {
  const session = new AbortController();
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  t.after(() => {
    session.abort();
    delete globalThis.window;
    delete globalThis.document;
  });
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const methods = [];
  t.mock.method(globalThis, "fetch", async (path, init) => {
    assert.equal(path, settingsPath);
    methods.push(init.method ?? "GET");
    const saved = init.method === "PATCH";
    return Response.json({
      user_id: ownerId,
      theme: saved ? "dark" : "light",
      version: saved ? 2 : 1,
    });
  });
  const settings = createAppearanceSettings(session.signal);
  settings.start(ownerId);
  await setImmediate();
  assert.equal(settings.appearance.value, "light");
  for (const delay of [1, 5_000, 10_000, 59_999]) {
    now = 100 + delay;
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await setImmediate();
  }
  assert.deepEqual(methods, ["GET"]);
  now++;
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(methods, ["GET"]);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await setImmediate();
  window.dispatchEvent(new Event("focus"));
  await setImmediate();
  assert.deepEqual(methods, ["GET", "GET"]);
  await settings.save("dark");
  assert.deepEqual(methods, ["GET", "GET", "GET", "PATCH"]);
  assert.equal(settings.appearance.value, "dark");
  session.abort();
  now += 60_000;
  window.dispatchEvent(new Event("focus"));
  assert.equal(methods.length, 4);
});

test("weak response ETags still send a strong If-Match for theme changes", async (t) => {
  t.mock.method(globalThis, "fetch", async (path, init) => {
    assert.equal(path, settingsPath);
    if (init.method === "PATCH") {
      const headers = new Headers(init.headers);
      assert.equal(headers.get("If-Match"), '"1"');
      assert.equal(headers.get("Idempotency-Key"), "theme-write");
      assert.deepEqual(JSON.parse(init.body), { theme: "light" });
      return Response.json(
        { user_id: ownerId, theme: "light", version: 2 },
        { headers: { ETag: 'W/"2"' } },
      );
    }
    return Response.json(
      { user_id: ownerId, theme: "system", version: 1 },
      { headers: { ETag: 'W/"1"' } },
    );
  });

  const current = await getMyTheme(ownerId, signal);
  assert.deepEqual(current, { theme: "system", version: 1, etag: '"1"' });
  assert.deepEqual(
    await updateMyTheme(
      ownerId,
      { theme: "light", etag: current.etag, key: "theme-write" },
      signal,
    ),
    { theme: "light", version: 2, etag: '"2"' },
  );
});

test("theme settings can use the body version when the response ETag is absent", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ user_id: ownerId, theme: "dark", version: 3 }),
  );

  assert.deepEqual(await getMyTheme(ownerId, signal), {
    theme: "dark",
    version: 3,
    etag: '"3"',
  });
});

test("theme settings reject an ETag that disagrees with the body version", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { user_id: ownerId, theme: "system", version: 1 },
      { headers: { ETag: 'W/"2"' } },
    ),
  );

  await assert.rejects(getMyTheme(ownerId, signal), {
    code: "settings.invalid_response",
  });
});
