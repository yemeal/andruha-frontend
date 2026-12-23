import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let prepareUploads;

before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ prepareUploads } = await vite.ssrLoadModule("/src/messaging/media.ts"));
});

after(async () => {
  await vite?.close();
});

test("photo albums preserve order, separate originals and fill rows without a trailing orphan", async () => {
  const { attachmentGroups, albumRows } = await vite.ssrLoadModule(
    "/src/messaging/media.ts",
  );
  const photos = Array.from({ length: 10 }, (_, index) => ({
    objectId: String(index),
    mediaType: "image/png",
    fileName: `кадр ${index}.png`,
  }));
  const ids = photos.map((photo) => photo.objectId);
  const groups = attachmentGroups(ids, photos.slice().reverse());
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].photos, photos);
  for (let count = 2; count <= 10; count++) {
    const rows = albumRows(photos.slice(0, count));
    assert.deepEqual(rows.flat(), photos.slice(0, count));
    assert.ok(rows.every((row) => row.length === 2 || row.length === 3));
    if (count === 9)
      assert.deepEqual(
        rows.map((row) => row.length),
        [3, 3, 3],
      );
  }
  photos[1].asFile = true;
  const mixed = attachmentGroups(ids, photos);
  assert.equal(mixed.length, 3);
  assert.equal(mixed[1].attachment.asFile, true);
  assert.equal(mixed[2].photos.length, 8);
  assert.equal(attachmentGroups(["old"], [])[0].objectId, "old");
});

test("видео входит в альбом по порядку, а MP4 как файл отделяет группы", async () => {
  const { attachmentGroups, attachmentSummary } = await vite.ssrLoadModule(
    "/src/messaging/media.ts",
  );
  const photo = { objectId: "1", mediaType: "image/png" };
  const video = { objectId: "2", mediaType: "video/mp4", fileName: "утро.mp4" };
  const file = { ...video, objectId: "3", asFile: true };
  const last = { ...video, objectId: "4" };
  const groups = attachmentGroups(
    ["1", "2", "3", "4"],
    [last, video, photo, file],
  );
  assert.deepEqual(
    groups.map((group) => group.objectId),
    ["1", "3", "4"],
  );
  assert.deepEqual(groups[0].photos, [photo, video]);
  assert.equal(groups[1].attachment, file);
  assert.deepEqual(groups[2].photos, [last]);
  assert.equal(attachmentSummary([video]), "видео");
  assert.equal(attachmentSummary([file]), "утро.mp4");
});

test("таймер видео показывает целые секунды и часы для длинных записей", async () => {
  const { videoTime } = await vite.ssrLoadModule("/src/ui/videoTime.ts");
  assert.equal(videoTime(NaN), "0:00");
  assert.equal(videoTime(-0.2), "0:00");
  assert.equal(videoTime(65.9), "1:05");
  assert.equal(videoTime(3599.8), "59:59");
  assert.equal(videoTime(3600), "1:00:00");
});

test("preparation enforces the M5 formats, file count and byte limits", () => {
  const file = (name, size, type = "") => ({ name, size, type });
  const mib = 1024 ** 2;
  assert.throws(() => prepareUploads([file("report.docx", 100)]), /формат/);
  assert.throws(() => prepareUploads([file("empty.pdf", 0)]), /пустой/);
  assert.equal(prepareUploads(Array(10).fill(file("image.jpg", 1))).length, 10);
  assert.throws(
    () => prepareUploads(Array(11).fill(file("image.jpg", 1))),
    /10 файлов/,
  );
  assert.throws(
    () => prepareUploads([file("large.pdf", 25 * mib + 1)]),
    /25 МиБ/,
  );
  assert.throws(
    () => prepareUploads(Array(3).fill(file("large.mp4", 20 * mib))),
    /50 МиБ/,
  );
  assert.throws(
    () => prepareUploads([file("animation.gif", 1)], "avatar"),
    /формат/,
  );
  assert.throws(
    () => prepareUploads([file("avatar.png", 5 * mib + 1)], "avatar"),
    /5 МиБ/,
  );
  assert.deepEqual(
    prepareUploads([
      file("photo.JPEG", 1),
      file("audio.ogg", 1, "video/ogg"),
    ]).map(({ mediaType }) => mediaType),
    ["image/jpeg", "audio/ogg"],
  );
});

test("upload retries keep the ticket and finalize identities through lost responses", async (t) => {
  const contents = "%PDF-1.6\nM5";
  const file = new File([contents], "report.pdf", { type: "application/pdf" });
  const [upload] = prepareUploads([file]);
  const { signal } = new AbortController();
  const signedUrl = "https://minio.test/bucket/attachment";
  const uploadKeys = [];
  const finalizeKeys = [];
  let puts = 0;
  const descriptor = {
    objectId: "attachment",
    mediaType: file.type,
    sizeBytes: file.size,
    sha256Base64: createHash("sha256").update(contents).digest("base64"),
  };

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const headers = new Headers(init.headers);
    assert.equal(init.signal, signal);
    if (url === "/api/v1/objects/uploads") {
      assert.equal(init.credentials, "same-origin");
      assert.deepEqual(JSON.parse(init.body), {
        purpose: "message_attachment",
        fileName: "report.pdf",
        mediaType: descriptor.mediaType,
        sizeBytes: descriptor.sizeBytes,
        sha256Base64: descriptor.sha256Base64,
      });
      uploadKeys.push(headers.get("Idempotency-Key"));
      if (uploadKeys.length === 1) throw new TypeError("lost ticket response");
      return Response.json({
        objectId: descriptor.objectId,
        status: "pending",
        upload: {
          method: "PUT",
          url: signedUrl,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          headers: {
            "Content-Type": file.type,
            "Content-Length": String(file.size),
            "If-None-Match": "*",
            "x-amz-checksum-sha256": descriptor.sha256Base64,
          },
        },
      });
    }
    if (url === signedUrl) {
      puts++;
      assert.equal(init.method, "PUT");
      assert.equal(init.credentials, "omit");
      assert.equal(init.body, file);
      assert.equal(headers.get("Content-Type"), file.type);
      assert.equal(headers.get("If-None-Match"), "*");
      assert.equal(
        headers.get("x-amz-checksum-sha256"),
        descriptor.sha256Base64,
      );
      assert.equal(headers.has("Content-Length"), false);
      assert.equal(headers.has("Authorization"), false);
      if (puts === 1) throw new TypeError("lost PUT response");
      return new Response(null, { status: 412 });
    }
    assert.equal(url, "/api/v1/objects/attachment/finalize");
    finalizeKeys.push(headers.get("Idempotency-Key"));
    if (finalizeKeys.length === 1)
      throw new TypeError("lost finalize response");
    return Response.json({ ...descriptor, status: "ready" });
  });

  await assert.rejects(upload.run(signal), /начать загрузку/);
  await assert.rejects(upload.run(signal), /загрузить файл/);
  await assert.rejects(upload.run(signal), /завершить загрузку/);
  assert.deepEqual(await upload.run(signal), {
    ...descriptor,
    status: "ready",
  });
  assert.deepEqual(await upload.run(signal), {
    ...descriptor,
    status: "ready",
  });
  assert.equal(puts, 2);
  assert.equal(uploadKeys.length, 2);
  assert.equal(finalizeKeys.length, 2);
  assert.match(uploadKeys[0], /^.{14}7/);
  assert.equal(uploadKeys[0], uploadKeys[1]);
  assert.equal(finalizeKeys[0], finalizeKeys[1]);
  assert.notEqual(uploadKeys[0], finalizeKeys[0]);
});

test("profile crop retains actual PNG fallback, WebP and JPEG encodings", async () => {
  const { profileCropFile } = await vite.ssrLoadModule(
    "/src/messaging/media.ts",
  );
  for (const [type, extension] of [
    ["image/png", "png"],
    ["image/webp", "webp"],
    ["image/jpeg", "jpg"],
  ]) {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type });
    const file = profileCropFile(blob);
    assert.equal(file.name, `avatar.${extension}`);
    assert.equal(file.type, type);
    assert.deepEqual(await file.arrayBuffer(), await blob.arrayBuffer());
    assert.equal(prepareUploads([file], "avatar")[0].mediaType, type);
    assert.equal(profileCropFile(blob, true).name, `banner.${extension}`);
  }
  assert.equal(profileCropFile(null), null);
  assert.equal(profileCropFile(new Blob(["x"], { type: "text/plain" })), null);
});
