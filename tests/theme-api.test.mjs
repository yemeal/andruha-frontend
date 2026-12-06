import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const settingsPath = "/api/v1/settings/me";
const ownerId = "test-user";
const signal = new AbortController().signal;
let vite;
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
});

after(async () => {
  await vite?.close();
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
