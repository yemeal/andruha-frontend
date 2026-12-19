import assert from "node:assert/strict";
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
const microPreview =
  "UklGRkoAAABXRUJQVlA4ID4AAABwAwCdASogABUAPvV0slMqpqSiqAgBUB6JZQDDnoACyJtKNYAA/uSI//yDHbz288Af8kd6RlL/9AAIFHTgAA==";
const attachments = [1, 2, 3].map((n) => ({
  objectId: id(10 + n),
  fileName: `фото-${n}.jpg`,
  mediaType: "image/jpeg",
  sizeBytes: 1500,
  microPreview,
}));
const message = {
  messageId: id(20),
  clientMessageId: id(21),
  dialogId: dialog,
  senderId: peer,
  position: 1,
  text: "фотографии",
  sentAt: date,
  isEdited: false,
  editedAt: null,
  version: 1,
  deliveryStatus: "READ",
  attachmentIds: attachments.map((a) => a.objectId),
  attachments,
};
const person = {
  user_id: peer,
  display_name: "Миша",
  username: "misha",
  status: "ACTIVE",
  version: 1,
};
const card = {
  dialogId: dialog,
  kind: "DIRECT",
  participantIds: [user, peer],
  createdAt: date,
  lastPosition: 1,
  lastMessage: message,
};
const path = "/api/v1/dialogues/" + dialog;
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
  "/api/v1/dialogues/": { items: [card], nextCursor: null },
  [path]: card,
  [path + "/messages"]: { items: [message], nextCursor: null },
  [path + "/shared"]: {
    items: attachments.map((attachment, ordinal) => ({
      messageId: message.messageId,
      position: 1,
      version: 1,
      sentAt: date,
      senderId: peer,
      ordinal,
      kind: "media",
      attachment,
      objectId: attachment.objectId,
      url: null,
    })),
    nextCursor: null,
  },
};

let browser;
try {
  browser = await chromium.launch();
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      isMobile: width < 600,
      hasTouch: width < 600,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(8000);
    const tickets = { thumbnail: 0, preview: 0, original: 0 };
    const bytes = { ...tickets };
    let releasePreview, releaseThumbnail, releaseOriginal;
    const previewGate = new Promise((resolve) => {
      releasePreview = resolve;
    });
    const thumbnailGate = new Promise((resolve) => {
      releaseThumbnail = resolve;
    });
    const originalGate = new Promise((resolve) => {
      releaseOriginal = resolve;
    });
    await page.routeWebSocket(/.*/, (socket) => journalSocket(socket));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(origin).origin) return route.abort();
      if (url.pathname.startsWith("/fixture/")) {
        const variant = url.pathname.split("/")[2];
        bytes[variant]++;
        await (variant === "thumbnail"
          ? thumbnailGate
          : variant === "preview"
            ? previewGate
            : originalGate);
        const size = { thumbnail: 320, preview: 960, original: 1920 }[variant];
        return route.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${Math.round(size * 0.667)}"><rect width="100%" height="100%" fill="orange"/></svg>`,
        });
      }
      if (url.pathname === path + "/attachments/thumbnails") {
        const requested = route.request().postDataJSON();
        tickets.thumbnail += requested.length;
        return route.fulfill({
          json: requested.map(({ objectId }) => ({
            url: origin + "fixture/thumbnail/" + objectId,
            expiresAt: date,
          })),
        });
      }
      if (url.pathname.endsWith("/download")) {
        const variant = url.searchParams.get("variant") || "original";
        tickets[variant]++;
        return route.fulfill({
          json: {
            url:
              origin +
              "fixture/" +
              variant +
              "/" +
              url.pathname.split("/").at(-2),
            expiresAt: date,
          },
        });
      }
      if (
        url.pathname === path + "/shared" &&
        url.searchParams.get("type") !== "media"
      )
        return route.fulfill({ json: { items: [], nextCursor: null } });
      if (!url.pathname.startsWith("/api/")) return route.continue();
      return route.fulfill({
        status: url.pathname in data ? 200 : 404,
        json: data[url.pathname] ?? { code: "not_found" },
      });
    });
    try {
      await page.goto(origin + "app");
      const row = page.locator(`.chat-item[data-dialog-id="${dialog}"]`);
      const miniatures = row.locator(".chat-item-media img");
      await miniatures.nth(1).waitFor();
      assert.equal(await miniatures.count(), 2);
      await miniatures.evaluateAll((images) =>
        Promise.all(images.map((image) => image.decode())),
      );
      assert.deepEqual(tickets, { thumbnail: 0, preview: 0, original: 0 });
      assert.deepEqual(bytes, tickets);
      await row.click();
      const fallback = page.locator(".photo-album .micro-preview");
      await fallback.nth(2).waitFor();
      assert.equal(await fallback.count(), 3);
      releasePreview();
      await page
        .locator(".photo-album .photo-tile img:not(.micro-preview)")
        .nth(2)
        .waitFor();
      await fallback.first().waitFor({ state: "detached" });
      await page.locator(".chat-summary").click();
      const gallery = page.locator(".shared-content");
      await gallery.locator(".micro-preview").nth(2).waitFor();
      assert.equal(await gallery.locator(".micro-preview").count(), 3);
      assert.equal(tickets.original, 0);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await gallery.locator(".photo-tile").first().click();
      const viewer = gallery.locator(".photo-viewer[open]");
      const animatedFrame = await page.waitForFunction(() => {
        const animations = document
          .getAnimations()
          .filter((a) => a.id.startsWith("media-"));
        const zoom = animations.find((a) => a.id === "media-zoom");
        if (!zoom) return;
        for (const animation of animations) animation.pause();
        return zoom.effect.target;
      });
      assert.match(
        await animatedFrame.evaluate((el) => el.getAttribute("src")),
        /^data:image\/webp;base64,/,
      );
      releaseThumbnail();
      await gallery
        .locator(".photo-tile img:not(.micro-preview)")
        .nth(2)
        .waitFor();
      await gallery
        .locator(".micro-preview")
        .first()
        .waitFor({ state: "detached" });
      // Замена миниатюры в галерее не должна менять кадр, участвующий в анимации.
      assert.ok(
        await animatedFrame.evaluate(
          (el) => el.isConnected && el.classList.contains("pending-poster"),
        ),
      );
      await page.evaluate(() => {
        for (const animation of document.getAnimations())
          if (animation.id.startsWith("media-")) animation.play();
      });
      await viewer.locator('.pending-poster[src^="blob:"]').waitFor();
      releaseOriginal();
      await viewer.locator(".full-photo").waitFor();
      await viewer.getByRole("button", { name: "закрыть фото" }).click();
      await viewer.waitFor({ state: "detached" });
      assert.deepEqual(tickets, { thumbnail: 3, preview: 3, original: 1 });
      assert.deepEqual(bytes, tickets);
      console.log(
        "PASS",
        width,
        "inline micro preview in chat list, history and gallery",
        tickets,
      );
    } finally {
      releasePreview();
      releaseThumbnail();
      releaseOriginal();
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
