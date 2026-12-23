import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let createMentionProfiles;
before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ createMentionProfiles } = await vite.ssrLoadModule(
    "/src/messaging/mentionProfiles.ts",
  ));
});
after(() => vite?.close());

test("один запрос на ник до ответа и минуту после него, без продления при чтении", async (t) => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "/api/v1/profiles?username=lea");
    return Response.json({ username: "lea" });
  });
  const profiles = createMentionProfiles(new AbortController().signal);
  const first = profiles.find("lea");
  assert.equal(first, profiles.find("lea"));
  assert.equal((await first).username, "lea");
  now += 59_999;
  await profiles.find("lea");
  assert.equal(fetch.mock.callCount(), 1);
  now++;
  await profiles.find("lea");
  assert.equal(fetch.mock.callCount(), 2);
  profiles.forget("lea");
  await profiles.find("lea");
  assert.equal(fetch.mock.callCount(), 3);
});

test("404 хранится 15 секунд, сбой не мешает повторить поиск сразу", async (t) => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const status = [404, 503, 200];
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}, { status: status.shift() }),
  );
  const profiles = createMentionProfiles(new AbortController().signal);
  await assert.rejects(profiles.find("lea"), { status: 404 });
  now += 14_999;
  await assert.rejects(profiles.find("lea"), { status: 404 });
  assert.equal(fetch.mock.callCount(), 1);
  now++;
  await assert.rejects(profiles.find("lea"), { status: 503 });
  await profiles.find("lea");
  assert.equal(fetch.mock.callCount(), 3);
});

test("ограничение размера, изоляция аккаунтов и отмена при выходе", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}),
  );
  const session = new AbortController();
  const first = createMentionProfiles(session.signal);
  for (let i = 0; i < 128; i++) await first.find("user" + i);
  await first.find("user0");
  await first.find("new");
  await first.find("user0");
  await first.find("user1");
  assert.equal(fetch.mock.callCount(), 130);
  const second = createMentionProfiles(new AbortController().signal);
  await second.find("user0");
  assert.equal(fetch.mock.callCount(), 131);
  session.abort();
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
  assert.throws(() => first.find("user0"), { name: "AbortError" });
  await second.find("user0");
  assert.equal(fetch.mock.callCount(), 131);
});
