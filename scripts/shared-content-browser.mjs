import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { journalSocket } from "./journal-fixture.mjs";

const server = await preview({
  configFile: false,
  build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = server.resolvedUrls.local[0];
const id = (n) => "01941000-0000-7000-8000-" + String(n).padStart(12, "0");
const user = id(1),
  peer = id(2),
  dialog = id(3);
const date = new Date().toISOString();
const person = {
  user_id: peer,
  display_name: "Миша",
  username: "misha",
  bio: "Фотографирую город",
  avatar_key: null,
  is_verified: false,
};
const message = {
  messageId: id(10),
  clientMessageId: id(11),
  senderId: user,
  dialogId: dialog,
  position: 30,
  text: "Смотри (https://example.org/a_(b)), www.example.ru. javascript:alert(1)",
  sentAt: date,
  isEdited: false,
  editedAt: null,
  version: 1,
  deliveryStatus: "READ",
  attachmentIds: [],
};
const photos = Array.from({ length: 6 }, (_, index) => ({
  objectId: id(50 + index),
  mediaType: "image/png",
  fileName: "кадр-" + index + ".png",
  sizeBytes: 1220,
}));
const album = {
  ...message,
  messageId: id(12),
  clientMessageId: id(13),
  position: 29,
  text: null,
  attachments: photos,
  attachmentIds: photos.map((photo) => photo.objectId),
};
const card = {
  dialogId: dialog,
  kind: "DIRECT",
  participantIds: [user, peer],
  createdAt: date,
  lastPosition: 30,
  lastMessage: message,
};
const dialogs = "/api/v1/dialogues/",
  path = dialogs + dialog;
const data = {
  "/api/v1/auth/me": {
    id: user,
    email: "sample@example.org",
    role: "USER",
    createdAt: date,
  },
  "/api/v1/profiles/me": {
    user_id: user,
    display_name: "Саша",
    username: "sasha",
    status: "ACTIVE",
    version: 1,
  },
  "/api/v1/profiles/batch": [person],
  ["/api/v1/profiles/" + peer]: person,
  "/api/v1/settings/me": { user_id: user, theme: "system", version: 1 },
  [dialogs]: { items: [card], nextCursor: null },
  [path]: card,
  [path + "/messages"]: { items: [message, album], nextCursor: null },
};
const base = {
  messageId: album.messageId,
  position: 29,
  version: 1,
  sentAt: date,
  senderId: user,
};
const media = photos.map((attachment, ordinal) => ({
  ...base,
  ordinal,
  kind: "media",
  attachment,
  objectId: attachment.objectId,
  url: null,
}));
const file = {
  ...base,
  messageId: id(15),
  position: 28,
  ordinal: 0,
  kind: "file",
  url: null,
  objectId: id(65),
  attachment: {
    objectId: id(65),
    fileName: "отчёт.pdf",
    mediaType: "application/pdf",
    asFile: true,
    sizeBytes: 2048,
  },
};
const links = ["https://example.org/a_(b)", "https://www.example.ru/"].map(
  (url, ordinal) => ({
    ...base,
    ordinal,
    messageId: message.messageId,
    position: 30,
    kind: "link",
    url,
    attachment: null,
    objectId: null,
  }),
);
async function checkTileZoom(page, tile, opening, expectOriginal) {
  const delta = await page.waitForFunction(
    ({ button, opening }) => {
      const zoom = document.getAnimations().find((a) => a.id === "media-zoom");
      if (!zoom) return;
      const frame = zoom.effect.target;
      const at = zoom.currentTime;
      zoom.currentTime = opening ? 0 : zoom.effect.getTiming().duration;
      const small = frame.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      zoom.currentTime = at;
      return [
        small.left + small.width / 2 - box.left - box.width / 2,
        small.top + small.height / 2 - box.top - box.height / 2,
        frame.classList.contains("full-photo"),
      ];
    },
    { button: await tile.elementHandle(), opening },
    { timeout: 2000 },
  );
  const [dx, dy, originalFrame] = await delta.jsonValue();
  assert.ok(Math.abs(dx) < 1 && Math.abs(dy) < 1, JSON.stringify({ dx, dy }));
  if (expectOriginal !== undefined) assert.equal(originalFrame, expectOriginal);
  await page.waitForFunction(
    () => !document.getAnimations().some((a) => a.id === "media-zoom"),
  );
}

let browser;
try {
  browser = await chromium.launch({
    channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
  });
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 860 },
      isMobile: width < 600,
      hasTouch: width < 600,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(6500);
    const calls = {
      history: 0,
      tickets: { thumbnail: 0, preview: 0, original: 0 },
      objects: { thumbnail: 0, preview: 0, original: 0 },
      batches: 0,
      previews: 0,
      shared: [],
      external: 0,
    };
    await page.routeWebSocket(/.*/, (socket) => journalSocket(socket));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url()),
        p = url.pathname;
      if (url.origin !== new URL(origin).origin) {
        calls.external++;
        return route.abort();
      }
      if (p.startsWith("/fixture/")) {
        const variant = p.split("/")[2];
        calls.objects[variant]++;
        const width = { thumbnail: 320, preview: 960, original: 1920 }[variant];
        const hue = (Number(p.slice(-2)) * 95) % 360;
        return route.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width * 0.7}"><rect width="100%" height="100%" fill="hsl(${hue} 40% 54%)"/><circle cx="56%" cy="40%" r="110" fill="#ffffff66"/><path d="M0,450 L300,160 L640,430 V450" fill="#19194966"/></svg>`,
        });
      }
      if (!p.startsWith("/api/")) return route.continue();
      if (p === path + "/messages") calls.history++;
      if (p === path + "/attachments/thumbnails") {
        const items = route.request().postDataJSON();
        assert.ok(items.length >= 1 && items.length <= 6);
        calls.batches++;
        calls.tickets.thumbnail += items.length;
        return route.fulfill({
          json: items.map(({ objectId }) => ({
            url: origin + "fixture/thumbnail/" + objectId,
            expiresAt: date,
          })),
        });
      }
      if (p.endsWith("/download")) {
        const variant = url.searchParams.get("variant") ?? "original";
        calls.tickets[variant]++;
        return route.fulfill({
          json: {
            url: origin + "fixture/" + variant + "/" + p.split("/").at(-2),
            expiresAt: date,
          },
        });
      }
      if (p === path + "/link-previews/request") {
        calls.previews++;
        assert.deepEqual(route.request().postDataJSON(), {
          messageId: message.messageId,
          ordinal: 0,
          version: 1,
        });
        return route.fulfill({
          json: {
            site: "example.org",
            title: "Путеводитель",
            description: "Маршруты по городу",
            publisher: "Город",
            player: "https://example.org/video.mp4",
            embedded: false,
            cover: null,
          },
        });
      }
      if (p === path + "/shared") {
        const type = url.searchParams.get("type");
        const more = url.searchParams.get("cursor");
        calls.shared.push([type, more]);
        const items =
          type === "file"
            ? [file]
            : type === "link"
              ? links
              : more
                ? [
                    {
                      ...media[0],
                      messageId: id(20),
                      position: 25,
                      objectId: id(94),
                      attachment: { ...photos[0], objectId: id(94) },
                    },
                    {
                      ...media[0],
                      messageId: id(21),
                      position: 24,
                      objectId: id(95),
                      attachment: {
                        objectId: id(95),
                        fileName: "ролик.mp4",
                        mediaType: "video/mp4",
                        sizeBytes: 1200,
                      },
                    },
                  ]
                : media;
        return route.fulfill({
          json: {
            items,
            nextCursor: type === "media" && !more ? "next" : null,
          },
        });
      }
      return route.fulfill({
        status: p in data ? 200 : 404,
        json: data[p] ?? { code: "not_found" },
      });
    });
    await page.goto(origin + "app");
    await page.locator('.chat-item[data-dialog-id="' + dialog + '"]').click();
    await page.locator(".message-link").first().waitFor();
    assert.deepEqual(
      await page
        .locator(".message-link")
        .evaluateAll((nodes) => nodes.map((node) => node.href)),
      links.map((item) => item.url),
    );
    await page
      .locator(".publication strong")
      .filter({ hasText: "Путеводитель" })
      .waitFor();
    assert.equal(await page.locator(".preview-action").count(), 0);
    assert.equal(calls.previews, 1);
    assert.equal(calls.external, 0);
    const clip = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const stream = canvas.captureStream(12);
      const recorder = new MediaRecorder(stream, { mimeType: "video/mp4" });
      const result = new Promise((resolve) => {
        recorder.ondataavailable = (event) => resolve(event.data);
      });
      const context = canvas.getContext("2d");
      recorder.start();
      for (let i = 0; i < 14; i++) {
        context.fillStyle = "#33365c";
        context.fillRect(0, 0, 640, 360);
        context.fillStyle = "#faf9ff";
        context.fillRect(80 + i * 20, 120, 120, 120);
        await new Promise((resolve) => setTimeout(resolve, 85));
      }
      recorder.stop();
      const blob = await result;
      stream.getTracks().forEach((track) => track.stop());
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    await page.route("https://example.org/video.mp4", (route) =>
      route.fulfill({ contentType: "video/mp4", body: Buffer.from(clip) }),
    );
    await page.locator(".video-cover").click();
    await page.locator(".publication-viewer[open]").waitFor();
    await page.waitForFunction(
      () =>
        document.querySelector(".publication-viewer .video-player video")
          ?.currentTime > 0,
    );
    if (width > 600) {
      const video = page.locator(".publication-viewer video");
      await page.keyboard.press("m");
      assert.equal(await video.evaluate((el) => el.muted), true);
      await page.keyboard.press("m");
      assert.equal(await video.evaluate((el) => el.muted), false);
    }
    if (process.argv[3])
      await page.screenshot({
        path: join(process.argv[3], "preview-playback-" + width + ".png"),
      });
    await page.keyboard.press("Escape");
    await page
      .locator(".publication-viewer[open]")
      .waitFor({ state: "hidden" });
    await page.locator(".message-bubble .photo-tile img").nth(5).waitFor();
    const historyReads = calls.history;
    function expectMedia(thumbnail, preview, original) {
      assert.equal(calls.history, historyReads);
      assert.deepEqual(calls.tickets, { thumbnail, preview, original });
      assert.deepEqual(calls.objects, { thumbnail, preview, original });
    }
    expectMedia(0, 6, 0);
    await page.locator(".chat-summary").click();
    const panel = page.locator(".shared-content");
    await panel.locator(".photo-tile img").nth(5).waitFor();
    assert.equal(await panel.locator(".photo-viewer,video").count(), 0);
    assert.ok(
      await panel
        .locator(".photo-tile img")
        .evaluateAll((images) =>
          images.every(
            (img) => Math.max(img.naturalWidth, img.naturalHeight) <= 320,
          ),
        ),
    );
    if (process.argv[3])
      await page.screenshot({
        path: join(process.argv[3], "profile-" + width + ".png"),
      });
    assert.equal(await panel.locator(".shared-more").count(), 0);
    await panel.evaluate((element) =>
      element.closest(".info-scroll").scrollTo(0, 10000),
    );
    await panel.locator(".photo-tile").nth(6).waitFor();
    await panel.locator(".photo-tile img").nth(7).waitFor();
    expectMedia(8, 6, 0);
    assert.ok(calls.batches < 8);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const warm = panel.locator(".photo-tile").nth(4);
    await warm.click();
    await checkTileZoom(page, warm, true);
    const viewer = panel.locator(".photo-viewer[open]");
    await viewer.locator(".photo-stage img").waitFor();
    assert.equal(await panel.locator(".photo-album").count(), 0);
    await viewer.locator(".photo-stage img:not(.pending-poster)").waitFor();
    expectMedia(8, 6, 1);
    await page.keyboard.press("Escape");
    await checkTileZoom(page, warm, false);
    await viewer.waitFor({ state: "detached" });
    await warm.click();
    await checkTileZoom(page, warm, true, true);
    expectMedia(8, 6, 1);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/fixture/original/" + id(94), async (route) => {
      await gate;
      await route.fallback();
    });
    const cold = panel.locator(".photo-tile").nth(6);
    await cold.click();
    const saving = page.waitForEvent("download");
    try {
      await checkTileZoom(page, cold, true);
      await viewer.locator(".pending-poster").waitFor();
      await viewer.getByRole("button", { name: /скачать/ }).click();
      assert.equal(
        await viewer
          .getByRole("button", { name: /скачать/ })
          .getAttribute("aria-busy"),
        "true",
      );
    } finally {
      release();
    }
    await panel.locator(".photo-viewer[open] .photo-stage img").waitFor();
    const saved = await saving;
    assert.equal(saved.suggestedFilename(), photos[0].fileName);
    assert.match(await readFile(await saved.path(), "utf8"), /width="1920"/);
    await page.keyboard.press("Escape");
    await panel.locator(".photo-viewer[open]").waitFor({ state: "hidden" });
    await cold.locator("img").waitFor();
    await page.route("**/fixture/original/" + id(95), (route) => {
      calls.objects.original++;
      return route.fulfill({
        contentType: "video/mp4",
        body: Buffer.from(clip),
      });
    });
    const movie = panel.locator(".photo-tile").nth(7);
    await movie.click();
    await checkTileZoom(page, movie, true);
    await page.waitForFunction(
      () =>
        document.querySelector(".shared-content .video-player video")
          ?.currentTime > 0,
    );
    await viewer.getByRole("button", { name: "закрыть видео" }).click();
    await viewer.waitFor({ state: "detached" });
    await movie.locator("img").waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await warm.click();
    await viewer.locator(".photo-stage img").waitFor();
    assert.equal(
      await page.evaluate(() =>
        document.getAnimations().some((a) => a.id === "media-zoom"),
      ),
      false,
    );
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    await panel.getByRole("radio", { name: "файлы" }).check();
    await panel.getByText("отчёт.pdf").waitFor();
    await panel.getByRole("radio", { name: "ссылки" }).check();
    await panel.locator(".shared-link").nth(1).waitFor();
    if (process.argv[3])
      await page.screenshot({
        path: join(process.argv[3], "links-" + width + ".png"),
      });
    await panel.getByRole("radio", { name: "медиа" }).check();
    await panel.locator(".photo-tile").nth(6).waitFor();
    assert.deepEqual(calls.shared, [
      ["media", null],
      ["media", "next"],
      ["file", null],
      ["link", null],
    ]);
    assert.equal(calls.external, 0);
    assert.equal(calls.previews, 1);
    expectMedia(8, 6, 3);
    console.log("Галерея", calls.tickets, "пакетов", calls.batches);
    const cover = await readFile(
      new URL("../public/group-cover-fox.webp", import.meta.url),
      { encoding: "base64" },
    );
    await page.route("**/link-previews/request", (route) => {
      calls.previews++;
      if (calls.previews === 2)
        return route.fulfill({
          status: 503,
          json: { detail: "preview unavailable" },
        });
      return route.fulfill({
        json: {
          site: "example.org",
          title: "Зимний лес",
          description: "",
          cover,
        },
      });
    });
    await page.goto(origin + "app");
    await page.locator('.chat-item[data-dialog-id="' + dialog + '"]').click();
    const photo = page.getByRole("button", { name: "открыть фото публикации" });
    await page.getByText("предпросмотр недоступен").waitFor();
    assert.equal(await page.locator(".publication strong").count(), 0);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const full = page.getByRole("dialog", {
      name: "просмотр фото",
      exact: true,
    });
    await photo.click();
    await full.locator("img").evaluate((img) => img.decode());
    assert.equal(
      await full.locator("img").getAttribute("src"),
      "data:image/webp;base64," + cover,
    );
    assert.equal(await full.locator("video,iframe").count(), 0);
    assert.equal(
      await page.locator(".publication-copy").getAttribute("href"),
      links[0].url,
    );
    if (process.argv[3])
      await page.screenshot({
        path: join(process.argv[3], "photo-preview-" + width + ".png"),
      });
    await page.keyboard.press("Escape");
    await full.waitFor({ state: "hidden" });
    await photo.click();
    await full.getByRole("button", { name: "закрыть фото" }).click();
    await full.waitFor({ state: "hidden" });
    if (width < 600) {
      await photo.tap();
      await full.locator("img").waitFor();
      const input = await page.context().newCDPSession(page);
      for (const [type, y] of [
        ["touchStart", 350],
        ["touchMove", 430],
        ["touchMove", 530],
        ["touchEnd", 0],
      ]) {
        await input.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: y ? [{ x: 180, y }] : [],
        });
      }
      await input.detach();
      await full.waitFor({ state: "hidden" });
      await page.locator(".chat-summary").waitFor();
    }
    await page.locator(".photo-viewer").waitFor({ state: "detached" });
    assert.equal(calls.previews, 3);
    assert.equal(calls.external, 0);
    assert.equal(page.context().pages().length, 1);
    assert.deepEqual(errors, []);
    console.log(width, calls);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
