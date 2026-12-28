import { journalSocket } from "./journal-fixture.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { preview, transformWithOxc } from "vite";

// Реальные IndexedDB, компоненты и перезагрузки. Сеть ограничена локальными ответами.
const server = await preview({
  configFile: false,
  build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = server.resolvedUrls.local[0];
const base = "/api/v1/dialogues/";
const date = new Date().toISOString();
let user = "alex";
const attachment = {
  objectId: "photo",
  mediaType: "image/png",
  sizeBytes: 120,
};
const photo = {
  messageId: "first",
  dialogId: "group",
  clientMessageId: "first",
  senderId: user,
  text: "подпись",
  sentAt: date,
  position: 1,
  version: 1,
  attachmentIds: ["photo"],
  attachments: [attachment],
};
const tail = {
  ...photo,
  messageId: "last",
  clientMessageId: "last",
  position: 2,
  text: "последнее",
  attachments: [],
  attachmentIds: [],
};
const group = {
  dialogId: "group",
  createdAt: date,
  title: "группа",
  kind: "GROUP",
  ownerId: user,
  participantIds: [user],
  version: 1,
  avatarObjectId: "avatar",
};
let history = [photo, tail];
let available = true;
let events = [];
let cursor = "first";
const counts = { history: 0, detail: 0, ticket: 0, bytes: 0 };
const cursors = [];
const errors = [];
let browser;

// Ограничиваем оценку квоты, оставляя транзакции и вытеснение в реальной IndexedDB.
async function checkMediaLimits() {
  const page = await browser.newPage();
  const file = "src/messaging/browserCache.ts";
  const { code } = await transformWithOxc(await readFile(file, "utf8"), file);
  await page.route("**/*", (route) =>
    route.request().url() === origin + "cache.js"
      ? route.fulfill({ contentType: "text/javascript", body: code })
      : route.fulfill({
          contentType: "text/html",
          body: "<title>cache</title>",
        }),
  );
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const { createBrowserCache } = await import("/cache.js");
    // В 20 % от 100 байт помещаются два файла по 10 байт.
    navigator.storage.estimate = async () => ({ quota: 100 });
    const cache = createBrowserCache("budget", () => {});
    const other = createBrowserCache("budget", () => {});
    const key = (n) => ["chat", String(n), "object"];
    const file = (size) => new Blob([new Uint8Array(size)]);
    let now = Date.now();
    Date.now = () => ++now;
    await cache.put(key(1), file(10));
    await other.put(key(2), file(10));
    await cache.get(key(1));
    await other.put(key(3), file(10));
    const sizes = () =>
      Promise.all(
        [1, 2, 3].map(async (n) => (await cache.get(key(n)))?.size ?? 0),
      );
    const recent = await sizes();
    await other.put(key(3), file(4));
    await cache.put(key(2), file(6));
    const replaced = await sizes();
    await cache.forget("chat", "1");
    await other.put(key(1), file(10));
    await cache.put(key(4), file(21));
    const afterRemoval = await sizes();
    const oversized = !!(await cache.get(key(4)));
    await other.forget("chat");
    const revoked = await sizes();
    other.close(false);
    cache.close(true);
    return { recent, replaced, afterRemoval, oversized, revoked };
  });
  assert.deepEqual(result, {
    recent: [10, 0, 10],
    replaced: [10, 6, 4],
    afterRemoval: [10, 6, 4],
    oversized: false,
    revoked: [0, 0, 0],
  });
  const timeout = await page.evaluate(async () => {
    const { createBrowserCache } = await import("/cache.js");
    navigator.storage.estimate = () => new Promise(() => {});
    const cache = createBrowserCache("stalled", () => {});
    const key = ["chat", "message", "file"];
    const result = await Promise.race([
      cache.get(key).then((value) => value === undefined),
      new Promise((resolve) => setTimeout(() => resolve(false), 2500)),
    ]);
    cache.close(true);
    return result;
  });
  assert.equal(
    timeout,
    true,
    "Зависание дискового кеша не должно блокировать загрузку",
  );
  await page.close();
  console.log(
    "PASS квота браузера, вытеснение по давности, замена и удаление в двух соединениях",
  );
}

async function checkScrollDuringDownload() {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => errors.push(error.message));
  const items = [
    photo,
    ...Array.from({ length: 32 }, (_, i) => ({
      ...tail,
      position: i + 2,
      messageId: "row-" + i,
      clientMessageId: "row-" + i,
      text: "сообщение " + i,
    })),
  ];
  const transfer = Promise.withResolvers();
  let tickets = 0;
  let downloads = 0;
  await page.routeWebSocket(/.*/, (socket) => journalSocket(socket));
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === base + "group/messages")
      return route.fulfill({ json: { items, nextCursor: null } });
    if (path.endsWith("/attachments/photo/download")) tickets++;
    if (path === "/blob/photo") {
      downloads++;
      await transfer.promise;
    }
    return serve(route);
  });
  try {
    await page.goto(origin + "app");
    const started = page.waitForRequest(origin + "blob/photo");
    await page.locator('.chat-item[data-dialog-id="group"]').click();
    const history = page.locator(".conversation-messages");
    const tile = page.locator(".photo-tile");
    await tile.waitFor({ state: "attached" });
    await history.evaluate((el) => (el.scrollTop = 0));
    await page.locator('.photo-tile[aria-busy="true"]').waitFor();
    await started;
    for (let i = 0; i < 3; i++) {
      await history.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await page
        .locator('.photo-tile[aria-busy="false"]')
        .waitFor({ state: "attached" });
      await history.evaluate((el) => (el.scrollTop = 0));
      await page.locator('.photo-tile[aria-busy="true"]').waitFor();
    }
    transfer.resolve();
    await tile.locator("img").evaluate((img) => img.decode());
    assert.deepEqual({ tickets, downloads }, { tickets: 1, downloads: 1 });
    console.log(
      "PASS три возврата к загружаемому фото, один запрос ссылки и один запрос файла",
    );
  } finally {
    transfer.resolve();
    await page.close();
  }
}

async function serve(route) {
  const url = new URL(route.request().url());
  if (url.origin !== new URL(origin).origin) return route.abort();
  const path = url.pathname;
  const json = (body) => route.fulfill({ json: body });
  if (path.startsWith("/blob/")) {
    counts.bytes++;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle r="20"/></svg>',
    });
  }
  if (!path.startsWith("/api/")) return route.continue();
  if (path === "/api/v1/auth/me")
    return json({ id: user, email: "test@example.org" });
  if (path === "/api/v1/auth/logout") return route.fulfill({ status: 204 });
  if (path === "/api/v1/profiles/me")
    return json({ user_id: user, display_name: "тест", status: "ACTIVE" });
  if (path === "/api/v1/settings/me")
    return json({ user_id: user, theme: "system", version: 1 });
  if (path === "/api/v1/profiles/batch") return json([]);
  const saved = {
    dialogId: "saved",
    kind: "SAVED",
    createdAt: date,
    participantIds: [user],
    lastPosition: 0,
    lastMessage: null,
  };
  const card = { ...group, group, lastPosition: 2, lastMessage: tail };
  if (path === base)
    return json({
      items: available ? [saved, card] : [saved],
      nextCursor: null,
    });
  if (path === base + "saved") return json(saved);
  if (path === base + "saved/messages")
    return json({ items: [], nextCursor: null });
  if (path === base + "group") {
    counts.detail++;
    return json(card);
  }
  if (path === base + "group/messages") {
    counts.history++;
    return json({ items: history, nextCursor: null });
  }
  if (path.endsWith("/download")) {
    counts.ticket++;
    return json({
      url: origin + "blob/" + path.split("/").at(-2),
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
  }
  errors.push(path);
  await route.abort();
}

try {
  browser = await chromium.launch();
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.routeWebSocket(/.*/, (socket) =>
    journalSocket(socket, (from) => {
      cursors.push(from);
      if (cursor === "fresh" && from === "expired")
        return { code: "full_resync_required", retryable: false };
      return { items: from === cursor ? [] : events, cursor, hasMore: false };
    }),
  );
  await page.route("**/*", serve);
  const select = (id) =>
    page.locator('[data-dialog-id="' + id + '"].chat-item').click();
  async function openGroup() {
    await select("group");
    await page
      .locator(".conversation-messages")
      .getByText("последнее", { exact: true })
      .waitFor();
    await page.locator(".chat-item.active img").evaluate((img) => img.decode());
    if (!history[0].isDeleted)
      await page.locator(".photo-tile img").evaluate((img) => img.decode());
  }
  await page.goto(origin + "app");
  await openGroup();
  const cold = { history: 1, detail: 1, ticket: 2, bytes: 2 };
  assert.deepEqual(counts, cold);
  await page.clock.setFixedTime(new Date(Date.now() + 6 * 60_000));
  await select("saved");
  await openGroup();
  assert.deepEqual(counts, cold);
  const next = cursors.length;
  await page.reload();
  await openGroup();
  assert.equal(cursors[next], "first");
  assert.deepEqual(counts, cold);
  console.log(
    "PASS первый просмотр",
    cold,
    "повтор и перезагрузка без дополнительных запросов истории и медиа",
  );

  const edit = { ...photo, version: 2, isEdited: true, text: "правка" };
  history = [edit, tail];
  events = [
    {
      eventId: "edit",
      type: "message.edited.v1",
      dialogId: "group",
      message: edit,
    },
  ];
  cursor = "second";
  await page.reload();
  await openGroup();
  await page
    .locator(".message-row")
    .getByText("правка", { exact: true })
    .waitFor();
  assert.deepEqual(counts, cold);
  const tombstone = {
    dialogId: "group",
    messageId: "first",
    position: 1,
    version: 3,
    isDeleted: true,
  };
  history = [tombstone, tail];
  events = [
    {
      eventId: "delete",
      type: "message.deleted.v1",
      dialogId: "group",
      message: tombstone,
    },
  ];
  cursor = "expired";
  await page.reload();
  await openGroup();
  assert.equal(await page.locator(".photo-tile").count(), 0);
  assert.deepEqual(counts, cold);
  console.log(
    "PASS правка и удаление внутри истории через sync при прежнем последнем сообщении",
  );

  events = [];
  cursor = "fresh";
  await page.reload();
  await openGroup();
  assert.equal(counts.history, 2);
  assert.equal(counts.bytes, 2);
  group.avatarObjectId = "new-avatar";
  group.version++;
  await page.reload();
  await openGroup();
  assert.equal(counts.bytes, 3);
  available = false;
  await page.reload();
  await select("saved");
  assert.equal(await page.locator('[data-dialog-id="group"]').count(), 0);
  available = true;
  const before = counts.history;
  await page.reload();
  await openGroup();
  assert.equal(counts.history, before + 1);
  assert.equal(counts.bytes, 4);
  console.log(
    "PASS восстановление после 410, смена аватара, потеря и возврат доступа",
  );

  user = "boris";
  group.participantIds = [user];
  tail.senderId = user;
  await page.reload();
  await openGroup();
  assert.equal(counts.bytes, 5);
  await page.getByLabel("открыть свой профиль").click();
  await page.locator(".logout-section").waitFor();
  // Отодвигаем замороженные часы от момента регистрации обработчиков Vue.
  await page.clock.setFixedTime(new Date(Date.now() + 7 * 60_000));
  await page.getByRole("button", { name: "выйти из аккаунта" }).click();
  await page.locator(".profile-pane dialog[open]").waitFor();
  await page.clock.setFixedTime(new Date(Date.now() + 8 * 60_000));
  await page.getByRole("button", { name: "выйти", exact: true }).click();
  await page.waitForURL(origin);
  await page.goto(origin + "app");
  await openGroup();
  assert.equal(counts.bytes, 6);
  console.log("PASS изоляция аккаунтов и очистка при выходе");

  const cachedHistory = counts.history;
  await page.clock.setFixedTime(new Date(Date.now() + 15 * 24 * 60 * 60_000));
  await page.reload();
  await openGroup();
  assert.equal(counts.bytes, 6);
  await page.clock.setFixedTime(new Date(Date.now() + 32 * 24 * 60 * 60_000));
  await page.reload();
  await openGroup();
  assert.equal(counts.bytes, 6);
  await page.clock.setFixedTime(new Date(Date.now() + 63 * 24 * 60 * 60_000));
  await page.reload();
  await openGroup();
  assert.equal(counts.bytes, 7);
  assert.equal(counts.history, cachedHistory);
  console.log(
    "PASS просмотр продлевает хранение, через 31 день простоя повторно запрошен только файл",
  );

  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw new DOMException("Недоступно", "SecurityError");
      },
    });
  });
  await page.reload();
  await openGroup();
  assert.equal(counts.bytes, 8);
  const withoutDisk = { ...counts };
  await select("saved");
  await openGroup();
  assert.deepEqual(counts, withoutDisk);
  console.log("PASS при запрете IndexedDB работает кэш вкладки");
  await checkScrollDuringDownload();
  assert.deepEqual(errors, []);
  await checkMediaLimits();
} finally {
  await browser?.close();
  await server.close();
}
