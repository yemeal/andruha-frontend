import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

function commandId() {
  const ms = Date.now().toString(16).padStart(12, "0");
  return ms.slice(0, 8) + "-" + ms.slice(8) + "-7" + randomUUID().slice(15);
}
const key = () => ({ "Idempotency-Key": commandId() });
const digest = (data) => createHash("sha256").update(data).digest("base64");

async function samples(page) {
  const [image, video] = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400;
    canvas.height = 1600;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 2400, 1600);
    gradient.addColorStop(0, "#205328");
    gradient.addColorStop(1, "#f2ae45");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 2400, 1600);
    const photo = canvas.toDataURL("image/jpeg", 0.95).split(",")[1];
    canvas.width = 640;
    canvas.height = 360;
    const stream = canvas.captureStream(12);
    const recorder = new MediaRecorder(stream, { mimeType: "video/mp4" });
    const result = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => resolve(event.data);
      recorder.onerror = reject;
    });
    recorder.start();
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = "#c31847";
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = "#fff";
      ctx.fillRect(i * 30, 40, 60, 60);
      await new Promise((resolve) => setTimeout(resolve, 85));
    }
    recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    return [
      photo,
      Array.from(new Uint8Array(await (await result).arrayBuffer())),
    ];
  });
  return { image: Buffer.from(image, "base64"), video: Buffer.from(video) };
}

function measure(page, minio) {
  const count = {
    pages: 0,
    batches: 0,
    thumbnail: { tickets: 0, get: 0, bytes: 0 },
    preview: { tickets: 0, get: 0, bytes: 0 },
    original: { tickets: 0, get: 0, bytes: 0 },
  };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/shared")) count.pages++;
    if (url.pathname.endsWith("/attachments/thumbnails")) {
      count.batches++;
      count.thumbnail.tickets += request.postDataJSON().length;
    }
    if (
      url.pathname.includes("/attachments/") &&
      url.pathname.endsWith("/download")
    ) {
      count[url.searchParams.get("variant") ?? "original"].tickets++;
    }
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin !== minio || response.request().method() !== "GET") return;
    const type = url.pathname.endsWith("/320.webp")
      ? "thumbnail"
      : url.pathname.endsWith("/960.webp")
        ? "preview"
        : "original";
    count[type].get++;
    count[type].bytes += Number(response.headers()["content-length"]);
  });
  return count;
}

export async function checkVariants(actor, origin, minio) {
  const sender = await actor(),
    reader = await actor(),
    outsider = await actor();
  const api = origin + "api/v1/";
  const senderApi = sender.page.request;
  async function post(url, data) {
    const response = await senderApi.post(url, { headers: key(), data });
    assert.ok(
      response.ok(),
      "POST " + new URL(url).pathname + " " + response.status(),
    );
    return response.json();
  }
  const { dialog } = await post(api + "dialogues/direct", {
    peerId: reader.id,
  });
  const base = api + "dialogues/" + dialog.dialogId + "/messages";
  const send = (ids, text = null) =>
    post(base, { clientMessageId: commandId(), text, attachmentIds: ids });
  const { image, video } = await samples(sender.page);
  async function upload(bytes, fileName, mediaType) {
    const { upload, objectId } = await post(api + "objects/uploads", {
      purpose: "message_attachment",
      mediaType,
      fileName,
      sizeBytes: bytes.length,
      sha256Base64: digest(bytes),
    });
    assert.equal(new URL(upload.url).origin, minio);
    // В подписанный PUT не передаём cookies браузера и не следуем редиректам.
    const put = await fetch(upload.url, {
      method: "PUT",
      redirect: "error",
      headers: upload.headers,
      body: bytes,
    });
    assert.equal(put.status, 200);
    const url = api + "objects/" + objectId + "/finalize";
    assert.equal((await post(url)).status, "ready");
    return objectId;
  }
  const files = [];
  let latest;
  for (let i = 0; i < 32; i++) {
    files.push(
      i === 24
        ? await upload(video, "clip.mp4", "video/mp4")
        : await upload(image, "sample-" + i + ".jpg", "image/jpeg"),
    );
    if (files.length % 8 === 0) latest = (await send(files.slice(-8))).message;
  }
  // Для замера старой истории ждём копий со стороны отправителя.
  // Без --settled получатель открывает сетку в процессе генерации.
  if (process.argv.includes("--settled")) {
    const path =
      base +
      "/" +
      latest.messageId +
      "/attachments/" +
      files.at(-1) +
      "/download?variant=preview";
    for (let attempt = 0; ; attempt++) {
      const ticket = await senderApi.get(path);
      if (ticket.ok()) break;
      assert.equal(ticket.status(), 409);
      assert.ok(attempt < 30);
      await delay(1000);
    }
  }
  // Держим старые вложения за пределами видимой ленты.
  for (let i = 0; i < 8; i++) await send([], ("строка " + i + "\n").repeat(12));
  const page = reader.page;
  const counts = measure(page, minio);
  const enter = async () => {
    await page.goto(origin + "app");
    await page
      .locator('.chat-item[data-dialog-id="' + dialog.dialogId + '"]')
      .click();
  };
  await enter();
  await page.locator("[data-history-message]").first().waitFor();
  await page.locator(".chat-summary").click();
  const panel = page.locator(".shared-content");
  const tiles = panel.locator(".photo-tile");
  const scroll = async (top) => {
    await panel.evaluate(
      (element, y) => element.closest(".info-scroll").scrollTo(0, y),
      top,
    );
    await delay(180);
    await page
      .waitForFunction(
        () => {
          const tiles = [
            ...document.querySelectorAll(".shared-content .photo-tile"),
          ].filter((tile) => {
            const bounds = tile.getBoundingClientRect();
            const viewport = tile
              .closest(".info-scroll")
              .getBoundingClientRect();
            return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
          });
          return (
            tiles.length &&
            tiles.every((t) => t.querySelector("img")?.naturalWidth > 0)
          );
        },
        null,
        { timeout: 30000 },
      )
      .catch((error) => {
        console.log("Плитки на экране", top, counts);
        throw error;
      });
  };
  await tiles
    .first()
    .waitFor()
    .catch(async (error) => {
      console.log(
        "Галерея",
        counts,
        "состояние",
        await panel.locator(".shared-status").allTextContents(),
      );
      throw error;
    });
  await scroll(0);
  assert.ok(counts.thumbnail.get < 30);
  const movie = panel.getByTitle("clip.mp4");
  const photo = panel.getByTitle("sample-25.jpg");
  await movie.locator("img").waitFor();
  assert.deepEqual(
    await movie
      .locator("img")
      .evaluate((img) => [img.naturalWidth, img.naturalHeight]),
    [320, 180],
  );
  assert.deepEqual(
    await photo
      .locator("img")
      .evaluate((img) => [img.naturalWidth, img.naturalHeight]),
    [320, 213],
  );
  const seen = new Set();
  for (let i = 0; i <= 15 && seen.size < 32; i++) {
    await scroll(i * 240);
    for (const name of await tiles.evaluateAll((nodes) =>
      nodes
        .filter((node) => node.querySelector("img")?.naturalWidth)
        .map((node) => node.title),
    ))
      seen.add(name);
  }
  console.log("Профиль, холодный кэш", counts, "плиток", seen.size);
  assert.equal(seen.size, 32);
  assert.equal(counts.pages, 2);
  assert.equal(counts.thumbnail.get, 32);
  if (process.argv.includes("--settled"))
    assert.equal(counts.thumbnail.tickets, 32);
  assert.ok(counts.batches < 32);
  assert.equal(counts.original.tickets, 0);
  assert.equal(counts.original.get, 0);
  const cold = structuredClone(counts);
  await scroll(0);
  await scroll(10000);
  await scroll(0);
  assert.deepEqual(counts, cold);
  console.log("Профиль, тёплый кэш — 0 запросов, 0 байт");
  await photo.click();
  const viewer = page.locator(".photo-viewer[open]");
  const full = viewer.locator("img:not(.pending-poster)");
  assert.deepEqual(
    await full.evaluate((img) => [img.naturalWidth, img.naturalHeight]),
    [2400, 1600],
  );
  async function save(expected) {
    const event = page.waitForEvent("download");
    await viewer.getByRole("button", { name: /скачать/ }).click();
    assert.equal(
      digest(await readFile(await (await event).path())),
      digest(expected),
    );
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
  }
  await save(image);
  assert.deepEqual(counts.original, {
    tickets: 1,
    get: 1,
    bytes: image.length,
  });
  await movie.click();
  await page.waitForFunction(
    () => document.querySelector(".photo-stage video")?.currentTime > 0,
  );
  await save(video);
  assert.deepEqual(counts.original, {
    tickets: 2,
    get: 2,
    bytes: image.length + video.length,
  });
  const { message } = await send([files[0]]);
  await enter();
  const tile = page.locator(
    '[data-history-message="' + message.messageId + '"] .photo-tile',
  );
  assert.deepEqual(
    await tile
      .locator("img")
      .evaluate((img) => [img.naturalWidth, img.naturalHeight]),
    [960, 640],
  );
  assert.equal(counts.original.get, 2);
  await tile.click();
  await full.waitFor();
  await save(image);
  assert.deepEqual(counts.original, {
    tickets: 3,
    get: 3,
    bytes: 2 * image.length + video.length,
  });
  console.log("После открытия и скачивания", counts, {
    jpeg: image.length,
    mp4: video.length,
  });
  const messageUrl = base + "/" + message.messageId;
  const path = messageUrl + "/attachments/" + files[0] + "/download";
  const legacy = await page.request.get(path);
  assert.equal(legacy.status(), 200);
  const { url } = await legacy.json();
  assert.equal(new URL(url).origin, minio);
  assert.equal(
    digest(
      Buffer.from(
        await (await fetch(url, { redirect: "error" })).arrayBuffer(),
      ),
    ),
    digest(image),
  );
  async function denied(client) {
    for (const variant of ["thumbnail", "preview", "original"]) {
      assert.equal(
        (await client.get(path + "?variant=" + variant)).status(),
        404,
      );
    }
  }
  await denied(outsider.page.request);
  const deleted = await senderApi.delete(messageUrl, { headers: key() });
  assert.equal(deleted.status(), 200);
  await denied(page.request);
  console.log("PASS SHA-256, старый клиент, отсутствие доступа и удаление");
}
