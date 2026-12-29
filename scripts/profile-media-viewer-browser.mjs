import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = process.argv[2] ?? "http://127.0.0.1:5175";
const userId = "01941000-0000-7000-8000-000000000001";
const peerId = "01941000-0000-7000-8000-000000000005";
const directId = "01941000-0000-7000-8000-000000000006";
const now = "2026-12-07T04:05:00Z";
const avatar = "01941000-0000-7000-8000-000000000004";
const peerBanner = "01941000-0000-7000-8000-000000000007";
const profile = {
  user_id: userId,
  display_name: "Владелец фото",
  username: "profile_test",
  avatar_key: avatar,
  status: "ACTIVE",
  version: 1,
};
const settings = {
  user_id: userId,
  theme: "dark",
  chat_background: "auto",
  version: 1,
  privacy: {
    who_can_see_avatar: "ALL",
    who_can_see_bio: "ALL",
    who_can_find_by_username: "ALL",
  },
};
const saved = {
  dialogId: "01941000-0000-7000-8000-000000000002",
  kind: "SAVED",
  participantIds: [userId],
  createdAt: now,
  lastPosition: 0,
  lastMessage: null,
};
const direct = {
  ...saved,
  dialogId: directId,
  kind: "DIRECT",
  participantIds: [userId, peerId],
};
const peer = {
  ...profile,
  user_id: peerId,
  username: "peer_test",
  display_name: "Собеседник",
  banner: { kind: "file", object_id: peerBanner },
};
const engine = process.env.PROFILE_ENGINE === "webkit" ? webkit : chromium;
const browser = await engine.launch(
  engine === chromium
    ? { channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome" }
    : {},
);

try {
  for (const mobile of [false, true]) {
    let remoteAvatarVisible = true;
    let peerTickets = 0;
    let peerFiles = 0;
    let peerTicketStatus = 200;
    let peerBannerTickets = 0;
    let peerBannerFiles = 0;
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: "dark",
      reducedMotion: "no-preference",
    });
    await context.routeWebSocket(/\/ws(?:[/?]|$)/, (ws) => journalSocket(ws));
    // Сбой именно при скачивании файла, уже после успешной проверки прав.
    await context.route(/\/art\/fox-front\.webp\?banner$/, (route) => {
      if (++peerBannerFiles === 1) return route.fulfill({ status: 503 });
      return route.continue();
    });
    await context.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const peerTicket = path === `/api/v1/profiles/${peerId}/avatar/download`;
      const bannerTicket =
        path === `/api/v1/profiles/${peerId}/banner/download`;
      if (bannerTicket) peerBannerTickets++;
      if (peerTicket) {
        peerTickets++;
        const status = peerTicketStatus;
        if (status === 0) return route.abort("internetdisconnected");
        if (status === 503) peerTicketStatus = 200;
        if (status !== 200) return route.fulfill({ status, json: {} });
      }
      const visiblePeer = {
        ...peer,
        avatar_key: remoteAvatarVisible ? avatar : null,
      };
      const ticket = {
        url: `${origin}/art/fox-front.webp${peerTicket ? "?peer" : bannerTicket ? "?banner" : ""}`,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
      const data = {
        "/api/v1/auth/me": {
          id: userId,
          email: "sample@example.org",
          role: "USER",
          createdAt: now,
        },
        "/api/v1/profiles/me": profile,
        "/api/v1/settings/me": settings,
        "/api/v1/profiles/batch": [profile, visiblePeer],
        [`/api/v1/profiles/${peerId}`]: visiblePeer,
        "/api/v1/dialogues/": { items: [saved, direct], nextCursor: null },
        [`/api/v1/dialogues/${directId}`]: direct,
        [`/api/v1/dialogues/${directId}/messages`]: {
          items: [],
          nextCursor: null,
        },
        [`/api/v1/dialogues/${directId}/shared`]: {
          items: [],
          nextCursor: null,
        },
        [`/api/v1/profiles/${userId}/avatar/download`]: ticket,
        [`/api/v1/profiles/${peerId}/banner/download`]: ticket,
        ...(remoteAvatarVisible && {
          [`/api/v1/profiles/${peerId}/avatar/download`]: ticket,
        }),
      };
      return route.fulfill({
        status: path in data ? 200 : 404,
        json: data[path] ?? { code: "not_found" },
      });
    });
    const page = await context.newPage();
    page.on("request", (request) => {
      if (request.url().endsWith("fox-front.webp?peer")) peerFiles++;
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.photoMotions = [];
      window.photoOrigin = null;
      document.addEventListener(
        "click",
        (event) => {
          const origin = event.target.closest(
            "button.portrait-photo, button.zoom-avatar, .header-portrait",
          );
          if (origin) {
            window.photoOrigin = origin
              .querySelector("img.photo-ready")
              ?.getBoundingClientRect()
              .toJSON();
          }
        },
        true,
      );
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (options?.id === "media-zoom") {
          const target = this.getBoundingClientRect();
          const first = frames[0];
          const matrix = new DOMMatrixReadOnly(first.transform);
          window.photoMotions.push({
            x: target.x + target.width / 2 + matrix.e,
            y: target.y + target.height / 2 + matrix.f,
            scale: matrix.a,
            duration: options.duration,
            clip: first.clipPath,
          });
        }
        return animate.call(this, frames, options);
      };
    });
    await page.goto(`${origin}/app`);

    async function verifyFocusStyle(button) {
      const style = await button.evaluate((el) => {
        const css = getComputedStyle(el);
        return [
          css.outlineStyle,
          css.userSelect ?? css.webkitUserSelect,
          css.webkitTapHighlightColor,
        ];
      });
      assert.equal(style[0], "none");
      assert.equal(style[1], "none");
      if (style[2]) assert.equal(style[2], "rgba(0, 0, 0, 0)");
    }

    async function verifyPhoto(
      trigger,
      { label = "фото профиля", escape = false, reduced = false } = {},
    ) {
      await trigger.locator("img.photo-ready").waitFor();
      await trigger.scrollIntoViewIfNeeded();
      if (!mobile) {
        await trigger.hover();
        await page.waitForTimeout(250);
        assert.equal(
          await trigger.evaluate(
            (element) => getComputedStyle(element).transform,
          ),
          "none",
        );
        assert.equal(
          await trigger
            .locator(".chat-avatar")
            .evaluate((element) => getComputedStyle(element).transform),
          "none",
        );
      }
      await page.evaluate(() => {
        window.photoMotions = [];
      });
      if (mobile) await trigger.tap();
      else await trigger.click();
      const viewer = page.getByRole("dialog", { name: "просмотр фото" });
      await viewer.waitFor();
      const picture = viewer.getByRole("img", { name: label });
      await picture.waitFor();
      await page.waitForFunction(
        () =>
          document.querySelector(".photo-viewer[open] .photo-stage > img")
            ?.complete,
      );
      if (!reduced) {
        await page.waitForFunction(() => window.photoMotions.length === 1);
        const { actual, source } = await page.evaluate(() => ({
          actual: window.photoMotions[0],
          source: window.photoOrigin,
        }));
        assert.ok(
          Math.abs(actual.x - (source.x + source.width / 2)) < 2,
          JSON.stringify({ actual, source }),
        );
        assert.ok(
          Math.abs(actual.y - (source.y + source.height / 2)) < 2,
          JSON.stringify({ actual, source }),
        );
        assert.ok(
          actual.scale < 1 &&
            actual.duration === 320 &&
            actual.clip.includes("round"),
          JSON.stringify({ actual, source }),
        );
        await page.waitForFunction(
          () =>
            !document
              .querySelector(".photo-viewer[open]")
              .getAnimations({ subtree: true })
              .some(
                (animation) =>
                  animation.id === "media-zoom" &&
                  animation.playState === "running",
              ),
        );
      } else
        assert.equal(await page.evaluate(() => window.photoMotions.length), 0);
      const close = viewer.getByRole("button", { name: "закрыть фото" });
      await verifyFocusStyle(close);
      if (escape) await page.keyboard.press("Escape");
      else if (mobile) await close.tap();
      else await close.click();
      await viewer.waitFor({ state: "hidden" });
      // WebKit скрывает dialog до события close и возврата фокуса во Vue.
      await page.locator("dialog.photo-viewer").waitFor({ state: "detached" });
      await verifyFocusStyle(trigger);
      await trigger.evaluate((element) => {
        if (document.activeElement !== element)
          throw Error("Фокус не возвращён к фото");
      });
      if (!reduced)
        assert.equal(await page.evaluate(() => window.photoMotions.length), 2);
    }
    const profileTrigger = page.getByRole("button", {
      name: "открыть свой профиль",
    });
    const back = page.locator(".sidebar-heading .heading-back button");
    await profileTrigger.click();
    await page
      .locator(".profile-entrance-enter-active")
      .waitFor({ state: "detached" });
    await verifyPhoto(page.locator(".screen-home button.portrait-photo"));
    await page.getByRole("button", { name: "изменить профиль" }).click();
    await verifyPhoto(page.locator(".screen-edit button.portrait-photo"), {
      escape: true,
    });
    await page.getByRole("button", { name: "изменить фото" }).click();
    await verifyPhoto(page.locator(".screen-photo button.zoom-avatar"));
    await back.click();
    await page.locator(".screen-edit").waitFor();
    await back.click();
    await page.locator(".screen-home").waitFor();
    await page.getByRole("button", { name: "приватность" }).click();
    await verifyPhoto(page.locator(".screen-privacy button.portrait-photo"));
    const visibility = page.getByRole("radiogroup", { name: "кто видит фото" });
    await visibility.getByRole("radio", { name: "только я" }).click();
    const publicPhoto = page.locator(".screen-privacy .portrait-photo");
    await publicPhoto.locator("img").waitFor({ state: "detached" });
    assert.equal(
      await publicPhoto.evaluate((element) => element.tagName),
      "DIV",
    );
    await publicPhoto.click();
    assert.equal(await page.locator(".photo-viewer[open]").count(), 0);
    await visibility.getByRole("radio", { name: "все" }).click();
    await verifyPhoto(page.locator(".screen-privacy button.portrait-photo"));
    await back.click();
    await page.locator(".screen-home").waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await verifyPhoto(page.locator(".screen-home button.portrait-photo"), {
      reduced: true,
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await back.click();
    await page.locator(".profile-pane").waitFor({ state: "detached" });
    const row = page.locator(`.chat-item[data-dialog-id="${directId}"]`);
    const header = page.locator(".header-portrait");
    const portrait = page.locator(".peer-pane .portrait-photo");
    await row.locator("img.photo-ready").waitFor();
    assert.deepEqual([peerTickets, peerFiles], [1, 1]);
    // У строки уже есть фото. При открытии чата повторная проверка
    // доступа на мгновение недоступна, а сам файл всё ещё тот же.
    async function expireAccess() {
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 61_000;
      });
    }
    await expireAccess();
    peerTicketStatus = 503;
    if (mobile) await row.tap();
    else await row.click();
    await header.locator("img.photo-ready").waitFor({ timeout: 4000 });
    await verifyPhoto(header, {
      label: "фото собеседника",
    });
    await page.locator(".chat-summary").click();
    await verifyPhoto(page.locator(".peer-pane button.portrait-photo"));
    assert.deepEqual([peerTickets, peerFiles], [3, 1]);
    await page
      .locator(".peer-pane .banner-picture img.banner-ready")
      .waitFor({ timeout: 6000 });
    assert.deepEqual([peerBannerTickets, peerBannerFiles], [2, 2]);
    await page.locator(".peer-pane .peer-close").click();
    await portrait.waitFor({ state: "detached" });
    // Потеря связи длится дольше повтора. При возвращении сети карточка
    // остаётся открытой, все копии должны восстановиться без навигации.
    await expireAccess();
    peerTicketStatus = 0;
    await page.locator(".chat-summary").click();
    await header.locator("img").waitFor({ state: "detached", timeout: 4000 });
    assert.deepEqual([peerTickets, peerFiles], [5, 1]);
    peerTicketStatus = 200;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await portrait.locator("img.photo-ready").waitFor({ timeout: 4000 });
    await header.locator("img.photo-ready").waitFor({ state: "attached" });
    await row.locator("img.photo-ready").waitFor({ state: "attached" });
    assert.deepEqual([peerTickets, peerFiles], [6, 1]);
    await page.locator(".peer-pane .peer-close").click();
    await portrait.waitFor({ state: "detached" });
    // Сервер отозвал доступ при прежнем ключе. Уже открытые копии
    // должны исчезнуть, а следующая успешная проверка обновляет их все.
    await expireAccess();
    peerTicketStatus = 403;
    await page.locator(".chat-summary").click();
    await portrait
      .locator(".chat-avatar:not(.photo-loading) > span")
      .first()
      .waitFor();
    await header.locator("img").waitFor({ state: "detached", timeout: 4000 });
    assert.equal(await row.locator("img").count(), 0);
    assert.deepEqual([peerTickets, peerFiles], [7, 1]);
    await page.locator(".peer-pane .peer-close").click();
    await portrait.waitFor({ state: "detached" });
    peerTicketStatus = 200;
    // Успешный load при отклонённом decode не должен заменять фото буквой.
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function () {
        return this.closest(".chat-avatar, .banner-picture") &&
          this.naturalWidth
          ? Promise.reject(
              new DOMException("decode interrupted", "EncodingError"),
            )
          : decode.call(this);
      };
    });
    await page.locator(".chat-summary").click();
    await portrait.locator("img.photo-ready").waitFor();
    await header.locator("img.photo-ready").waitFor({ state: "attached" });
    if (!mobile) await row.locator("img.photo-ready").waitFor();
    assert.deepEqual([peerTickets, peerFiles], [8, 2]);
    await page.locator(".peer-pane .banner-picture img.banner-ready").waitFor();
    await page.locator(".peer-pane .peer-close").click();
    remoteAvatarVisible = false;
    await page.goto(`${origin}/app`);
    await page.locator(`[data-dialog-id="${directId}"]`).click();
    await page.locator(".header-portrait").click();
    const publicCard = page.locator(".peer-pane .profile-card");
    await publicCard.waitFor();
    assert.equal(await publicCard.locator("button.portrait-photo").count(), 0);
    assert.equal(await publicCard.locator(".portrait-photo img").count(), 0);
    assert.equal(await page.locator(".photo-viewer[open]").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      `PASS ${mobile ? "mobile" : "desktop"} profile photo viewers, source morph and privacy`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
