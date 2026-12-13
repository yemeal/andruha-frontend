import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const MIME = "application/pdf";
const EXPIRY = "2099-12-13T04:05:00Z";
const SIGNED_ORIGIN = "https://minio.invalid";
const TICKET_PATH = "/api/v1/objects/uploads";
let vite;
let prepareUploads;
let fetchMedia;
let uploadAttachments;
let uploadBatch;

before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ prepareUploads, fetchMedia } = await vite.ssrLoadModule(
    "/src/messaging/media.ts",
  ));
  ({ uploadAttachments, uploadBatch } = await vite.ssrLoadModule(
    "/src/messaging/uploads.ts",
  ));
});

after(async () => {
  await vite?.close();
});

function attachment() {
  return new File(["%PDF-1.6\nM5"], "report.pdf", { type: MIME });
}

function offer(objectId) {
  return Response.json({
    objectId,
    status: "pending",
    upload: {
      method: "PUT",
      url: `${SIGNED_ORIGIN}/${objectId}`,
      headers: { "Content-Type": MIME, "If-None-Match": "*" },
      expiresAt: EXPIRY,
    },
  });
}

function ready(objectId) {
  return Response.json({ objectId, mediaType: MIME, status: "ready" });
}

for (const scenario of [
  {
    name: "expired finalize restarts with a fresh ticket and keys",
    firstFinalize: () =>
      Response.json({ code: "storage.upload_expired" }, { status: 410 }),
    ticketCount: 2,
    putCount: 2,
  },
  {
    name: "missing bytes repeats PUT against the same object and finalize key",
    firstFinalize: () =>
      Response.json({ code: "storage.object_not_uploaded" }, { status: 409 }),
    ticketCount: 1,
    putCount: 2,
  },
  {
    name: "mismatched finalize object retries metadata without replacing bytes",
    firstFinalize: () => ready("another-object"),
    ticketCount: 1,
    putCount: 1,
  },
]) {
  test(scenario.name, async (t) => {
    const [upload] = prepareUploads([attachment()]);
    const tickets = [];
    const puts = [];
    const finalizations = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
      const key = new Headers(init.headers).get("Idempotency-Key");
      if (url === TICKET_PATH) {
        tickets.push(key);
        return offer(`object-${tickets.length}`);
      }
      if (url.startsWith(SIGNED_ORIGIN)) {
        puts.push(new URL(url).pathname.slice(1));
        return new Response(null, { status: 200 });
      }
      const finalization = url.match(/^\/api\/v1\/objects\/([^/]+)\/finalize$/);
      assert.ok(finalization);
      const [, objectId] = finalization;
      finalizations.push({ objectId, key });
      return finalizations.length === 1
        ? scenario.firstFinalize()
        : ready(objectId);
    });

    const { signal } = new AbortController();
    await assert.rejects(upload.run(signal), /завершить загрузку/);
    assert.equal(
      (await upload.run(signal)).objectId,
      `object-${scenario.ticketCount}`,
    );
    assert.equal(tickets.length, scenario.ticketCount);
    assert.equal(new Set(tickets).size, scenario.ticketCount);
    assert.ok(tickets.every(Boolean));
    assert.equal(puts.length, scenario.putCount);
    assert.equal(
      new Set(finalizations.map(({ key }) => key)).size,
      scenario.ticketCount,
    );
    assert.ok(finalizations.every(({ key }) => key));
    assert.deepEqual(
      finalizations.map(({ objectId }) => objectId),
      ["object-1", `object-${scenario.ticketCount}`],
    );
  });
}

test("cancelling an active PUT aborts the upload before finalize", async (t) => {
  const [upload] = prepareUploads([attachment()]);
  const controller = new AbortController();
  const putting = Promise.withResolvers();
  const steps = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === TICKET_PATH) {
      steps.push("ticket");
      return offer("cancelled");
    }
    assert.equal(url, `${SIGNED_ORIGIN}/cancelled`);
    steps.push("put");
    return new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), {
        once: true,
      });
      putting.resolve();
    });
  });

  const stopped = assert.rejects(upload.run(controller.signal), {
    name: "AbortError",
  });
  await putting.promise;
  controller.abort();

  await stopped;
  assert.deepEqual(steps, ["ticket", "put"]);
});

test("restarting an interrupted batch keeps ready items and their original order", async () => {
  const attempts = [];
  let temporaryError = true;
  const choices = ["first", "second", "third"].map((id) => ({
    mode: id === "second" ? "file" : "original",
    upload: {
      file: attachment(),
      async run(_signal, _progress, asFile) {
        attempts.push([id, asFile]);
        if (id === "second" && temporaryError)
          throw new Error("temporary error");
        return { objectId: id };
      },
    },
  }));
  const batch = uploadBatch(choices);

  await assert.rejects(uploadAttachments(batch), /temporary error/);
  assert.equal(batch.items[0].stage, "ready");
  temporaryError = false;

  const results = await uploadAttachments(batch);
  assert.deepEqual(
    results.map(({ objectId }) => objectId),
    ["first", "second", "third"],
  );
  assert.deepEqual(attempts, [
    ["first", false],
    ["second", true],
    ["second", true],
    ["third", false],
  ]);
});

test("a denied signed GET surfaces an error instead of returning a media blob", async (t) => {
  const ticket = { url: `${SIGNED_ORIGIN}/expired`, expiresAt: EXPIRY };
  const { signal } = new AbortController();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, ticket.url);
    assert.equal(init.signal, signal);
    assert.equal(init.credentials, "omit");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).has("Authorization"), false);
    return new Response(null, { status: 403 });
  });

  await assert.rejects(fetchMedia(ticket, signal), /GET 403/);
});
