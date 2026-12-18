import { journalSocket } from "./journal-fixture.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { preview } from "vite";

// Только локальная сборка. Сессия, сообщения и байты вложений живут в памяти.
const server = await preview({
  configFile: false,
  build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = server.resolvedUrls.local[0];
const id = (n) => "01941000-0000-7000-8000-" + String(n).padStart(12, "0");
const user = id(1);
const dialog = id(2);
const date = new Date().toISOString();
const photos = new Map();
function makePhoto([width, height]) {
  const objectId = id(photos.size + 100);
  photos.set(objectId, { width, height });
  return {
    objectId,
    mediaType: "image/png",
    fileName: objectId + ".png",
    sizeBytes: 1200,
  };
}
function message(index, dimensions, text = null) {
  const attachments = dimensions.map(makePhoto);
  return {
    messageId: id(index + 10),
    clientMessageId: id(index + 40),
    senderId: user,
    dialogId: dialog,
    position: index,
    text,
    sentAt: date,
    isEdited: !!text,
    editedAt: text ? date : null,
    version: 1,
    deliveryStatus: "READ",
    attachments,
    attachmentIds: attachments.map((a) => a.objectId),
  };
}
const portrait = [900, 1200];
const tall = [720, 1280],
  wide = [1280, 720],
  square = [864, 864],
  panorama = [1280, 320];
const mixed = [tall, square, wide, panorama];
const messages = [
  message(1, [tall]),
  message(2, [square]),
  message(3, [wide]),
  message(4, [panorama]),
  message(5, [portrait]),
  message(6, [portrait], "утро"),
  message(7, [portrait], "длинная подпись\n" + "а".repeat(110)),
  message(8, [portrait, [1200, 900]]),
  message(9, Array(9).fill([800, 800])),
  message(10, [wide, wide]),
  message(11, [tall, portrait]),
  message(12, [tall, square, wide]),
  message(13, [wide, square, tall]),
  message(14, [...mixed.slice(0, 3), square]),
  message(15, Array(4).fill(square)),
  message(16, [tall, portrait, square, wide, [1200, 900]]),
  message(17, mixed),
  message(18, [...mixed, portrait, wide, square, square, square, [1200, 900]]),
  message(19, mixed, "панорама"),
];
const withOriginal = message(20, [tall, square, wide], "два фото и файл");
withOriginal.attachments[1].asFile = true;
const history = [...messages, withOriginal];
const card = {
  dialogId: dialog,
  kind: "SAVED",
  participantIds: [user],
  createdAt: date,
  lastPosition: history.length,
  lastMessage: history.at(-1),
};
const replies = {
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
  "/api/v1/settings/me": { user_id: user, theme: "system", version: 1 },
  "/api/v1/profiles/batch": [],
  "/api/v1/dialogues/": { items: [card], nextCursor: null },
  ["/api/v1/dialogues/" + dialog]: card,
  ["/api/v1/dialogues/" + dialog + "/messages"]: {
    items: [...history].reverse(),
    nextCursor: null,
  },
};

async function serve(route) {
  const url = new URL(route.request().url());
  if (url.origin !== new URL(origin).origin) return route.abort();
  const path = url.pathname;
  if (path.startsWith("/photo/")) {
    const key = path.split("/").at(-1);
    const clip = photos.get(key).clip;
    if (clip && !url.searchParams.has("poster")) {
      clip.reads++;
      return route.fulfill({ contentType: "video/mp4", body: clip.bytes });
    }
    const { width: w, height: h } = photos.get(key);
    if (clip) clip.posters++;
    const hue = (Number(key.slice(-3)) * 101) % 360;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
        <rect width="100%" height="100%" fill="hsl(${hue} 44% 42%)"/>
        <circle cx="50%" cy="50%" r="${Math.min(w, h) * 0.22}" fill="none" stroke="#fff" stroke-width="4"/>
      </svg>`,
    });
  }
  if (!path.startsWith("/api/")) return route.continue();
  if (path.endsWith("/download")) {
    const key = path.split("/").at(-2);
    const poster = url.searchParams.get("variant") === "preview";
    if (poster && photos.get(key).clip?.invalid)
      return route.fulfill({
        status: 422,
        json: { code: "variant_unavailable" },
      });
    return route.fulfill({
      json: {
        url: origin + "photo/" + key + (poster ? "?poster" : ""),
        expiresAt: date,
      },
    });
  }
  return route.fulfill({
    status: path in replies ? 200 : 404,
    json: replies[path] ?? { code: "not_found" },
  });
}

// Настоящие MP4 с движущейся меткой. Бинарные файлы в репозитории не нужны.
async function recordClip(page, dimensions) {
  const bytes = await page.evaluate(async ([width, height]) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const fill = ctx.createLinearGradient(0, 0, width, height);
    fill.addColorStop(0, "#253768");
    fill.addColorStop(1, "#9975cf");
    const stream = canvas.captureStream(12);
    // У ролика есть аудиодорожка, но звук на устройство не выводится.
    const audio = new AudioContext();
    const output = audio.createMediaStreamDestination();
    stream.addTrack(output.stream.getAudioTracks()[0]);
    const recorder = new MediaRecorder(stream, { mimeType: "video/mp4" });
    const data = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => resolve(event.data);
      recorder.onerror = reject;
    });
    recorder.start();
    for (let frame = 0; frame < 27; frame++) {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, width, height);
      ctx.beginPath();
      ctx.arc(width * (0.25 + frame / 54), height / 2, 60, 0, Math.PI * 2);
      ctx.fillStyle = "#ffca94";
      ctx.fill();
      await new Promise((resolve) => setTimeout(resolve, 85));
    }
    recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    await audio.close();
    return Array.from(new Uint8Array(await (await data).arrayBuffer()));
  }, dimensions);
  return Buffer.from(bytes);
}

// Проверяем границы самого кадра, включая обрезку в мозаике.
async function checkZoom(page, tile, opening, shot, expectOriginal) {
  const geometry = await page.waitForFunction(
    ({ tile, opening }) => {
      const animations = document
        .getAnimations()
        .filter((a) => a.id.startsWith("media-"));
      const zoom = animations.find((a) => a.id === "media-zoom");
      if (!zoom) return;
      const frame = zoom.effect.target;
      const duration = zoom.effect.getTiming().duration;
      for (const a of animations) a.pause();
      // Перед удалением окна не должно оставаться второго слоя затемнения.
      for (const a of animations) a.currentTime = opening ? 0 : duration * 0.99;
      const dialog = frame.closest("dialog");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      const alpha = (color) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[3] / 255;
      };
      const backdrop = alpha(
        getComputedStyle(dialog, "::backdrop").backgroundColor,
      );
      const scrim = alpha(getComputedStyle(dialog).backgroundColor);
      zoom.currentTime = opening ? 0 : duration;
      const mini = frame.getBoundingClientRect();
      const clip = getComputedStyle(frame).clipPath.split(" round")[0];
      const [top, left = top] = clip
        .slice("inset(".length)
        .split(" ")
        .map(parseFloat);
      const box = tile.getBoundingClientRect();
      zoom.currentTime = opening ? duration : 0;
      const full = frame.getBoundingClientRect();
      for (const a of animations) a.currentTime = duration * 0.25;
      return {
        dx: mini.left + mini.width / 2 - box.left - box.width / 2,
        dy: mini.top + mini.height / 2 - box.top - box.height / 2,
        dw: mini.width * (1 - (2 * left) / full.width) - box.width,
        dh: mini.height * (1 - (2 * top) / full.height) - box.height,
        distortion: mini.width - (mini.height * full.width) / full.height,
        dimmingPercent: 100 * (1 - (1 - backdrop) * (1 - scrim)),
        originalFrame: frame.classList.contains("full-photo"),
      };
    },
    { tile: await tile.elementHandle(), opening },
  );
  const { originalFrame, ...delta } = await geometry.jsonValue();
  assert.ok(
    Object.values(delta).every((v) => Math.abs(v) < 1),
    JSON.stringify(delta),
  );
  if (expectOriginal !== undefined) assert.equal(originalFrame, expectOriginal);
  if (await tile.locator("video").count()) {
    assert.ok(
      await page
        .locator(".video-player canvas")
        .evaluate(
          (el) =>
            el.width > 0 &&
            el.height > 0 &&
            el.getAnimations().some((a) => a.id === "media-preview"),
        ),
    );
  }
  if (shot && process.argv[3])
    await page.screenshot({ path: process.argv[3] + "/" + shot + ".png" });
  await page.evaluate(async () => {
    const animations = document
      .getAnimations()
      .filter((a) => a.id.startsWith("media-"));
    for (const a of animations) a.play();
    await Promise.allSettled(animations.map((a) => a.finished));
  });
}

async function checkPlayer(browser) {
  const page = await browser.newPage({
    viewport: { width: 1115, height: 847 },
    colorScheme: "dark",
    reducedMotion: "no-preference",
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(6000);
  await page.routeWebSocket(/.*/, (socket) => journalSocket(socket));
  await page.route("**/*", serve);
  await page.goto(origin + "app");
  await page.getByText("избранное", { exact: true }).first().click();
  const tile = page.locator(
    '.photo-tile[aria-label="открыть видео кадр-5.mp4"]',
  );
  await tile.locator(".video-time").waitFor();
  await tile.click();
  await checkZoom(page, tile, true, "video-opening");
  const viewer = page.getByRole("dialog");
  const frame = viewer.locator(".video-player");
  const player = frame.locator("video");
  await page.waitForFunction(
    () => document.querySelector(".video-player canvas")?.width === 0,
  );
  const button = (name) => viewer.getByRole("button", { name, exact: true });
  await button("пауза").click();
  await page.mouse.move(10, 100);
  await button("воспроизвести").waitFor();
  const size = await frame.boundingBox();
  assert.equal(size.width, 704);
  assert.equal(size.height, 396);
  await frame.focus();
  await page.keyboard.press("Home");
  if (process.argv[3]) {
    await player.evaluate(async (v) => {
      if (v.seeking)
        await new Promise((resolve) =>
          v.addEventListener("seeked", resolve, { once: true }),
        );
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a instanceof CSSTransition)
          .map((a) => a.finished),
      );
    });
    await page.screenshot({ path: process.argv[3] + "/telegram-player.png" });
    await frame.screenshot({ path: process.argv[3] + "/player-controls.png" });
  }
  await button("выключить звук").click();
  assert.ok(await player.evaluate((v) => v.muted));
  await button("включить звук").click();
  const volume = viewer.getByRole("slider", { name: "громкость" });
  await volume.click();
  assert.ok(
    await player.evaluate((v) => !v.muted && Math.abs(v.volume - 0.5) < 0.05),
  );
  await page.mouse.move(10, 100);
  const seek = viewer.getByRole("slider", { name: "перемотка" });
  await seek.click();
  assert.ok(
    await player.evaluate(
      (v) => v.paused && Math.abs(v.currentTime / v.duration - 0.5) < 0.05,
    ),
  );
  const rate = button("скорость воспроизведения");
  await rate.click();
  await page.keyboard.press("Escape");
  await viewer.locator(".video-rates").waitFor({ state: "detached" });
  await rate.click();
  await button("1.5x").click();
  assert.equal(await player.evaluate((v) => v.playbackRate), 1.5);
  await button("на весь экран").click();
  await button("выйти из полноэкранного режима").waitFor();
  assert.ok(await frame.evaluate((el) => document.fullscreenElement === el));
  await button("выйти из полноэкранного режима").click();
  await button("на весь экран").waitFor();
  const pip = button("картинка в картинке");
  if (await pip.count()) {
    await pip.click();
    await page.waitForFunction(
      () =>
        document.pictureInPictureElement ||
        document.querySelector(".player-notice"),
    );
    if (await player.evaluate((v) => document.pictureInPictureElement === v)) {
      await pip.click();
      await page.waitForFunction(() => !document.pictureInPictureElement);
      console.log("картинка в картинке: вход и выход OK");
    } else console.log("браузер не открыл окно, показано уведомление");
  }
  await rate.click();
  await button("0.5x").click();
  await frame.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await button("пауза").waitFor();
  const bar = await seek.boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 15, bar.y + bar.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.ok(
    await player.evaluate((v) => !v.paused && v.currentTime < v.duration / 4),
  );
  await page.mouse.move(10, 100);
  await viewer.locator(".video-player.idle").waitFor();
  await player.click();
  await button("воспроизвести").waitFor();
  await page.keyboard.press("Escape");
  await checkZoom(page, tile, false);
  await viewer.waitFor({ state: "hidden" });
  await page.close();
}

async function checkTouchPlayer(page, viewer) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  async function swipeLeft(el) {
    const box = await el.boundingBox();
    const y = box.y + box.height / 2;
    await touch("touchStart", [{ x: box.x + box.width * 0.8, y }]);
    for (let i = 7; i >= 2; i--)
      await touch("touchMove", [{ x: box.x + (box.width * i) / 10, y }]);
    await touch("touchEnd", []);
  }
  const player = viewer.locator("video");
  await viewer.getByRole("button", { name: "пауза", exact: true }).tap();
  await swipeLeft(viewer.locator(".video-seek"));
  assert.ok(
    await player.evaluate(
      (v) => v.paused && Math.abs(v.currentTime / v.duration - 0.2) < 0.06,
    ),
  );
  for (const [width, height] of [
    [320, 640],
    [844, 390],
    [640, 320],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const bounds = await viewer.locator(".video-toolbar").evaluate((el) => ({
      w: el.clientWidth,
      content: el.scrollWidth,
      bottom: el.getBoundingClientRect().bottom,
    }));
    if (process.argv[3])
      await page.screenshot({
        path: process.argv[3] + "/video-controls-" + width + ".png",
      });
    assert.ok(
      bounds.content <= bounds.w + 1 && bounds.bottom <= height,
      JSON.stringify({ width, ...bounds }),
    );
  }
  await swipeLeft(player);
  await page.locator(".photo-stage img").waitFor();
  await page.getByRole("button", { name: "предыдущее видео" }).tap();
  await player.waitFor();
  await cdp.detach();
}

async function checkPaste(browser, clip) {
  const page = await browser.newPage({
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(6000);
  const writes = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.routeWebSocket(/.*/, (socket) =>
    journalSocket(socket, async () => {
      await gate;
      return { cursor: "fresh", items: [], hasMore: false };
    }),
  );
  await page.route("**/*", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (
      path.endsWith("/sync") ||
      (request.method() !== "GET" && !path.endsWith("/profiles/batch"))
    )
      writes.push(path);
    return serve(route);
  });
  await page.goto(origin + "app");
  const note = page.locator(".chat-update-note");
  await note.waitFor();
  assert.match(await note.innerText(), /обновляем чаты/);
  assert.equal(await note.locator("button").count(), 0);
  if (process.argv[3])
    await page.screenshot({ path: process.argv[3] + "/updating.png" });
  release();
  await note.waitFor({ state: "detached" });
  await page.getByText("избранное", { exact: true }).first().click();
  const input = page.locator("#message-input");
  const modal = page.locator(".upload-confirmation[open]");
  const paste = (target, count, video) =>
    target.evaluate(
      async (el, { count, video }) => {
        const transfer = new DataTransfer();
        transfer.setData("text/plain", "текст из буфера");
        const canvas = document.createElement("canvas");
        canvas.getContext("2d").fillRect(0, 0, 100, 100);
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        for (let i = 0; i < count; i++)
          transfer.items.add(
            new File([png], "фото-" + i + ".png", { type: "image/png" }),
          );
        if (video)
          transfer.items.add(
            new File(
              [Uint8Array.from(atob(video), (c) => c.charCodeAt(0))],
              "ролик.mp4",
              { type: "video/mp4" },
            ),
          );
        return !el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: transfer,
            bubbles: true,
            cancelable: true,
          }),
        );
      },
      { count, video },
    );
  await input.fill("черновик");
  assert.equal(await paste(page.locator(".chat-search input"), 1), false);
  assert.equal(await paste(input, 0), false);
  assert.equal(await paste(input, 1), true);
  await modal.locator("img").waitFor();
  const caption = modal.locator("textarea");
  assert.equal(await caption.inputValue(), "черновик");
  await caption.fill("подпись");
  assert.equal(await paste(caption, 0, clip.toString("base64")), true);
  await modal.locator("video").waitFor();
  assert.equal(await caption.inputValue(), "подпись");
  assert.equal(await modal.locator("li").count(), 2);
  if (process.argv[3])
    await page.screenshot({ path: process.argv[3] + "/paste-preview.png" });
  await paste(caption, 9);
  await modal.getByText(/до 10 файлов/).waitFor();
  assert.equal(await modal.locator("li").count(), 2);
  await modal.getByRole("button", { name: "убрать фото-0.png" }).click();
  await paste(caption, 1);
  await modal.locator("img").waitFor();
  assert.equal(await modal.locator("li").count(), 2);
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  assert.equal(await input.inputValue(), "черновик");
  assert.deepEqual(writes, []);
  await page.close();
  console.log(
    "Индикатор, вставка фото и MP4, подпись, лимит и отмена без загрузки OK",
  );
}

async function checkVideos(browser) {
  const page = await browser.newPage({
    serviceWorkers: "block",
    hasTouch: true,
  });
  page.setDefaultTimeout(6000);
  const [horizontal, vertical] = await Promise.all([
    recordClip(page, [704, 396]),
    recordClip(page, [360, 640]),
  ]);
  await checkPaste(browser, horizontal);
  function clip(index, bytes, caption, album = false) {
    const item = message(index, album ? [wide, square] : [wide], caption);
    const file = item.attachments[0];
    Object.assign(file, {
      fileName: "кадр-" + index + ".mp4",
      mediaType: "video/mp4",
      sizeBytes: bytes.length,
    });
    Object.assign(photos.get(file.objectId), {
      clip: { bytes, reads: 0, posters: 0, invalid: index === 1 },
      width: bytes === vertical ? 360 : 704,
      height: bytes === vertical ? 640 : 396,
    });
    return item;
  }
  const invalid = clip(1, Buffer.from("invalid"));
  const original = clip(2, horizontal);
  original.attachments[0].asFile = true;
  const album = clip(3, vertical, "два кадра", true);
  const portrait = clip(4, vertical, "утро");
  const landscape = clip(5, horizontal);
  const samples = [landscape, portrait, album, original, invalid];
  replies["/api/v1/dialogues/" + dialog + "/messages"].items = samples;
  card.lastMessage = landscape;
  card.lastPosition = landscape.position;
  const row = (item) =>
    page.locator('[data-history-message="' + item.messageId + '"]');
  const reads = (item) => photos.get(item.attachmentIds[0]).clip.reads;
  await page.routeWebSocket(/.*/, (socket) => journalSocket(socket));
  await page.route("**/*", serve);
  await page.goto(origin + "app");
  await page.getByText("избранное", { exact: true }).first().click();
  const preview = row(landscape).locator(".video-preview");
  await preview.waitFor();
  await page.waitForFunction(
    (video) => !video.paused && video.currentTime > 0,
    await preview.elementHandle(),
  );
  assert.ok(
    await preview.evaluate(
      (v) => v.muted && v.loop && v.playsInline && !v.controls,
    ),
  );
  const timer = row(landscape).locator(".video-time");
  const initial = await timer.textContent();
  assert.match(initial, /^0:\d\d$/);
  await page.waitForFunction(
    ([el, first]) => el.textContent !== first,
    [await timer.elementHandle(), initial],
  );
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 640],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    for (const item of [portrait, landscape]) {
      const bubble = row(item).locator(".message-bubble");
      await bubble.scrollIntoViewIfNeeded();
      await bubble.locator(".video-time").waitFor();
      const size = await bubble.evaluate(async (el) => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const video = el.querySelector("video");
        const frame = video.getBoundingClientRect();
        const meta = el.querySelector(".message-meta").getBoundingClientRect();
        const timer = el.querySelector(".video-time").getBoundingClientRect();
        return {
          width: frame.width,
          height: frame.height,
          aligned:
            Math.abs(el.offsetWidth - frame.width) < 1 &&
            el.scrollWidth <= el.clientWidth,
          overlay:
            meta.bottom <= frame.bottom &&
            meta.right <= frame.right &&
            meta.top >= frame.top,
          timer:
            timer.left >= frame.left &&
            timer.top >= frame.top &&
            timer.right < frame.right,
        };
      });
      assert.ok(
        size.aligned && size.timer && size.width < width,
        JSON.stringify(size),
      );
      assert.equal(size.overlay, !item.text);
      assert.ok(
        Math.abs(
          size.width - size.height * (item === landscape ? 16 / 9 : 9 / 16),
        ) < 1,
        JSON.stringify(size),
      );
      if (process.argv[3] && [1440, 390].includes(width)) {
        await page.screenshot({
          path:
            process.argv[3] + "/video-" + width + "-" + item.position + ".png",
        });
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(reads(original), 0);
  await row(landscape).locator(".photo-tile").tap();
  const viewer = page.getByRole("dialog", { name: "просмотр видео" });
  const player = viewer.locator("video");
  await player.waitFor();
  await page.waitForFunction(
    () => document.querySelector(".photo-stage video")?.currentTime > 0.25,
  );
  assert.ok(
    await player.evaluate((v) => !v.muted && !v.controls && v.playsInline),
  );
  assert.ok(
    await page
      .locator(".video-preview")
      .evaluateAll((videos) => videos.every((v) => v.paused)),
  );
  if (process.argv[3])
    await page.screenshot({ path: process.argv[3] + "/video-player.png" });
  const download = page.waitForEvent("download");
  await viewer.getByRole("button", { name: /скачать/ }).click();
  const saved = await download;
  assert.equal(saved.suggestedFilename(), landscape.attachments[0].fileName);
  assert.deepEqual(await readFile(await saved.path()), horizontal);
  await page.keyboard.press("Escape");
  await player.waitFor({ state: "detached" });
  await page.waitForFunction((v) => !v.paused, await preview.elementHandle());
  assert.equal(reads(landscape), 1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await row(landscape).locator(".video-play").waitFor();
  assert.ok(await preview.evaluate((v) => v.paused));
  await page.setViewportSize({ width: 1440, height: 900 });
  await row(portrait).locator(".photo-tile").click();
  await player.waitFor();
  await page.waitForFunction(
    () => document.querySelector(".photo-stage video")?.videoHeight > 0,
  );
  const bounds = await player.boundingBox();
  assert.equal(
    await page.evaluate(() =>
      document.getAnimations().some((a) => a.id === "media-zoom"),
    ),
    false,
  );
  assert.ok(
    Math.abs(bounds.width - (bounds.height * 9) / 16) < 1,
    JSON.stringify(bounds),
  );
  if (process.argv[3])
    await page.screenshot({
      path: process.argv[3] + "/video-portrait-player.png",
    });
  await viewer.getByRole("button", { name: "закрыть видео" }).click();
  await player.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 390, height: 844 });
  await row(album).scrollIntoViewIfNeeded();
  assert.equal(await row(album).locator(".photo-album").count(), 1);
  await row(album).locator(".video-time").waitFor();
  await row(album).locator(".photo-tile").first().click();
  await checkTouchPlayer(page, viewer);
  await viewer.getByRole("button", { name: "следующее фото" }).click();
  await page.locator(".photo-stage img").waitFor();
  assert.equal(await page.locator(".photo-stage video").count(), 0);
  await page.keyboard.press("Escape");
  await page.locator(".photo-viewer[open]").waitFor({ state: "hidden" });
  await row(invalid).scrollIntoViewIfNeeded();
  await row(invalid).getByText("открыть оригинал").click();
  await viewer
    .getByRole("button", { name: "скачать видео", exact: true })
    .waitFor();
  await viewer.getByRole("button", { name: "закрыть видео" }).click();
  await viewer.waitFor({ state: "detached" });
  assert.equal(reads(invalid), 1);
  await preview.waitFor({ state: "detached" });
  assert.equal(await row(original).locator(".message-attachment").count(), 1);
  assert.equal(reads(original), 0);
  await page.close();

  const saver = await browser.newPage({ serviceWorkers: "block" });
  saver.setDefaultTimeout(6000);
  await saver.addInitScript(() => {
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
    });
  });
  const before = reads(landscape);
  await saver.routeWebSocket(/.*/, (socket) => journalSocket(socket));
  await saver.route("**/*", serve);
  await saver.goto(origin + "app");
  await saver.getByText("избранное", { exact: true }).first().click();
  const manual = saver.getByRole("button", {
    name: "открыть видео кадр-5.mp4",
  });
  await manual.waitFor();
  assert.equal(await saver.locator(".video-preview").count(), 0);
  await manual.click();
  await saver.locator(".photo-stage video").waitFor();
  assert.equal(reads(landscape), before + 1);
  await saver.close();
  await checkPlayer(browser);
  console.log(
    "MP4: пропорции, таймер, автозапуск, просмотр, скачивание, смешанный альбом и резервное отображение OK",
  );
}

let browser;
try {
  browser = await chromium.launch({
    channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
  });
  const page = await browser.newPage({
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(6000);
  await page.routeWebSocket(/.*/, (socket) => journalSocket(socket));
  await page.route("**/*", serve);
  await page.goto(origin + "app");
  await page.getByText("избранное", { exact: true }).first().click();
  const bubbles = page.locator(".album-bubble");
  await bubbles.last().waitFor();
  assert.equal(await bubbles.count(), messages.length);
  const mixedBubble = page.locator(".message-bubble:has(.message-attachment)");
  assert.equal(await mixedBubble.locator(".photo-album.single").count(), 2);
  assert.equal(
    await mixedBubble
      .locator(".message-attachment .attachment-name")
      .textContent(),
    withOriginal.attachments[1].fileName,
  );
  await mixedBubble.locator(".photo-tile img").last().waitFor();
  await page.waitForFunction(() => {
    const viewport = document.querySelector(".conversation-messages");
    return (
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 2
    );
  });
  for (const [width, height] of [
    [1920, 1080],
    [390, 844],
    [320, 640],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    const sizes = [];
    for (const [index, item] of messages.entries()) {
      const bubble = bubbles.nth(index);
      await bubble.scrollIntoViewIfNeeded();
      await bubble
        .locator(".photo-tile img")
        .nth(item.attachments.length - 1)
        .waitFor();
      const bounds = await bubble.evaluate(async (el) => {
        const images = [...el.querySelectorAll(".photo-tile img")];
        await Promise.all(images.map((img) => img.decode()));
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const box = el.getBoundingClientRect();
        const rect = (selector) =>
          el.querySelector(selector)?.getBoundingClientRect();
        const photo = rect(".photo-album"),
          meta = rect(".message-meta");
        const tiles = images.map((img) => img.getBoundingClientRect());
        const lines = [...new Set(tiles.map((r) => r.top))];
        return {
          width: photo.width,
          height: photo.height,
          bubbleWidth: box.width,
          below: meta.top >= photo.bottom,
          inside: meta.right <= box.right + 1 && meta.bottom <= box.bottom + 1,
          footer: box.bottom - photo.bottom,
          overflow: el.scrollWidth - el.clientWidth,
          rows: lines.map((y) => tiles.filter((t) => t.top === y).length),
          ratios: tiles.map((r) => r.width / r.height),
          first: [tiles[0].width / photo.width, tiles[0].height / photo.height],
          gaps: tiles.flatMap((tile, i) =>
            tiles
              .slice(i + 1)
              .map((next) =>
                Math.max(next.left - tile.right, next.top - tile.bottom),
              ),
          ),
        };
      });
      const { width: w, height: h } = bounds;
      if (
        process.argv[3] &&
        [1920, 390].includes(width) &&
        [5, 6, 12, 13, 14, 16, 17, 18, 19].includes(item.position)
      ) {
        await bubble.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await bubble.screenshot({
          path:
            process.argv[3] + "/photo-" + width + "-" + item.position + ".png",
        });
      }
      sizes.push(Math.round(w) + "×" + Math.round(h));
      assert.ok(
        Math.abs(w - bounds.bubbleWidth) < 1 && w < width && !bounds.overflow,
        "ширина сообщения " + JSON.stringify(bounds),
      );
      assert.ok(
        bounds.inside && bounds.below === !!item.text,
        "положение времени " + JSON.stringify(bounds),
      );
      if (item.attachments.length === 1) {
        const original = photos.get(item.attachmentIds[0]);
        assert.ok(
          Math.abs(w - (h * original.width) / original.height) < 1,
          "искажение или поля " + sizes.at(-1),
        );
      }
      if (index === 5) {
        assert.equal(sizes[4], sizes[5]);
        assert.ok(
          bounds.footer < 42,
          "короткая подпись и время должны быть на одной строке",
        );
      }
      if (index === 6) assert.equal(sizes[4], sizes[6]);
      if (item.position === 19) assert.equal(sizes[16], sizes[18]);
      if (item.position === 16) {
        assert.ok(Math.abs(bounds.first[0] - 0.5) < 0.01);
        assert.ok(Math.abs(w / h - 1.345) < 0.01);
      }
      if (index === 7)
        assert.ok(
          Math.abs(bounds.ratios[0] - 0.75) < 0.025 &&
            Math.abs(bounds.ratios[1] - 4 / 3) < 0.025,
        );
      if (item.attachments.length > 1) {
        assert.ok(
          Math.abs(Math.min(...bounds.gaps) - 2) < 0.1,
          "зазор между фото " + JSON.stringify(bounds),
        );
      }
      const rows = {
        9: [3, 3, 3],
        10: [1, 1],
        11: [2],
        12: [2, 1],
        13: [1, 2],
        14: [2, 1, 1],
        15: [2, 1, 1],
        16: [2, 3],
        17: [1, 3],
        18: [2, 2, 3, 3],
        19: [1, 3],
      };
      if (rows[item.position])
        assert.deepEqual(bounds.rows, rows[item.position]);
      if ([12, 14, 15].includes(item.position))
        assert.equal(bounds.first[1], 1);
      if ([10, 13, 17].includes(item.position))
        assert.equal(bounds.first[0], 1);
    }
    if (width === 1920)
      assert.deepEqual(sizes.slice(0, 5), [
        "243×432",
        "432×432",
        "700×394",
        "700×175",
        "324×432",
      ]);
    console.log(width + "×" + height, sizes.join(" "));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const last = bubbles.last();
  await last.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await last.locator(".photo-tile").nth(2).click();
  const viewer = last.getByRole("dialog");
  await viewer.waitFor();
  const frame = viewer.locator(".photo-stage img:not(.pending-poster)");
  const album = messages.at(-1);
  assert.equal(await frame.getAttribute("alt"), album.attachments[2].fileName);
  await viewer.getByRole("button", { name: "следующее фото" }).click();
  await viewer
    .locator(
      '.photo-stage img:not(.pending-poster)[alt="' +
        album.attachments[3].fileName +
        '"]',
    )
    .waitFor();
  assert.equal(await frame.getAttribute("alt"), album.attachments[3].fileName);
  assert.equal(
    await frame.evaluate((img) => getComputedStyle(img).objectFit),
    "contain",
  );
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  await page.emulateMedia({
    colorScheme: "dark",
    reducedMotion: "no-preference",
  });
  await page.locator('.messenger[data-theme="dark"]').waitFor();
  const tiles = last.locator(".photo-tile");
  // Третий кадр был открыт выше: повторное открытие должно анимировать оригинал.
  await tiles.nth(2).click();
  await checkZoom(page, tiles.nth(2), true, undefined, true);
  await page.keyboard.press("Escape");
  await checkZoom(page, tiles.nth(2), false);
  await viewer.waitFor({ state: "hidden" });
  await tiles.nth(1).click();
  await checkZoom(page, tiles.nth(1), true, "photo-opening");
  await viewer.getByRole("button", { name: "следующее фото" }).click();
  await frame.evaluate((img) => img.decode());
  await page.keyboard.press("Escape");
  await checkZoom(page, tiles.nth(2), false);
  await viewer.waitFor({ state: "hidden" });
  await tiles.first().click();
  await page.waitForFunction(() =>
    document.getAnimations().some((a) => a.id === "media-zoom"),
  );
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() =>
      document.getAnimations().some((a) => a.id === "media-zoom"),
    ),
    false,
  );
  // После перезагрузки оригинал читается из IndexedDB, без сетевого запроса.
  const cachedPhoto = album.attachments[2];
  let repeatedDownloads = 0;
  await page.route(
    (url) =>
      url.pathname === "/photo/" + cachedPhoto.objectId &&
      !url.searchParams.has("poster"),
    (route) => {
      repeatedDownloads++;
      return route.fallback();
    },
  );
  await page.reload();
  await page.getByText("избранное", { exact: true }).first().click();
  const cachedTile = page.getByRole("button", {
    name: "открыть фото " + cachedPhoto.fileName,
    exact: true,
  });
  await cachedTile.scrollIntoViewIfNeeded();
  await cachedTile.locator("img").waitFor();
  await cachedTile.click();
  await checkZoom(page, cachedTile, true, undefined, true);
  assert.equal(repeatedDownloads, 0);
  await page.keyboard.press("Escape");
  await page.locator(".photo-viewer[open]").waitFor({ state: "hidden" });
  await page.close();
  await checkVideos(browser);
} finally {
  await browser?.close();
  await server.close();
}
