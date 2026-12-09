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
      this.sent.push(JSON.parse(frame));
    }

    frame(frame) {
      this.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(frame) }),
      );
    }

    ready(payload = { sendAvailable: true, receiptsAvailable: true }) {
      this.readyState = Socket.OPEN;
      this.frame({ type: "connection.ready.v1", payload });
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
    if (route === `GET ${dialogues}/sync`) {
      const cursor = url.searchParams.get("cursor");
      syncCursors.push(cursor);
      return Response.json(pages.get(cursor) ?? syncPage(cursor));
    }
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

test("HTTP sync starts while the socket is unavailable and continues from its checkpoint after reconnect", async (t) => {
  const { session, sockets, syncCursors, pages } = startSession(t);
  assert.equal(sockets[0].url, "wss://messaging.test/ws");
  await until(() => syncCursors.length === 1, "opening sync never started");
  await until(() => session.dialogList.value.length === 2, "list not loaded");
  session.select("direct");
  await until(() => session.activeFeed.value?.loaded, "history not loaded");
  sockets[0].ready();
  await until(
    () => syncCursors.at(-1) === "checkpoint-0",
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

test("a reconnect retains a sync failure until the HTTP catch-up succeeds", async (t) => {
  const { session, sockets, syncCursors, routes } = startSession(t);
  await until(() => syncCursors.length === 1, "initial sync never started");
  const route = `GET ${dialogues}/sync`;
  routes.set(route, () => Response.json({}, { status: 503 }));
  sockets[0].ready();
  await until(() => session.syncProblem.value, "sync failure was not recorded");
  const failure = session.syncProblem.value;

  const response = deferredResponse();
  routes.set(route, () => response.promise);
  sockets[0].close(1012);
  assert.strictEqual(session.syncProblem.value, failure);
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  sockets[1].ready();
  assert.strictEqual(session.syncProblem.value, failure);

  routes.delete(route);
  response.resolve(Response.json(syncPage("checkpoint-1")));
  await until(() => !session.syncProblem.value, "sync did not recover");
  sockets[1].close(1012);
  assert.equal(session.syncProblem.value, null);
});

test("the HTTP-only connection sends one text command and applies its durable response", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready({ sendAvailable: false });
  const feed = await selectDirect(session);
  const requests = [];
  routes.set(`POST ${dialogues}/direct/messages`, (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return Response.json({ message: message(body) });
  });

  session.send("direct", "hello via HTTP");
  await until(() => feed.messages.has("message-1"), "send did not settle");

  assert.equal(requests.length, 1);
  assert.match(requests[0].clientMessageId, /^.{14}7/);
  assert.equal(requests[0].text, "hello via HTTP");
  assert.deepEqual(sockets[0].sent, []);
  assert.equal(feed.pending.size, 0);
  assert.equal(feed.messages.get("message-1").text, "hello via HTTP");
});

test("legacy ready without capabilities keeps the socket open and uses HTTP for commands", async (t) => {
  const { session, sockets, routes, pages, syncCursors } = startSession(t);
  const socket = sockets[0];
  t.mock.method(socket, "send", (frame) => {
    socket.sent.push(JSON.parse(frame));
    socket.close(1013);
  });
  const incoming = message({ messageId: "incoming", senderId: "boris" });
  routes.set(`GET ${dialogues}/direct/messages`, () =>
    Response.json({ items: [incoming], nextCursor: null }),
  );
  const receipts = [];
  routes.set(`POST ${dialogues}/direct/receipts`, (_url, init) => {
    const body = JSON.parse(init.body);
    receipts.push(body);
    const checkpoint = {
      messageId: incoming.messageId,
      position: incoming.position,
    };
    return Response.json({
      watermark: {
        dialogId: incoming.dialogId,
        readerId: "alex",
        statusVersion: 1,
        deliveredThrough: checkpoint,
        readThrough: checkpoint,
      },
    });
  });
  const sends = [];
  routes.set(`POST ${dialogues}/direct/messages`, (_url, init) => {
    const body = JSON.parse(init.body);
    sends.push(body);
    return Response.json({ message: message({ ...body, position: 2 }) });
  });

  socket.ready({ connectionId: "legacy" });
  const feed = await selectDirect(session);
  session.markRead(incoming);
  t.mock.timers.tick(150);
  assert.deepEqual(
    socket.sent,
    [],
    "the notification socket received a command",
  );
  await until(() => receipts.length === 1, "read did not use HTTP");
  assert.deepEqual(receipts, [{ kind: "READ", throughMessageId: "incoming" }]);

  session.send("direct", "legacy HTTP send");
  assert.deepEqual(
    socket.sent,
    [],
    "the notification socket received a command",
  );
  await until(() => feed.messages.has("message-1"), "send did not use HTTP");
  assert.equal(sends.length, 1);
  assert.equal(sends[0].text, "legacy HTTP send");
  await until(
    () => syncCursors.at(-1) === "checkpoint-0",
    "ready did not sync",
  );

  const next = message({ messageId: "next", senderId: "boris", position: 3 });
  pages.set("checkpoint-0", syncPage("checkpoint-1", [messageEvent(next)]));
  socket.frame({ type: "sync.required.v1", eventId: "persisted-1" });
  await until(
    () => feed.messages.has("next"),
    "socket notice did not start sync",
  );
  assert.equal(socket.readyState, WebSocket.OPEN);
  assert.equal(sockets.length, 1);
});

test("an uncertain WebSocket send is reconciled from sync before a manual HTTP retry", async (t) => {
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
  session.retrySend("direct", clientMessageId);
  await until(() => feed.messages.has("message-1"), "retry did not reconcile");

  assert.deepEqual(posts, []);
  assert.equal(syncCursors.at(-1), "checkpoint-0");
  assert.equal(feed.pending.size, 0);
  assert.equal(feed.messages.get("message-1").clientMessageId, clientMessageId);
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
    () => syncCursors.at(-1) === "checkpoint-0",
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
    () => syncCursors.at(-1) === "checkpoint-0",
    "opening sync not applied",
  );
  await setImmediate();
  const trace = [];
  routes.set(`GET ${dialogues}/direct/messages`, () => {
    trace.push("history");
    return Response.json({ items: [message()], nextCursor: null });
  });
  routes.set(`GET ${dialogues}/sync`, (url) => {
    const cursor = url.searchParams.get("cursor");
    trace.push(cursor);
    if (cursor === "checkpoint-0")
      return Response.json({ code: "full_resync_required" }, { status: 410 });
    if (cursor === null) return Response.json(syncPage("snapshot-checkpoint"));
    const changed = message({ text: "changed during reload", version: 2 });
    return Response.json(syncPage("checkpoint-2", [messageEvent(changed)]));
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
    () => syncCursors.at(-1) === "checkpoint-0",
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
  test(`while WS receipts are ${mode}, a visible read uses one HTTP acknowledgement`, async (t) => {
    const { session, sockets, routes } = startSession(t);
    sockets[0].ready({ sendAvailable: true, receiptsAvailable });
    const incoming = message({ senderId: "boris" });
    routes.set(`GET ${dialogues}/direct/messages`, () =>
      Response.json({ items: [incoming], nextCursor: null }),
    );
    const receipts = [];
    routes.set(`POST ${dialogues}/direct/receipts`, (_url, init) => {
      receipts.push(JSON.parse(init.body));
      const checkpoint = {
        messageId: incoming.messageId,
        position: incoming.position,
      };
      return Response.json({
        changed: true,
        watermark: {
          dialogId: incoming.dialogId,
          readerId: "alex",
          statusVersion: 1,
          deliveredThrough: checkpoint,
          readThrough: checkpoint,
        },
      });
    });
    await selectDirect(session);
    session.markRead(incoming);
    t.mock.timers.tick(150);
    assert.deepEqual(sockets[0].sent, []);
    await until(() => receipts.length === 1, "HTTP receipt was not sent");
    session.markRead(incoming);
    await setImmediate();
    t.mock.timers.tick(150);

    assert.deepEqual(receipts, [
      { kind: "READ", throughMessageId: "message-1" },
    ]);
    assert.deepEqual(sockets[0].sent, []);
  });
}

test("an HTTP-only connection periodically catches up without receiving a socket notice", async (t) => {
  const { session, sockets, syncCursors, pages } = startSession(t);
  sockets[0].ready({ sendAvailable: false, receiptsAvailable: false });
  const feed = await selectDirect(session);
  await until(
    () => syncCursors.at(-1) === "checkpoint-0",
    "opening sync not applied",
  );
  await setImmediate();
  pages.set(
    "checkpoint-0",
    syncPage("checkpoint-1", [messageEvent(message())]),
  );

  t.mock.timers.tick(5000);

  await until(
    () => feed.messages.has("message-1"),
    "HTTP-only sync did not catch up",
  );
  assert.equal(syncCursors.at(-1), "checkpoint-0");
});

test("broker ACK queues a send and duplicate persisted notices share one authoritative read", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  const result = deferredResponse();
  let reads = 0;
  routes.set(`GET ${dialogues}/direct/messages/message-1`, () => {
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
  result.resolve(Response.json(message({ clientMessageId })));
  await until(
    () => feed.messages.has("message-1"),
    "persisted send not applied",
  );

  assert.equal(reads, 1);
  assert.equal(feed.pending.size, 0);
  assert.equal(feed.messages.size, 1);
  assert.equal(session.receiptStatus(feed.messages.get("message-1")), "sent");
});

test("switching an uncertain send to HTTP waits for an available sync and preserves the original command", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready();
  const feed = await selectDirect(session);
  let syncAvailable = false;
  const requests = [];
  routes.set(`GET ${dialogues}/sync`, (url) => {
    requests.push("sync");
    return syncAvailable
      ? Response.json(syncPage(url.searchParams.get("cursor")))
      : Response.json({ code: "storage.unavailable" }, { status: 503 });
  });
  routes.set(`POST ${dialogues}/direct/messages`, (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return Response.json({ message: message(body) });
  });
  session.send("direct", "same intent after an outage");
  const { clientMessageId, text } = sockets[0].sent[0].payload;
  sockets[0].close(1012);
  await until(
    () => feed.pending.get(clientMessageId)?.status === "retry",
    "lost send is not retryable",
  );

  session.retrySend("direct", clientMessageId);
  await until(
    () => feed.pending.get(clientMessageId)?.status === "retry",
    "failed sync did not preserve the retry",
  );
  assert.ok(requests.length > 0);
  assert.ok(requests.every((request) => request === "sync"));

  syncAvailable = true;
  session.retrySend("direct", clientMessageId);
  session.retrySend("direct", clientMessageId);
  await until(() => feed.messages.has("message-1"), "retry did not settle");

  assert.deepEqual(requests.slice(-2), ["sync", { clientMessageId, text }]);
  assert.equal(requests.filter((request) => request !== "sync").length, 1);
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
  await until(
    () => syncCursors.at(-1) === "checkpoint-0",
    "disconnect sync did not run",
  );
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
  await until(() => syncCursors.at(-1) === "checkpoint-0", "sync did not run");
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
    () => session.dialogList.value[0]?.lastMessage?.position === 1,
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

test("stop aborts pending HTTP and ignores a late socket frame and HTTP response", async (t) => {
  const { session, sockets, routes } = startSession(t);
  sockets[0].ready({ sendAvailable: false });
  const feed = await selectDirect(session);
  const response = deferredResponse();
  let signal;
  let request;
  routes.set(`POST ${dialogues}/direct/messages`, (_url, init) => {
    signal = init.signal;
    request = JSON.parse(init.body);
    return response.promise;
  });
  session.send("direct", "old session draft");
  assert.equal(feed.pending.size, 1);
  session.stop();
  assert.equal(signal.aborted, true);
  assert.equal(sockets[0].readyState, 3);

  sockets[0].frame({ type: "sync.required.v1", eventId: "late" });
  response.resolve(Response.json({ message: message(request) }));
  await setImmediate();
  t.mock.timers.tick(60_000);

  assert.equal(sockets.length, 1);
  assert.equal(session.dialogList.value.length, 0);
  assert.equal(session.activeFeed.value, undefined);
  assert.equal(feed.messages.size, 0);
});
