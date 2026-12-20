import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const dialogues = "/api/v1/dialogues";
const timestamp = "2026-12-03T00:00:00Z";
const direct = {
  dialogId: "direct",
  kind: "DIRECT",
  participantIds: ["alex", "boris"],
  createdAt: timestamp,
  lastPosition: 0,
  lastMessage: null,
};
const saved = {
  ...direct,
  dialogId: "saved",
  kind: "SAVED",
  participantIds: ["alex"],
};

let vite;
let createMessagingSession;

before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ createMessagingSession } = await vite.ssrLoadModule(
    "/src/messaging/session.ts",
  ));
});

after(async () => {
  await vite?.close();
});

function message(changes = {}) {
  return {
    messageId: "message-1",
    dialogId: "direct",
    senderId: "alex",
    clientMessageId: "client-1",
    text: "hello",
    attachmentIds: [],
    position: 1,
    version: 1,
    sentAt: timestamp,
    editedAt: null,
    isEdited: false,
    ...changes,
  };
}

function syncPage(cursor, items = [], hasMore = false) {
  return { cursor, items, hasMore };
}

function messageEvent(snapshot, eventId = "persisted-1") {
  return {
    eventId,
    type: "message.persisted.v1",
    dialogId: snapshot.dialogId,
    message: snapshot,
  };
}

function deferredResponse() {
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function startSession(t, dialog = direct, storage = new Map(), initial = []) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets = [];
  const syncCursors = [];
  const pages = new Map([[null, syncPage("checkpoint-0", initial)]]);
  const unexpected = [];
  const routes = new Map();

  class Socket extends EventTarget {
    static OPEN = 1;

    readyState = 0;
    sent = [];

    constructor(url) {
      super();
      this.url = url.href;
      sockets.push(this);
    }

    send(frame) {
      const request = JSON.parse(frame);
      if (request.type !== "sync.request.v1") return this.sent.push(request);
      const { cursor } = request.payload;
      syncCursors.push(cursor);
      const read = routes.get("sync.request.v1");
      const reply = read
        ? read(cursor)
        : (pages.get(cursor) ?? syncPage(cursor));
      Promise.resolve(reply).then((payload) => {
        this.frame({
          type: payload.code ? "error.v1" : "sync.page.v1",
          requestId: request.requestId,
          payload,
        });
      });
    }

    frame(frame) {
      this.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(frame) }),
      );
    }

    ready(payload = { sendAvailable: true, receiptsAvailable: true }) {
      this.readyState = Socket.OPEN;
      this.frame({
        type: "connection.ready.v1",
        payload: { syncAvailable: true, ...payload },
      });
    }

    close(code = 1000) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event("close"), { code }));
    }
  }

  const window = Object.assign(new EventTarget(), {
    location: { href: "https://messaging.test/app" },
    setTimeout,
    clearTimeout,
  });
  const document = Object.assign(new EventTarget(), { hidden: false });
  const originals = new Map();
  for (const [name, value] of Object.entries({
    document,
    localStorage: {
      get length() {
        return storage.size;
      },
      key: (index) => [...storage.keys()][index] ?? null,
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    navigator: { onLine: true },
    WebSocket: Socket,
    window,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }

  t.mock.method(globalThis, "fetch", async (path, init) => {
    const url = new URL(path, window.location.href);
    const route = `${init.method ?? "GET"} ${url.pathname}`;
    if (routes.has(route)) return routes.get(route)(url, init);
    if (route === `GET ${dialogues}/`)
      return Response.json({ items: [dialog, saved], nextCursor: null });
    if (route === `GET ${dialogues}/${dialog.dialogId}`)
      return Response.json(dialog);
    if (route === `GET ${dialogues}/${dialog.dialogId}/messages`)
      return Response.json({ items: [], nextCursor: null });
    if (route === "POST /api/v1/profiles/batch") return Response.json([]);
    unexpected.push(route);
    return Response.json({ code: "fixture.missing" }, { status: 501 });
  });

  const session = createMessagingSession(() => assert.fail("expired session"));
  t.after(() => {
    session.stop();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    assert.deepEqual(unexpected, []);
  });
  session.start("alex");
  return { session, sockets, syncCursors, pages, routes };
}

async function until(predicate, description) {
  for (let turn = 0; turn < 30; turn++) {
    if (predicate()) return;
    await setImmediate();
  }
  assert.fail(description);
}

async function selectDirect(session) {
  await until(() => session.dialogList.value.length === 2, "list not loaded");
  session.select("direct");
  await until(() => session.activeFeed.value?.loaded, "history not loaded");
  return session.activeFeed.value;
}

test("saved stays pinned while new conversations and invitations rank by their latest activity", async (t) => {
  const existing = {
    ...direct,
    lastPosition: 1,
    lastMessage: message({ sentAt: "2026-12-03T10:00:00Z" }),
  };
  const { session, routes } = startSession(t, existing);
  await until(() => session.dialogList.value.length === 2, "list not loaded");
  const recentlyCreated = {
    ...direct,
    dialogId: "new-direct",
    participantIds: ["alex", "peter"],
    createdAt: "2026-12-03T11:00:00Z",
  };
  const group = {
    ...direct,
    dialogId: "group",
    kind: "GROUP",
    group: {
      dialogId: "group",
      kind: "GROUP",
      title: "группа",
      ownerId: "boris",
      participantIds: ["boris", "alex"],
      createdAt: timestamp,
      version: 2,
      avatarObjectId: null,
      lastMemberAddedAt: "2026-12-03T12:00:00Z",
    },
  };
  routes.set(`GET ${dialogues}/`, () =>
    Response.json({
      items: [
        existing,
        { ...saved, createdAt: "2026-12-03T13:00:00Z" },
        recentlyCreated,
        group,
      ],
      nextCursor: null,
    }),
  );
  await session.refreshList();
  assert.deepEqual(
    session.dialogList.value.map((dialog) => dialog.dialogId),
    ["saved", "group", "new-direct", "direct"],
  );
});

test("presence follows the open Direct and drops frames from a previous view", async (t) => {
  const { session, sockets, routes } = startSession(t);
  routes.set(`GET ${dialogues}/saved`, () => Response.json(saved));
  routes.set(`GET ${dialogues}/saved/messages`, () =>
    Response.json({ items: [], nextCursor: null }),
  );
  const socket = sockets[0];
  socket.ready({ presenceAvailable: true });
  await selectDirect(session);
  assert.equal(session.presencePending.value, true);
  t.mock.timers.tick(500);
  const request = socket.sent.find(
    (frame) => frame.type === "presence.watch.v1",
  );
  assert.ok(request, "opening a Direct should request its presence snapshot");
  assert.deepEqual(request.payload, { dialogId: "direct" });
  const snapshot = {
    type: "presence.snapshot.v1",
    requestId: request.requestId,
    payload: {
      dialogId: "direct",
      items: [{ userId: "boris", online: true, lastSeenAt: null }],
    },
  };
  socket.frame({ ...snapshot, requestId: "an-old-request" });
  assert.equal(session.presenceActivities.value.size, 0);
  assert.equal(session.presencePending.value, true);
  socket.frame(snapshot);
  assert.equal(session.presencePending.value, false);
  assert.equal(session.presenceActivities.value.get("boris")?.online, true);

  const lastSeenAt = Date.parse(timestamp);
  const change = {
    type: "presence.changed.v1",
    payload: { dialogId: "direct", userId: "boris", online: false, lastSeenAt },
  };
  socket.frame(change);
  assert.equal(
    session.presenceActivities.value.get("boris")?.lastSeenAt,
    lastSeenAt,
  );
  t.mock.timers.tick(61000);
  assert.equal(
    socket.sent.filter((frame) => frame.type === "presence.watch.v1").length,
    1,
  );

  session.select("saved");
  assert.deepEqual(socket.sent.at(-1)?.payload, { dialogId: null });
  assert.equal(session.presencePending.value, false);
  socket.frame(snapshot);
  socket.frame(change);
  assert.equal(session.presenceActivities.value.size, 0);
});

test("при повторном входе статус виден до ответа, TTL не продлевается от просмотра", async (t) => {
  const { session, sockets } = startSession(t);
  const socket = sockets[0];
  let now = 0;
  t.mock.method(performance, "now", () => now);
  socket.ready({ presenceAvailable: true });
  await selectDirect(session);
  const watches = () =>
    socket.sent.filter(
      (frame) => frame.type === "presence.watch.v1" && frame.payload.dialogId,
    );
  const reply = (requestId, items) =>
    socket.frame({
      type: "presence.snapshot.v1",
      requestId,
      payload: { dialogId: "direct", items },
    });
  t.mock.timers.tick(500);
  const first = watches()[0].requestId;
  reply(first, [{ userId: "boris", online: true }]);
  const reopen = () => {
    session.select(null);
    session.select("direct");
  };
  const status = () => session.presenceActivities.value.get("boris");
  reopen();
  assert.equal(status()?.online, true);
  assert.equal(session.presencePending.value, true);
  t.mock.timers.tick(500);
  assert.equal(watches().length, 2);
  reply(first, []);
  assert.equal(status()?.online, true);
  reply(watches()[1].requestId, [{ userId: "boris", online: true }]);
  const lastSeenAt = Date.parse(timestamp);
  socket.frame({
    type: "presence.changed.v1",
    payload: { dialogId: "direct", userId: "boris", online: false, lastSeenAt },
  });
  reopen();
  assert.equal(status()?.lastSeenAt, lastSeenAt);
  now += 45_000;
  reopen();
  assert.equal(status()?.online, false);
  now += 16_000;
  reopen();
  assert.equal(status(), undefined);
  t.mock.timers.tick(500);
  assert.equal(watches().length, 3);
  reply(watches()[2].requestId, [{ userId: "boris", online: true }]);
  reopen();
  t.mock.timers.tick(500);
  reply(watches()[3].requestId, []);
  reopen();
  assert.equal(status(), undefined);
});

test("ожидание статуса ограничено и не отменяет поздний ответ", async (t) => {
  const { session, sockets } = startSession(t);
  const socket = sockets[0];
  socket.ready({ presenceAvailable: true });
  await selectDirect(session);
  t.mock.timers.tick(6000);
  assert.equal(session.presencePending.value, false);
  assert.equal(session.presenceActivities.value.size, 0);
  const requests = socket.sent.filter(
    (frame) => frame.type === "presence.watch.v1",
  );
  assert.equal(requests.length, 1);
  socket.frame({
    type: "presence.snapshot.v1",
    requestId: requests[0].requestId,
    payload: { dialogId: "direct", items: [{ userId: "boris", online: true }] },
  });
  assert.equal(session.presenceActivities.value.get("boris")?.online, true);
  session.select(null);
  session.select("direct");
  assert.equal(session.presencePending.value, true);
  session.select(null);
  assert.equal(session.presencePending.value, false);
});

test("sync waits for a socket and resumes through empty pages on reconnect", async (t) => {
  const { session, sockets, syncCursors, pages } = startSession(t);
  assert.equal(sockets[0].url, "wss://messaging.test/ws");
  assert.deepEqual(syncCursors, []);
  await until(() => session.dialogList.value.length === 2, "list not loaded");
  session.select("direct");
  await until(() => session.activeFeed.value?.loaded, "history not loaded");
  sockets[0].ready();
  await until(
    () => syncCursors.length === 1 && !session.syncing.value,
    "ready did not sync",
  );
  sockets[0].close(1012);

  pages.set("checkpoint-0", syncPage("empty-page", [], true));
  pages.set("empty-page", syncPage("checkpoint-1", [messageEvent(message())]));
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  sockets[1].ready();

  await until(
    () => session.activeFeed.value.messages.has("message-1"),
    "reconnect did not restore the message",
  );
  assert.deepEqual(syncCursors.slice(-2), ["checkpoint-0", "empty-page"]);
});

test("the list keeps its failure visible until a fresh snapshot is loaded", async (t) => {
  const { session, routes } = startSession(t);
  await until(() => !session.listLoading.value, "initial list never settled");
  const route = `GET ${dialogues}/`;
  const unavailable = () => Response.json({}, { status: 503 });
  routes.set(route, unavailable);
  await session.refreshList();
  const failure = session.listProblem.value;
  assert.ok(failure);
  assert.equal(session.dialogList.value.length, 2);

  const response = deferredResponse();
  routes.set(route, () => response.promise);
  const reload = session.refreshList();
  assert.strictEqual(session.listProblem.value, failure);
  assert.equal(session.listLoading.value, true);
  response.resolve(unavailable());
  await reload;
  assert.deepEqual(session.listProblem.value, failure);

  routes.delete(route);
  await session.refreshList();
  assert.equal(session.listProblem.value, null);
});

test("a failed WS page retries in the background with backoff and stops once current", async (t) => {
  const { session, sockets, syncCursors, routes } = startSession(t);
  routes.set("sync.request.v1", () => ({
    code: "transport.unavailable",
    retryable: true,
  }));
  sockets[0].ready();
  await until(() => !!session.syncProblem.value, "failed sync not reported");
  t.mock.timers.tick(999);
  assert.deepEqual(syncCursors, [null]);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.deepEqual(syncCursors, [null, null]);
  routes.delete("sync.request.v1");
  t.mock.timers.tick(1999);
  assert.equal(syncCursors.length, 2);
  t.mock.timers.tick(1);
  await until(() => !session.syncProblem.value, "automatic recovery failed");
  t.mock.timers.tick(60000);
  assert.equal(syncCursors.length, 3);
});

test("a gateway without send capability leaves a retryable draft and never posts over HTTP", async (t) => {
  const { session, sockets } = startSession(t);
  sockets[0].ready({ sendAvailable: false });
  const feed = await selectDirect(session);
  const id = session.send("direct", "hello");
  await until(
    () => feed.pending.get(id)?.status === "retry",
    "send did not remain retryable",
  );
  assert.deepEqual(sockets[0].sent, []);
  assert.equal(feed.messages.size, 0);
});

test("legacy gateway never starts HTTP sync or receipts", async (t) => {
  const { session, sockets, syncCursors } = startSession(t);
  sockets[0].ready({ syncAvailable: false });
  await selectDirect(session);
  sockets[0].frame({ type: "sync.required.v1" });
  document.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(60000);
  assert.deepEqual(syncCursors, []);
  assert.deepEqual(sockets[0].sent, []);
  assert.ok(session.syncProblem.value);
});

test("an uncertain WebSocket send is reconciled after reconnect without an HTTP retry", async (t) => {
  const { session, sockets, syncCursors, pages, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const posts = [];
  routes.set(`POST ${dialogues}/direct/messages`, (_url, init) => {
    posts.push(JSON.parse(init.body));
    return Response.json({ message: message(posts.at(-1)) });
  });
  session.send("direct", "already durable");
  const command = sockets[0].sent[0];
  assert.equal(command.type, "message.send.v1");
  const { clientMessageId, text } = command.payload;
  sockets[0].close(1012);
  await until(
    () => feed.pending.get(clientMessageId)?.status === "retry",
    "lost send is not retryable",
  );
  assert.deepEqual(posts, []);

  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [
      messageEvent(message({ clientMessageId, text })),
    ]),
  );
  t.mock.timers.tick(500);
  sockets[1].ready();
  await until(() => feed.messages.has("message-1"), "retry did not reconcile");

  assert.deepEqual(posts, []);
  assert.equal(syncCursors.at(-1), "checkpoint-0");
  assert.equal(feed.pending.size, 0);
  assert.equal(feed.messages.get("message-1").clientMessageId, clientMessageId);
});

test("a background upload can be cancelled after switching chats without losing a new draft", async (t) => {
  const { session, sockets } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const put = deferredResponse();
  let signal;
  const upload = {
    file: new File(["abc"], "отчёт.pdf", { type: "application/pdf" }),
    mediaType: "application/pdf",
    run(abort, progress) {
      signal = abort;
      progress("upload", 2);
      return put.promise;
    },
  };
  session.setDraft("direct", "подпись");
  const id = session.sendUploads("direct", "подпись", [
    { upload, mode: "file" },
  ]);
  assert.equal(session.drafts.has("direct"), false);
  await until(() => signal, "upload has not started");
  assert.equal(feed.pending.get(id).upload.items[0].bytes, 2);
  session.setDraft("direct", "другой текст");
  session.select(null);
  assert.equal(signal.aborted, false);
  session.cancelUpload("direct", id);
  assert.equal(signal.aborted, true);
  put.resolve({ objectId: "late" });
  await setImmediate();
  assert.equal(session.drafts.get("direct"), "другой текст");
  assert.equal(feed.pending.size, 0);
  assert.equal(
    sockets[0].sent.some(({ type }) => type === "message.send.v1"),
    false,
  );
});

test("быстрый возврат в чат использует уже начатое чтение истории", async (t) => {
  const { session, routes } = startSession(t);
  const history = deferredResponse();
  let requests = 0;
  routes.set(`GET ${dialogues}/direct/messages`, () => {
    requests++;
    return history.promise;
  });
  await until(() => session.dialogList.value.length === 2, "нет списка");
  session.select("direct");
  await until(() => requests > 0, "нет запроса истории");
  session.select(null);
  session.select("direct");
  history.resolve(Response.json({ items: [message()], nextCursor: null }));
  await until(() => !session.activeFeed.value.busy, "запрос не завершён");
  assert.equal(requests, 1);
  assert.equal(
    session.activeFeed.value.messages.get("message-1").text,
    "hello",
  );
});

test("закрытый чат сохраняет страницу и продолжает загрузку только со следующего курсора", async (t) => {
  const { session, routes } = startSession(t);
  const first = deferredResponse();
  const cursors = [];
  routes.set(`GET ${dialogues}/direct/messages`, (url) => {
    const cursor = url.searchParams.get("cursor");
    cursors.push(cursor);
    if (!cursor) return first.promise;
    return Response.json({
      items: [message({ messageId: "second", position: 2 })],
      nextCursor: null,
    });
  });
  await until(() => session.dialogList.value.length === 2, "нет списка");
  session.select("direct");
  const feed = session.activeFeed.value;
  session.select(null);
  first.resolve(Response.json({ items: [message()], nextCursor: "next" }));
  await until(() => !feed.busy, "первая страница не загружена");
  assert.equal(feed.loaded, false);
  assert.deepEqual(cursors, [null]);
  session.select("direct");
  await until(() => feed.loaded, "история не дочитана");
  assert.equal(feed.messages.size, 2);
  assert.deepEqual(cursors, [null, "next"]);
});

test("одна загрузка вложения для двух читателей, независимая отмена и удаление", async (t) => {
  const { session, routes } = startSession(t);
  const item = message({ attachmentIds: ["photo"] });
  routes.set(`GET ${dialogues}/direct/messages`, () =>
    Response.json({ items: [item], nextCursor: null }),
  );
  await selectDirect(session);
  const file = deferredResponse();
  let tickets = 0;
  let downloads = 0;
  let request;
  routes.set(
    `GET ${dialogues}/direct/messages/message-1/attachments/photo/download`,
    () => {
      tickets++;
      return Response.json({ url: "/bytes", expiresAt: timestamp });
    },
  );
  routes.set("GET /bytes", (_url, init) => {
    request = init.signal;
    downloads++;
    return file.promise;
  });
  const read = (signal = new AbortController().signal) =>
    session.attachmentBlob("direct", "message-1", "photo", signal);
  const preview = new AbortController();
  const first = read(preview.signal);
  const second = read();
  await until(() => request, "нет загрузки");
  preview.abort();
  await assert.rejects(first, { name: "AbortError" });
  assert.equal(request.aborted, false);
  file.resolve(new Response("image"));
  assert.equal(await (await second).text(), "image");
  assert.equal(await (await read()).text(), "image");
  const action = { type: "delete", dialogId: "direct", messageId: "message-1" };
  routes.set(`DELETE ${dialogues}/direct/messages/message-1`, () =>
    Response.json({ ...action, isDeleted: true, position: 1, version: 2 }),
  );
  await session.changeMessage(action, "delete");
  await assert.rejects(read(), { status: 404 });
  assert.equal(tickets, 1);
  assert.equal(downloads, 1);
});

test("прокрутка не перезапускает загрузку вложения, когда за экран ушли все превью", async (t) => {
  const { session, routes } = startSession(t);
  const item = message({ attachmentIds: ["photo"] });
  routes.set(`GET ${dialogues}/direct/messages`, () =>
    Response.json({ items: [item], nextCursor: null }),
  );
  await selectDirect(session);
  const ticket = deferredResponse();
  const file = deferredResponse();
  const tickets = [];
  const downloads = [];
  routes.set(
    `GET ${dialogues}/direct/messages/message-1/attachments/photo/download`,
    (_url, init) => {
      tickets.push(init.signal);
      return ticket.promise;
    },
  );
  routes.set("GET /bytes", (_url, init) => {
    downloads.push(init.signal);
    return file.promise;
  });
  const read = (signal) =>
    session.attachmentBlob("direct", "message-1", "photo", signal);
  async function scrollPast(started) {
    const preview = new AbortController();
    const pending = read(preview.signal);
    await until(started, "ожидалось начало запроса");
    preview.abort();
    await assert.rejects(pending, { name: "AbortError" });
    await setImmediate();
  }

  await scrollPast(() => tickets.length > 0);
  assert.equal(
    tickets[0].aborted,
    false,
    "запрос ссылки прерван при прокрутке",
  );
  ticket.resolve(Response.json({ url: "/bytes", expiresAt: timestamp }));
  await scrollPast(() => downloads.length > 0);
  assert.equal(
    downloads[0].aborted,
    false,
    "запрос файла прерван при прокрутке",
  );
  const returned = read(new AbortController().signal);
  await setImmediate();
  assert.equal(tickets.length, 1);
  assert.equal(downloads.length, 1);
  file.resolve(new Response("image"));
  assert.equal(await (await returned).text(), "image");
});

test("при смене фото группы запоздалый ответ не попадает в кэш, сбой можно повторить", async (t) => {
  const group = {
    ...direct,
    kind: "GROUP",
    version: 1,
    title: "Чат",
    ownerId: "alex",
    avatarObjectId: "first",
  };
  const { session, routes } = startSession(t, { ...group, group });
  const delayed = deferredResponse();
  let attempts = 0;
  routes.set(`GET ${dialogues}/direct/avatar/download`, () =>
    Response.json({ url: "/avatar", expiresAt: timestamp }),
  );
  routes.set("GET /avatar", () => {
    attempts++;
    if (attempts === 1) return delayed.promise;
    if (attempts === 2) return new Response("error", { status: 503 });
    return new Response("current");
  });
  await until(() => session.groups.has("direct"), "нет группы");
  const read = () => session.avatarBlob("direct", new AbortController().signal);
  const previous = read();
  await until(() => attempts > 0, "нет загрузки аватара");
  group.avatarObjectId = "second";
  group.version++;
  await session.refreshList();
  delayed.resolve(new Response("obsolete"));
  await assert.rejects(previous, { name: "AbortError" });
  await assert.rejects(read(), /GET 503/);
  assert.equal(await (await read()).text(), "current");
  assert.equal(await (await read()).text(), "current");
  assert.equal(attempts, 3);
});

test("an attachment-only send keeps ordered ready objects when retried over WebSocket", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const attachments = [
    {
      objectId: "image",
      mediaType: "image/png",
      sizeBytes: 16,
      sha256Base64: "image hash",
    },
    {
      objectId: "document",
      mediaType: "application/pdf",
      sizeBytes: 25,
      sha256Base64: "document hash",
    },
  ];
  const clientMessageId = session.send("direct", "", attachments);
  const request = {
    clientMessageId,
    text: null,
    attachmentIds: ["image", "document"],
  };
  assert.deepEqual(sockets[0].sent[0].payload, {
    dialogId: "direct",
    ...request,
  });
  assert.deepEqual(feed.pending.get(clientMessageId)?.attachments, attachments);

  sockets[0].close(1012);
  await until(
    () => feed.pending.get(clientMessageId)?.status === "retry",
    "lost send is not retryable",
  );
  t.mock.timers.tick(500);
  sockets[1].ready();
  await setImmediate();
  session.retrySend("direct", clientMessageId);
  assert.deepEqual(sockets[1].sent[0].payload, {
    dialogId: "direct",
    ...request,
  });
  routes.set("sync.request.v1", () =>
    syncPage("done", [messageEvent(message({ ...request, attachments }))]),
  );
  sockets[1].frame({ type: "sync.required.v1" });
  await until(() => feed.messages.has("message-1"), "retry did not settle");
  assert.deepEqual(feed.messages.get("message-1").attachments, attachments);
  assert.equal(feed.pending.size, 0);
});

test("reconnect recovers a terminal rejection when the realtime result was lost", async (t) => {
  const { session, sockets, pages } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  session.send("direct", "will be rejected");
  const command = sockets[0].sent[0];
  const { clientMessageId } = command.payload;
  sockets[0].frame({
    type: "command.accepted.v1",
    requestId: command.requestId,
  });
  await until(
    () => feed.pending.get(clientMessageId)?.status === "queued",
    "broker ACK did not queue",
  );
  assert.equal(feed.messages.size, 0);
  sockets[0].close(1012);

  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [
      {
        eventId: "rejected-1",
        type: "message.rejected.v1",
        dialogId: "direct",
        message: null,
        sendRejection: { clientMessageId, code: "validation.error" },
      },
    ]),
  );
  t.mock.timers.tick(500);
  sockets[1].ready();
  await until(
    () => feed.pending.get(clientMessageId)?.status === "failed",
    "durable rejection was not applied",
  );

  session.retrySend("direct", clientMessageId);
  assert.deepEqual(sockets[1].sent, []);
  assert.equal(feed.messages.size, 0);
});

test("sync applies current versions and a late duplicate cannot restore a deleted message", async (t) => {
  const { session, sockets, syncCursors, pages } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  await until(
    () => syncCursors.length === 1 && !session.syncing.value,
    "opening sync not applied",
  );
  await setImmediate();

  const edited = message({ text: "edited", version: 2, isEdited: true });
  pages.set("checkpoint-0", syncPage("checkpoint-1", [messageEvent(edited)]));
  sockets[0].frame({ type: "sync.required.v1", eventId: "persisted-1" });
  await until(
    () => feed.messages.get("message-1")?.version === 2,
    "edited snapshot not applied",
  );
  pages.set(
    "checkpoint-1",
    syncPage("checkpoint-2", [messageEvent(message())]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "another-notice" });
  await until(
    () => syncCursors.at(-1) === "checkpoint-1",
    "duplicate page not requested",
  );
  await setImmediate();
  assert.equal(feed.messages.get("message-1").text, "edited");
  assert.equal(feed.messages.size, 1);

  const deleted = {
    dialogId: "direct",
    messageId: "message-1",
    position: 1,
    version: 2,
    isDeleted: true,
  };
  pages.set(
    "checkpoint-2",
    syncPage("checkpoint-3", [
      { ...messageEvent(deleted, "deleted-1"), type: "message.deleted.v1" },
      messageEvent(edited),
    ]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "deleted-1" });

  await until(
    () => feed.messages.size === 0,
    "tombstone did not remove the message",
  );
  assert.equal(
    session.dialogList.value.find((dialog) => dialog.dialogId === "direct")
      .lastMessage,
    null,
  );
});

test("cursor expiry rebuilds the open history then reads changes since the new checkpoint", async (t) => {
  const { session, sockets, syncCursors, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  await until(
    () => syncCursors.length === 1 && !session.syncing.value,
    "opening sync not applied",
  );
  await setImmediate();
  const trace = [];
  routes.set(`GET ${dialogues}/direct/messages`, () => {
    trace.push("history");
    return Response.json({ items: [message()], nextCursor: null });
  });
  routes.set("sync.request.v1", (cursor) => {
    trace.push(cursor);
    if (cursor === "checkpoint-0")
      return { code: "full_resync_required", retryable: false };
    if (cursor === null) return syncPage("snapshot-checkpoint");
    const changed = message({ text: "changed during reload", version: 2 });
    return syncPage("checkpoint-2", [messageEvent(changed)]);
  });

  sockets[0].frame({ type: "sync.required.v1", eventId: "expired-1" });
  await until(
    () => feed.messages.get("message-1")?.version === 2,
    "resync lost an update from during snapshot",
  );
  assert.deepEqual(trace, [
    "checkpoint-0",
    null,
    "history",
    "snapshot-checkpoint",
  ]);
  assert.equal(feed.messages.size, 1);
  assert.equal(feed.messages.get("message-1").text, "changed during reload");
});

test("expiry warning and expiry close share one refresh and reconnect from the previous cursor", async (t) => {
  const { session, sockets, syncCursors, pages, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const refresh = deferredResponse();
  let requests = 0;
  routes.set("POST /api/v1/auth/refresh", () => {
    requests++;
    return refresh.promise;
  });

  sockets[0].frame({ type: "auth.expiring.v1" });
  sockets[0].close(4401);
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 1);
  assert.equal(requests, 1);
  refresh.resolve(new Response(null, { status: 204 }));
  await setImmediate();

  pages.set(
    "checkpoint-0",
    syncPage("after-refresh", [messageEvent(message())]),
  );
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  sockets[1].ready();
  await until(
    () => feed.messages.has("message-1"),
    "reconnect did not recover after refresh",
  );
  assert.equal(syncCursors.at(-1), "checkpoint-0");
  assert.equal(requests, 1);
});

test("an older history response cannot downgrade a receipt within the same membership", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready();
  let deliveryStatus = "READ";
  routes.set(`GET ${dialogues}/direct/messages`, () =>
    Response.json({
      items: [message({ deliveryStatus })],
      nextCursor: null,
    }),
  );
  const feed = await selectDirect(session);
  assert.equal(session.receiptStatus(feed.messages.get("message-1")), "read");

  deliveryStatus = "DELIVERED";
  await session.readHistory(null);

  assert.equal(session.receiptStatus(feed.messages.get("message-1")), "read");
});

test("group receipts track each reader version and current membership independently", async (t) => {
  const members = ["alex", "boris", "clara"];
  const group = {
    ...direct,
    dialogId: "group",
    kind: "GROUP",
    participantIds: members,
    group: {
      dialogId: "group",
      kind: "GROUP",
      createdAt: timestamp,
      title: "study group",
      ownerId: "alex",
      participantIds: members,
      version: 1,
      avatarObjectId: null,
    },
  };
  const { session, sockets, syncCursors, pages, routes } = startSession(
    t,
    group,
  );
  sockets[0].ready();
  const first = message({ dialogId: "group" });
  const second = message({
    dialogId: "group",
    messageId: "message-2",
    position: 2,
  });
  routes.set(`GET ${dialogues}/group/messages`, () =>
    Response.json({ items: [first, second], nextCursor: null }),
  );
  await until(() => session.dialogList.value.length === 2, "group not loaded");
  session.select("group");
  await until(
    () => session.activeFeed.value?.loaded,
    "group history not loaded",
  );
  await until(
    () => syncCursors.length === 1 && !session.syncing.value,
    "opening sync not applied",
  );
  await setImmediate();

  function receipt(readerId, statusVersion, through, read) {
    const checkpoint = {
      messageId: through.messageId,
      position: through.position,
    };
    return {
      eventId: `${readerId}-${statusVersion}`,
      type: "receipt.watermark_advanced.v2",
      dialogId: "group",
      message: null,
      receipt: {
        dialogId: "group",
        readerId,
        statusVersion,
        deliveredThrough: checkpoint,
        readThrough: read ? checkpoint : null,
      },
    };
  }

  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [
      receipt("boris", 10, first, true),
      receipt("clara", 2, second, false),
      receipt("clara", 1, second, true),
    ]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "boris-10" });
  await until(
    () => session.receiptStatus(second) === "delivered",
    "stale receipt overrode the current per-reader version",
  );
  assert.equal(session.receiptStatus(first), "read");

  pages.set(
    "checkpoint-1",
    syncPage("checkpoint-2", [receipt("clara", 3, second, true)]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "clara-3" });
  await until(
    () => session.receiptStatus(second) === "read",
    "reader version was compared against a different reader",
  );

  const currentMembers = ["alex", "boris"];
  const changed = {
    ...group,
    participantIds: currentMembers,
    group: { ...group.group, participantIds: currentMembers, version: 2 },
  };
  routes.set(`GET ${dialogues}/`, () =>
    Response.json({ items: [changed, saved], nextCursor: null }),
  );
  routes.set(`GET ${dialogues}/group`, () => Response.json(changed));
  pages.set(
    "checkpoint-2",
    syncPage("checkpoint-3", [
      {
        eventId: "members-changed",
        type: "group.members_changed",
        dialogId: "group",
        message: null,
      },
    ]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "members-changed" });

  await until(
    () => session.groups.get("group")?.version === 2,
    "membership update not applied",
  );
  assert.equal(session.receiptStatus(first), "read");
  assert.equal(session.receiptStatus(second), "sent");
});

for (const [mode, receiptsAvailable] of [
  ["disabled", false],
  ["unannounced", undefined],
]) {
  test(`while WS receipts are ${mode}, reads wait for the next capable socket`, async (t) => {
    const { session, sockets, routes } = startSession(t);
    sockets[0].ready({ sendAvailable: true, receiptsAvailable });
    const incoming = message({ senderId: "boris" });
    routes.set(`GET ${dialogues}/direct/messages`, () =>
      Response.json({ items: [incoming], nextCursor: null }),
    );
    await selectDirect(session);
    session.markRead(incoming);
    t.mock.timers.tick(150);
    assert.deepEqual(sockets[0].sent, []);
    sockets[0].close(1012);
    t.mock.timers.tick(500);
    sockets[1].ready();
    t.mock.timers.tick(150);
    const [receipt] = sockets[1].sent;
    assert.equal(receipt.type, "receipt.advance.v1");
    assert.deepEqual(receipt.payload, {
      dialogId: "direct",
      kind: "READ",
      throughMessageId: "message-1",
    });
    sockets[1].frame({
      type: "command.accepted.v1",
      requestId: receipt.requestId,
    });
    await setImmediate();
    session.markRead(incoming);
    t.mock.timers.tick(150);
    assert.equal(sockets[1].sent.length, 1);
  });
}

test("idle sockets never poll and use a notice to read the next page", async (t) => {
  const { session, sockets, syncCursors, pages } = startSession(t);
  sockets[0].ready({ sendAvailable: false });
  const feed = await selectDirect(session);
  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [messageEvent(message())]),
  );
  for (let i = 0; i < 3; i++) {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    t.mock.timers.tick(60000);
    await setImmediate();
  }
  assert.deepEqual(syncCursors, [null]);
  assert.equal(feed.messages.size, 0);
  sockets[0].frame({ type: "sync.required.v1", eventId: "incoming" });
  await until(
    () => feed.messages.has("message-1"),
    "socket notice not applied",
  );
  assert.deepEqual(syncCursors, [null, "checkpoint-0"]);
});

test("broker ACK queues a send and duplicate persisted notices share one authoritative read", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const result = deferredResponse();
  let reads = 0;
  routes.set("sync.request.v1", () => {
    reads++;
    return result.promise;
  });
  session.send("direct", "hello");
  const command = sockets[0].sent[0];
  const { clientMessageId } = command.payload;
  assert.equal(feed.pending.get(clientMessageId).status, "sending");
  sockets[0].frame({
    type: "command.accepted.v1",
    requestId: command.requestId,
  });
  await until(
    () => feed.pending.get(clientMessageId)?.status === "queued",
    "broker ACK did not queue",
  );
  assert.equal(feed.messages.size, 0);

  const persisted = {
    type: "message.persisted.v1",
    eventId: "persisted-1",
    payload: { clientMessageId, messageId: "message-1" },
  };
  sockets[0].frame(persisted);
  sockets[0].frame(persisted);
  assert.equal(feed.messages.size, 0);
  result.resolve(
    syncPage("saved", [messageEvent(message({ clientMessageId }))]),
  );
  await until(
    () => feed.messages.has("message-1"),
    "persisted send not applied",
  );

  assert.equal(reads, 1);
  assert.equal(feed.pending.size, 0);
  assert.equal(feed.messages.size, 1);
  assert.equal(session.receiptStatus(feed.messages.get("message-1")), "sent");
});

test("manual retry during a disconnect never changes transport or client ID", async (t) => {
  const { session, sockets } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const id = session.send("direct", "uncertain");
  sockets[0].close(1012);
  await until(
    () => feed.pending.get(id)?.status === "retry",
    "send not retryable",
  );
  session.retrySend("direct", id);
  await until(
    () => feed.pending.get(id)?.status === "retry",
    "offline retry not retained",
  );
  t.mock.timers.tick(500);
  sockets[1].ready();
  await setImmediate();
  session.retrySend("direct", id);
  assert.deepEqual(sockets[1].sent[0].payload, sockets[0].sent[0].payload);
});

test("a lost broker ACK retries over the ready socket with a new request ID and the same send ID", async (t) => {
  const { session, sockets } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  session.send("direct", "broker ACK was lost");
  const first = sockets[0].sent[0];
  t.mock.timers.tick(10000);
  await until(
    () => feed.pending.get(first.payload.clientMessageId)?.status === "retry",
    "missing ACK did not time out",
  );
  assert.equal(feed.messages.size, 0);

  session.retrySend("direct", first.payload.clientMessageId);
  session.retrySend("direct", first.payload.clientMessageId);

  assert.equal(sockets[0].sent.length, 2);
  const second = sockets[0].sent[1];
  assert.notEqual(second.requestId, first.requestId);
  assert.deepEqual(second.payload, first.payload);
});

test("a send accepted before disconnection settles once from the reconnect sync", async (t) => {
  const { session, sockets, pages, syncCursors } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  session.send("direct", "saved during the outage");
  const command = sockets[0].sent[0];
  const { clientMessageId, text } = command.payload;
  sockets[0].frame({
    type: "command.accepted.v1",
    requestId: command.requestId,
  });
  await until(
    () => feed.pending.get(clientMessageId)?.status === "queued",
    "send was not queued",
  );
  sockets[0].close(1012);
  assert.deepEqual(syncCursors, [null]);
  await setImmediate();
  const persisted = messageEvent(message({ clientMessageId, text }));
  pages.set("checkpoint-0", syncPage("checkpoint-1", [persisted, persisted]));
  t.mock.timers.tick(1000);
  sockets[1].ready();
  await until(
    () => feed.messages.has("message-1"),
    "reconnect did not restore the message",
  );
  assert.equal(feed.messages.size, 1);
  assert.equal(feed.pending.size, 0);
  assert.equal(sockets[1].sent.length, 0);
});

test("reconnect clears a pending send that was deleted before its confirmation arrived", async (t) => {
  const { session, sockets, pages, syncCursors } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  session.send("direct", "deleted on the other device");
  const command = sockets[0].sent[0];
  const { clientMessageId } = command.payload;
  sockets[0].frame({
    type: "command.accepted.v1",
    requestId: command.requestId,
  });
  await until(
    () => feed.pending.get(clientMessageId)?.status === "queued",
    "send was not queued",
  );
  sockets[0].close(1012);
  assert.deepEqual(syncCursors, [null]);
  await setImmediate();
  const tombstone = {
    dialogId: "direct",
    messageId: "message-1",
    position: 1,
    version: 2,
    isDeleted: true,
  };
  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [
      {
        ...messageEvent(tombstone),
        sendConfirmation: { clientMessageId },
      },
    ]),
  );
  t.mock.timers.tick(1000);
  sockets[1].ready();
  await until(() => feed.pending.size === 0, "deleted send is still pending");
  assert.equal(feed.messages.size, 0);
  assert.equal(sockets[1].sent.length, 0);
});

test("drafts restore only for the current account and clear on send, access loss and logout", async (t) => {
  const storage = new Map([
    ["andruha:draft:alex:direct", "last draft"],
    ["andruha:draft:alex:removed", "inaccessible chat"],
    ["andruha:draft:boris:direct", "other account"],
  ]);
  const { session, sockets, routes } = startSession(t, direct, storage);
  sockets[0].ready();
  await selectDirect(session);
  assert.equal(session.drafts.get("direct"), "last draft");
  assert.equal(storage.has("andruha:draft:alex:removed"), false);
  session.setDraft("direct", "updated");
  assert.equal(storage.get("andruha:draft:alex:direct"), "updated");
  session.send("direct", "updated");
  assert.equal(storage.has("andruha:draft:alex:direct"), false);
  session.setDraft("direct", "draft before lost access");
  routes.set(`GET ${dialogues}/`, () =>
    Response.json({ items: [saved], nextCursor: null }),
  );
  await session.refreshList();
  assert.equal(storage.has("andruha:draft:alex:direct"), false);
  session.setDraft("saved", "draft before logout");
  session.clearDrafts();
  assert.deepEqual(
    [...storage],
    [["andruha:draft:boris:direct", "other account"]],
  );
});

test("the chat badge counts new incoming messages once and clears them on read or deletion", async (t) => {
  const incoming = (position) => ({
    ...messageEvent(
      message({
        messageId: `incoming-${position}`,
        senderId: "boris",
        position,
      }),
      `created-${position}`,
    ),
    type: "message.created.v1",
  });
  const first = incoming(1);
  const { session, sockets, pages } = startSession(
    t,
    { ...direct, lastPosition: 1, lastMessage: first.message },
    new Map(),
    [first],
  );
  sockets[0].ready();
  await until(
    () =>
      session.dialogList.value.find((dialog) => dialog.dialogId === "direct")
        ?.lastMessage?.position === 1,
    "initial history was not applied",
  );
  assert.equal(session.newMessageCount("direct"), 0);
  const second = incoming(2);
  const third = incoming(3);
  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [
      second,
      second,
      third,
      messageEvent(message({ position: 4 })),
    ]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "created-3" });
  await until(
    () => session.newMessageCount("direct") === 2,
    "new incoming badge was not updated",
  );
  session.markRead(second.message);
  assert.equal(session.newMessageCount("direct"), 1);
  pages.set(
    "checkpoint-1",
    syncPage("checkpoint-2", [
      {
        ...messageEvent(
          {
            dialogId: "direct",
            messageId: third.message.messageId,
            position: 3,
            version: 2,
            isDeleted: true,
          },
          "deleted-3",
        ),
        type: "message.deleted.v1",
      },
    ]),
  );
  sockets[0].frame({ type: "sync.required.v1", eventId: "deleted-3" });
  await until(
    () => session.newMessageCount("direct") === 0,
    "deleted message remained in the badge",
  );
});

test("stop cancels outstanding socket requests and ignores late replies", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const response = deferredResponse();
  routes.set("sync.request.v1", () => response.promise);
  const clientMessageId = session.send("direct", "old session draft");
  sockets[0].frame({ type: "sync.required.v1" });
  assert.equal(feed.pending.size, 1);
  session.stop();
  assert.equal(sockets[0].readyState, 3);
  sockets[0].frame({ type: "sync.required.v1", eventId: "late" });
  response.resolve(
    syncPage("late", [messageEvent(message({ clientMessageId }))]),
  );
  await setImmediate();
  t.mock.timers.tick(60_000);

  assert.equal(sockets.length, 1);
  assert.equal(session.dialogList.value.length, 0);
  assert.equal(session.activeFeed.value, undefined);
  assert.equal(feed.messages.size, 0);
});
