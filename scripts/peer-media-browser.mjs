import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = process.argv[2] ?? "http://127.0.0.1:5175";
const id = (number) =>
  "01941000-0000-7000-8000-" + String(number).padStart(12, "0");
const date = "2026-12-07T04:05:00Z";
const self = id(1);
const firstPeer = id(2);
const secondPeer = id(3);
const firstDialog = id(4);
const secondDialog = id(5);
const profile = (userId, name) => ({
  user_id: userId,
  display_name: name,
  username: "test_" + userId.slice(-2),
  bio: null,
  avatar_key: null,
  is_verified: false,
  status: "ACTIVE",
  version: 1,
});
const profiles = [
  profile(self, "мой профиль"),
  profile(firstPeer, "первый собеседник"),
  profile(secondPeer, "второй собеседник"),
];
const dialog = (dialogId, peerId) => ({
  dialogId,
  participantIds: peerId ? [self, peerId] : [self],
  kind: peerId ? "DIRECT" : "SAVED",
  createdAt: date,
  lastPosition: 0,
  lastMessage: null,
});
const dialogs = [
  dialog(id(6)),
  dialog(firstDialog, firstPeer),
  dialog(secondDialog, secondPeer),
];
function media(number, kind = "media", name = `фото-${number}.png`) {
  const objectId = id(1000 + number);
  return {
    messageId: id(2000 + number),
    position: 100 - number,
    version: 1,
    senderId: firstPeer,
    sentAt: date,
    kind,
    ordinal: 0,
    objectId,
    attachment: {
      objectId,
      fileName: name,
      mediaType: kind === "file" ? "application/pdf" : "image/png",
      sizeBytes: 1200,
      sha256Base64: "AAAA",
      asFile: kind === "file",
    },
    url: null,
  };
}
const firstPage = Array.from({ length: 15 }, (_, index) => media(index + 1));
const secondPage = [media(16), media(17), media(18)];
const file = media(19, "file", "документ.pdf");
const link = {
  ...media(20, "link"),
  objectId: null,
  attachment: null,
  url: "https://example.test/peer",
};
const pageResult = (items, nextCursor = null) => ({ items, nextCursor });

async function swipe(locator, startX, endX) {
  await locator.evaluate(
    (element, [from, to]) => {
      const rect = element.getBoundingClientRect();
      function dispatch(type, x) {
        const point = {
          identifier: 1,
          target: element,
          clientX: x,
          clientY: rect.y + rect.height / 2,
        };
        const init = { bubbles: true, cancelable: type === "touchend" };
        const lists = (touch) => ({
          touches: type === "touchstart" ? [touch] : [],
          changedTouches: [touch],
        });
        // В WebKit Touch не поддерживает вызов через new.
        let event;
        try {
          event = new TouchEvent(type, { ...init, ...lists(new Touch(point)) });
        } catch {
          event = Object.assign(new Event(type, init), lists(point));
        }
        element.dispatchEvent(event);
      }
      dispatch("touchstart", from);
      dispatch("touchend", to);
    },
    [startX, endX],
  );
}

const browser =
  process.env.PROFILE_ENGINE === "webkit"
    ? await webkit.launch()
    : await chromium.launch({
        channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
      });
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    const pages = [];
    let secondRequest = 0;
    await context.routeWebSocket(/\/ws(?:[/?]|$)/, journalSocket);
    await context.route("**/peer-test-file/**", (route) =>
      route.fulfill({
        contentType: "application/pdf",
        body: "%PDF-1.4\n%%EOF",
      }),
    );
    await context.route("**/api/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (path.endsWith("/shared")) {
        const dialogId = path.split("/").at(-2);
        const kind = url.searchParams.get("type");
        const cursor = url.searchParams.get("cursor");
        pages.push([dialogId, kind, cursor]);
        if (dialogId === secondDialog) {
          secondRequest++;
          if (secondRequest === 1)
            return route.fulfill({ status: 403, json: { code: "forbidden" } });
          await new Promise((resolve) => setTimeout(resolve, 600));
          try {
            return await route.fulfill({
              json: pageResult([media(21, "media", "другое-фото.png")]),
            });
          } catch {
            // Диалог уже закрыт и запроса больше нет.
            return;
          }
        }
        const items =
          kind === "file"
            ? pageResult([file])
            : kind === "link"
              ? pageResult([link])
              : cursor
                ? pageResult(secondPage)
                : pageResult(firstPage, "next-page");
        return route.fulfill({ json: items });
      }
      if (path.endsWith("/attachments/thumbnails")) {
        return route.fulfill({
          json: request.postDataJSON().map(({ objectId }) => ({
            url: `${origin}/art/fox-icon.png?thumbnail=${objectId}`,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          })),
        });
      }
      if (path.includes("/attachments/") && path.endsWith("/download")) {
        const objectId = path.split("/").at(-2);
        return route.fulfill({
          json: {
            url:
              objectId === file.objectId
                ? `${origin}/peer-test-file/${objectId}`
                : `${origin}/art/fox-icon.png?original=${objectId}`,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        });
      }
      const data = {
        "/api/v1/auth/me": {
          id: self,
          email: "sample@example.org",
          createdAt: date,
          role: "USER",
        },
        "/api/v1/profiles/me": profiles[0],
        "/api/v1/profiles/batch": profiles,
        "/api/v1/settings/me": {
          user_id: self,
          theme: "dark",
          version: 1,
          privacy: {
            who_can_find_by_username: "ALL",
            who_can_see_avatar: "ALL",
            who_can_see_bio: "ALL",
          },
        },
        "/api/v1/dialogues/": pageResult(dialogs),
        ...Object.fromEntries(
          profiles.map((entry) => [`/api/v1/profiles/${entry.user_id}`, entry]),
        ),
        ...Object.fromEntries(
          dialogs.flatMap((entry) => [
            [`/api/v1/dialogues/${entry.dialogId}`, entry],
            [`/api/v1/dialogues/${entry.dialogId}/messages`, pageResult([])],
          ]),
        ),
      };
      return route.fulfill({
        status: path in data ? 200 : 404,
        json: data[path] ?? { code: "not_found" },
      });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/app");
    const openPeer = async (target) => {
      await page.locator(`[data-dialog-id="${target}"]`).click();
      await page.locator(".chat-summary").click();
      await page.locator(".peer-pane .peer-shared").waitFor();
    };
    await openPeer(firstDialog);
    const first = page.getByRole("button", {
      name: "открыть фото фото-1.png",
      exact: true,
    });
    if (mobile) await first.tap();
    else await first.click();
    const viewer = page.getByRole("dialog", {
      name: "просмотр фото",
      exact: true,
    });
    const caption = viewer.locator(".photo-info strong");
    const count = viewer.locator(".peer-view-nav span");
    const next = viewer.getByRole("button", { name: "следующее фото" });
    const waitFrame = async (number) => {
      await caption.filter({ hasText: `фото-${number}.png` }).waitFor();
      await viewer.locator(".photo-stage img:not(.pending-poster)").waitFor();
      assert.match(await count.innerText(), new RegExp(`^${number} / `));
    };
    await waitFrame(1);
    await next.click();
    await waitFrame(2);
    if (mobile) await swipe(viewer.locator(".photo-stage"), 280, 100);
    else await next.press("ArrowRight");
    await waitFrame(3);
    // Эта плитка ещё не создана виртуализатором в начале списка.
    for (let number = 4; number <= 18; number++) {
      await next.click();
      await waitFrame(number);
    }
    assert.ok(pages.some((entry) => entry[2] === "next-page"));
    await next.click();
    await waitFrame(1);
    await viewer.getByRole("button", { name: "предыдущее фото" }).click();
    await waitFrame(18);
    const close = viewer.getByRole("button", { name: "закрыть фото" });
    assert.equal(
      await close.evaluate((el) => getComputedStyle(el).outlineStyle),
      "none",
    );
    if (mobile) await close.tap();
    else await close.click();
    await viewer.waitFor({ state: "detached" });
    await page.waitForFunction(
      (key) => document.activeElement?.dataset.sharedItem === key,
      `${secondPage[2].messageId}/0`,
      { timeout: 3000 },
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.dataset.sharedItem),
      `${secondPage[2].messageId}/0`,
    );
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.activeElement).outlineStyle,
      ),
      "none",
    );
    assert.ok(await page.locator(".shared-content.tabs-pinned").count());
    if (mobile) await swipe(page.locator(".shared-menu"), 280, 100);
    else await page.getByRole("radio", { name: "файлы" }).click();
    const downloadButton = page.getByRole("button", {
      name: "скачать: документ.pdf",
    });
    await downloadButton.waitFor();
    const listGeometry = await page
      .locator(".shared-grid.file.peer-list")
      .evaluate((list) => {
        const bounds = list.getBoundingClientRect();
        const row = list.querySelector(".shared-row").getBoundingClientRect();
        const button = list
          .querySelector(".message-attachment-action")
          .getBoundingClientRect();
        return {
          inset: row.x - bounds.x,
          rowHeight: row.height,
          rowWidth: row.width,
          buttonWidth: button.width,
        };
      });
    assert.ok(Math.abs(listGeometry.inset - 5) < 1);
    assert.ok(Math.abs(listGeometry.rowHeight - 61) < 1);
    assert.ok(Math.abs(listGeometry.rowWidth - listGeometry.buttonWidth) < 3);
    const downloaded = page.waitForEvent("download");
    await downloadButton.click({ position: { x: 10, y: 30 } });
    assert.equal((await downloaded).suggestedFilename(), "документ.pdf");
    await page.getByRole("radio", { name: "ссылки" }).click();
    assert.equal(
      await page.locator(".shared-link").getAttribute("href"),
      link.url,
    );
    assert.equal(
      await page
        .locator(".shared-grid.link.peer-list .shared-link time")
        .count(),
      0,
    );
    assert.equal(
      await page.locator(".shared-link").getAttribute("title"),
      link.url,
    );
    if (!mobile) {
      await page.locator(".peer-close").click();
      await page.locator(".peer-pane").waitFor({ state: "detached" });
      await openPeer(secondDialog);
      await page
        .locator(".peer-shared .shared-status")
        .filter({ hasText: "материалы чата недоступны" })
        .waitFor();
      await page
        .locator(".peer-shared")
        .getByRole("button", { name: "повторить" })
        .click();
      await page.locator(".peer-close").click();
      await page.locator(".peer-pane").waitFor({ state: "detached" });
      await openPeer(firstDialog);
      await first.waitFor();
      await page.waitForTimeout(700);
      assert.equal(
        await page
          .getByRole("button", { name: "открыть фото другое-фото.png" })
          .count(),
        0,
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      `PASS ${mobile ? "mobile" : "desktop"} peer media navigation and shared items`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
