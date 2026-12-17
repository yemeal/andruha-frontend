import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright-core";
import { createServer as createVite, createLogger } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const syncPath = "/api/v1/dialogues/sync";
const browserTimeout = 30_000;
const loopback = "127.0.0.1";

async function readInputs() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  let config;
  try {
    config = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new Error("expected JSON test inputs on stdin");
  }
  assert.equal(config.origins?.length, 2, "two Edge origins are required");
  const origins = config.origins.map((origin) => {
    const url = new URL(origin);
    assert.ok(
      [loopback, "localhost"].includes(url.hostname),
      "test Edge must be local",
    );
    assert.ok(
      ["http:", "https:"].includes(url.protocol),
      "invalid Edge protocol",
    );
    assert.equal(url.href, `${url.origin}/`, "expected an Edge origin");
    return url.origin;
  });
  assert.notEqual(
    origins[0],
    origins[1],
    "two distinct Edge origins are required",
  );
  for (const key of ["dialogId", "peerId"]) {
    assert.match(
      config[key],
      /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
      `invalid ${key}`,
    );
  }
  assert.ok(
    typeof config.email === "string" && config.email.length,
    "missing test email",
  );
  assert.ok(
    typeof config.password === "string" && config.password.length,
    "missing test password",
  );
  return { ...config, origins };
}

async function startProxy(target, cacheDir) {
  const server = createServer();
  const socketConnections = new Set();
  let blocked = false;
  const closeSockets = () => {
    for (const socket of socketConnections) socket.destroy();
  };
  const vite = await createVite({
    root,
    cacheDir,
    configFile: false,
    plugins: [vue()],
    customLogger: createLogger("silent"),
    server: {
      middlewareMode: { server },
      hmr: false,
      ws: false,
      watch: null,
      proxy: {
        "/api": { target, changeOrigin: true },
        "/ws": {
          target,
          changeOrigin: true,
          ws: true,
          rewriteWsOrigin: true,
          configure(proxy) {
            proxy.on("proxyReqWs", (request, _incoming, socket) => {
              if (blocked) {
                socket.destroy();
                request.destroy();
                return;
              }
              socketConnections.add(socket);
              socket.once("close", () => socketConnections.delete(socket));
            });
          },
        },
      },
    },
  });

  server.on("request", vite.middlewares);
  try {
    await once(server.listen(0, loopback), "listening");
  } catch (error) {
    await vite.close();
    throw error;
  }
  return {
    origin: `http://${loopback}:${server.address().port}`,
    disconnect() {
      blocked = true;
      closeSockets();
    },
    reconnect() {
      blocked = false;
    },
    async close() {
      closeSockets();
      try {
        await new Promise((done, fail) =>
          server.close((error) => (error ? fail(error) : done())),
        );
      } finally {
        await vite.close();
      }
    },
  };
}

function parseFrame(data) {
  try {
    return JSON.parse(String(data));
  } catch {
    return null;
  }
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + browserTimeout;
  while (Date.now() < deadline) {
    const result = predicate();
    if (result) return result;
    await setTimeout(40);
  }
  assert.fail(message);
}

async function openSession(
  browser,
  origin,
  { email, password, dialogId, peerId },
) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(browserTimeout);
  const received = [];
  const sent = [];
  const syncs = [];
  const rejectedHttp = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (
      pathname === syncPath ||
      (request.method() === "POST" &&
        /^\/api\/v1\/dialogues\/[^/]+\/(messages|receipts)$/.test(pathname))
    )
      rejectedHttp.push(pathname);
  });
  let closes = 0;
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname !== "/ws") return;
    socket.on("framereceived", ({ payload }) => {
      const frame = parseFrame(payload);
      if (frame) received.push(frame);
      if (frame?.type === "sync.page.v1") {
        const request = sent.findLast(
          (entry) =>
            entry.type === "sync.request.v1" &&
            entry.requestId === frame.requestId,
        );
        syncs.push({
          inputCursor: request?.payload?.cursor,
          body: frame.payload,
        });
      }
    });
    socket.on("framesent", ({ payload }) => {
      const frame = parseFrame(payload);
      if (frame) sent.push(frame);
    });
    socket.on("close", () => closes++);
  });
  await page.goto(`${origin}/login`);
  await page.getByLabel("почта", { exact: true }).fill(email);
  await page.getByLabel("пароль", { exact: true }).fill(password);
  // Direct уже содержит участников в списке. Отдельная карточка нужна группе.
  const [list] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/dialogues/" &&
        response.ok(),
    ),
    page.getByRole("button", { name: "войти", exact: true }).click(),
  ]);
  await page.waitForURL(`${origin}/app`);
  const dialog = (await list.json()).items.find(
    (item) => item.dialogId === dialogId,
  );
  assert.equal(dialog?.kind, "DIRECT");
  assert.ok(dialog.participantIds.includes(peerId), "unexpected Direct peer");
  await Promise.all([
    page.waitForResponse((response) => {
      return (
        new URL(response.url()).pathname ===
          `/api/v1/dialogues/${dialogId}/messages` && response.ok()
      );
    }),
    page.locator(`button[data-dialog-id="${dialogId}"]`).click(),
  ]);
  await page
    .locator(`.conversation-messages[data-dialog-id="${dialogId}"]`)
    .waitFor();
  const ready = await waitFor(
    () => received.find((frame) => frame.type === "connection.ready.v1"),
    "browser did not receive WS readiness",
  );
  assert.equal(
    ready.payload.sendAvailable,
    true,
    "browser WS sending is disabled",
  );
  assert.equal(ready.payload.syncAvailable, true);
  return {
    page,
    rejectedHttp,
    received,
    sent,
    syncs,
    get closes() {
      return closes;
    },
  };
}

function messageRow(page, text) {
  return page
    .locator(".message-row")
    .filter({ has: page.getByText(text, { exact: true }) });
}

async function send(session, dialogId, text) {
  const { page, received, sent } = session;
  await page.getByLabel("сообщение", { exact: true }).fill(text);
  await page
    .getByRole("button", { name: "отправить сообщение", exact: true })
    .click();
  const command = await waitFor(
    () =>
      sent.find(
        (frame) =>
          frame.type === "message.send.v1" && frame.payload.text === text,
      ),
    "browser did not send its command over WS",
  );
  assert.equal(command.payload.dialogId, dialogId);
  await waitFor(
    () =>
      received.some(
        (frame) =>
          frame.type === "command.accepted.v1" &&
          frame.requestId === command.requestId,
      ),
    "browser did not receive the broker acknowledgement",
  );
  const row = messageRow(page, text);
  await row.locator("time").waitFor();
  assert.equal(await row.count(), 1, "sending produced a duplicate row");
}

async function run(config) {
  const cache = await mkdtemp(join(tmpdir(), "andruha-m4-browser-"));
  const proxies = [];
  let browser;
  try {
    for (const origin of config.origins) {
      proxies.push(
        await startProxy(origin, join(cache, `vite-${proxies.length}`)),
      );
    }
    browser = await chromium.launch();
    const first = await openSession(browser, proxies[0].origin, config);
    const second = await openSession(browser, proxies[1].origin, config);

    const initial = `m4 browser ${randomUUID()}`;
    await send(first, config.dialogId, initial);
    await messageRow(second.page, initial).locator("time").waitFor();
    const checkpoint = await waitFor(() => {
      const page = second.syncs.find((entry) =>
        entry.body.items.some((item) => item.message?.text === initial),
      );
      const last = second.syncs.at(-1);
      return page && !last.body.hasMore && last.body.cursor;
    }, "second browser did not apply the initial WS checkpoint");

    const closes = second.closes;
    const frameCount = second.received.length;
    const syncCount = second.syncs.length;
    proxies[1].disconnect();
    await waitFor(
      () => second.closes > closes,
      "second browser socket did not disconnect",
    );

    const missed = `m4 reconnect ${randomUUID()}`;
    await send(first, config.dialogId, missed);
    assert.equal(
      await messageRow(second.page, missed).count(),
      0,
      "offline browser received the message early",
    );

    proxies[1].reconnect();
    await waitFor(
      () =>
        second.received
          .slice(frameCount)
          .some((frame) => frame.type === "connection.ready.v1"),
      "second browser did not reconnect",
    );
    const row = messageRow(second.page, missed);
    await row.locator("time").waitFor();
    assert.equal(await row.count(), 1, "reconnect produced a duplicate row");
    const resumed = await waitFor(
      () => second.syncs[syncCount],
      "second browser did not complete WS sync",
    );
    assert.equal(
      resumed.inputCursor,
      checkpoint,
      "reconnect did not resume from the accepted WS checkpoint",
    );
    assert.deepEqual(first.rejectedHttp, []);
    assert.deepEqual(second.rejectedHttp, []);
    process.stdout.write(
      "UI-07 passed: two Chromium sessions, WS send and reconnect via WS sync\n",
    );
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        await Promise.all(proxies.map((proxy) => proxy.close()));
      } finally {
        assert.equal(dirname(resolve(cache)), resolve(tmpdir()));
        await rm(cache, { force: true, recursive: true });
      }
    }
  }
}

let config;
try {
  config = await readInputs();
  await run(config);
} catch (error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const privateValue of [config?.email, config?.password]) {
    if (privateValue) message = message.replaceAll(privateValue, "[redacted]");
  }
  process.stderr.write(`UI-07 failed: ${message}\n`);
  process.exitCode = 1;
}
