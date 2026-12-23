import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

async function sampleSectionResize(section, trigger, expands) {
  const before = (await section.boundingBox()).height;
  await trigger.click();
  const result = await section.evaluate((element) => {
    const motion = element
      .getAnimations()
      .find((animation) =>
        animation.effect?.getKeyframes().some((frame) => frame.height),
      );
    if (!motion) return null;
    motion.pause();
    const duration = motion.effect.getTiming().duration;
    const heights = [0, duration / 4, duration * 0.78, duration - 1].map(
      (time) => {
        motion.currentTime = time;
        return element.getBoundingClientRect().height;
      },
    );
    motion.finish();
    return { duration, heights };
  });
  assert.ok(result, "секция должна менять высоту с анимацией");
  assert.equal(result.duration, 320);
  const [start, middle, overshoot, end] = result.heights;
  assert.ok(Math.abs(start - before) < 1.5, JSON.stringify(result));
  assert.ok(
    expands ? start < middle && middle < end : start > middle && middle > end,
    JSON.stringify(result),
  );
  assert.ok(
    expands ? overshoot > end : overshoot < end,
    JSON.stringify(result),
  );
}

async function assertCardSpacing(page, peer = false) {
  const layout = await page.evaluate((peer) => {
    const pane = document.querySelector(
      peer ? ".peer-pane" : ".profile-slot .profile-pane",
    );
    const header = document.querySelector(
      peer ? ".peer-pane .peer-close" : ".sidebar-heading .heading-back button",
    );
    const card = pane.querySelector(".profile-card");
    const primary = card.querySelector(".profile-identity");
    const info = card.querySelector(".profile-information");
    const row = info.querySelector(".detail");
    const p = pane.getBoundingClientRect();
    const h = header.getBoundingClientRect();
    const a = primary.getBoundingClientRect();
    const b = info.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const gutter = parseFloat(getComputedStyle(info).paddingLeft);
    return {
      gutter,
      offsets: [
        a.left - p.left,
        p.right - a.right,
        b.left - p.left,
        p.right - b.right,
        h.left - p.left,
        h.top - p.top,
        a.top - h.bottom,
        b.top - a.bottom,
        r.left - b.left,
        r.top - b.top,
      ],
      radius:
        parseFloat(getComputedStyle(info).borderTopLeftRadius) -
        parseFloat(getComputedStyle(row).borderTopLeftRadius),
      split:
        primary.classList.contains("pane-section") &&
        info.classList.contains("pane-section") &&
        !card.classList.contains("pane-section"),
    };
  }, peer);
  assert.ok(layout.split, JSON.stringify(layout));
  for (const offset of layout.offsets)
    assert.ok(Math.abs(offset - layout.gutter) < 1.5, JSON.stringify(layout));
  assert.ok(
    Math.abs(layout.radius - layout.gutter) < 1,
    JSON.stringify(layout),
  );
}

async function assertMobileListReturn(page, action) {
  await page.evaluate(() => {
    window.listHeaderReturn = undefined;
    const root = document.querySelector("main.messenger");
    const observer = new MutationObserver(() => {
      if (root.classList.contains("has-chat")) return;
      observer.disconnect();
      requestAnimationFrame(() => {
        const header = root.querySelector(".sidebar-heading");
        const list = root.querySelector(".chat-sidebar");
        window.listHeaderReturn = {
          visible: getComputedStyle(header).visibility,
          aligned:
            Math.abs(
              header.getBoundingClientRect().x - list.getBoundingClientRect().x,
            ) < 3,
        };
      });
    });
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
  });
  await action();
  await page.waitForFunction(() => window.listHeaderReturn);
  assert.deepEqual(await page.evaluate(() => window.listHeaderReturn), {
    visible: "visible",
    aligned: true,
  });
  await page.locator(".sidebar-heading[data-page='chats'] h1").waitFor();
  await page.waitForTimeout(350);
  assert.equal(
    (await page.locator(".sidebar-heading h1").innerText()).trim(),
    "чаты",
  );
}

const origin = process.argv[2] ?? "http://127.0.0.1:5175";
const userId = "01941000-0000-7000-8000-000000000001";
const date = "2026-12-07T04:05:00Z";
const avatar = "01941000-0000-7000-8000-000000000004";
const peerId = "01941000-0000-7000-8000-000000000005";
const directId = "01941000-0000-7000-8000-000000000006";
const profile = {
  user_id: userId,
  display_name: "Тестовый пользователь",
  username: "profile_test",
  bio: "Снимаю на плёнку. Иногда на телефон.",
  avatar_key: avatar,
  birthday: { day: 15, month: 11, year: 2001 },
  birthday_visibility: "PARTIAL",
  banner: { kind: "collection", key: "banner-01" },
  banner_visibility: "ALL",
  is_verified: true,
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
  createdAt: date,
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
  display_name: "Собеседник",
  username: "peer_test",
  birthday: { day: 15, month: 11 },
};
const engine = process.env.PROFILE_ENGINE === "webkit" ? webkit : chromium;
const browser = await engine.launch(
  engine === chromium
    ? { channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome" }
    : {},
);
try {
  for (const mobile of [false, true]) {
    let currentProfile = { ...profile };
    let currentSettings = { ...settings };
    let settingsWrites = 0;
    let qrAttempts = 0;
    let saveAttempts = 0;
    const uploads = [];
    const finalized = [];
    let failedSaveKey;
    let activeSocket;
    let suppressReady = false;
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: "dark",
      reducedMotion: "no-preference",
    });
    await context.routeWebSocket(/\/ws(?:[/?]|$)/, (ws) => {
      activeSocket = ws;
      if (!suppressReady) journalSocket(ws);
    });
    // Simulate browsers that encode PNG when WebP canvas export is requested.
    if (mobile) {
      await context.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (
          callback,
          type,
          quality,
        ) {
          return original.call(
            this,
            callback,
            type === "image/webp" ? "image/png" : type,
            quality,
          );
        };
      });
    }
    const uploadTypes = new Map();
    await context.route("**/profile-test-upload/**", (route) => {
      const request = route.request();
      const objectId = new URL(request.url()).pathname.split("/").at(-1);
      const mediaType = uploadTypes.get(objectId);
      const bytes = request.postDataBuffer();
      assert.ok(bytes);
      assert.equal(request.headers()["content-type"], mediaType);
      if (mediaType === "image/png")
        assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      else if (mediaType === "image/webp")
        assert.equal(bytes.subarray(8, 12).toString("ascii"), "WEBP");
      else assert.fail(`unexpected avatar format: ${mediaType}`);
      return route.fulfill({ status: 200 });
    });
    await context.route("**/api/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/v1/objects/uploads") {
        const payload = request.postDataJSON();
        assert.equal(payload.purpose, "avatar");
        const objectId = `01941000-0000-7000-8000-00000000000${uploads.length + 7}`;
        uploads.push(objectId);
        uploadTypes.set(objectId, payload.mediaType);
        if (mobile) assert.equal(payload.mediaType, "image/png");
        return route.fulfill({
          json: {
            objectId,
            status: "pending",
            upload: {
              url: `${origin}/profile-test-upload/${objectId}`,
              method: "PUT",
              headers: {},
              expiresAt: new Date(Date.now() + 60000).toISOString(),
            },
          },
        });
      }
      if (path.endsWith("/finalize")) {
        const objectId = path.split("/").at(-2);
        finalized.push(objectId);
        return route.fulfill({
          json: {
            objectId,
            status: "ready",
            mediaType: uploadTypes.get(objectId),
            sizeBytes: 123,
          },
        });
      }
      if (path === "/api/v1/profiles/me/avatar") {
        assert.equal(
          request.headers()["if-match"],
          `"${currentProfile.version}"`,
        );
        if (request.method() === "PUT") {
          const { objectId, sourceObjectId, crop } = request.postDataJSON();
          assert.deepEqual([sourceObjectId, objectId], uploads);
          assert.deepEqual(finalized, uploads);
          assert.ok(crop.width < 1 && crop.height < 1);
          if (!failedSaveKey) {
            failedSaveKey = request.headers()["idempotency-key"];
            return route.fulfill({
              status: 503,
              json: { code: "storage.backend_unavailable" },
            });
          }
          assert.equal(request.headers()["idempotency-key"], failedSaveKey);
          if (saveAttempts++ === 0) {
            return route.fulfill({
              status: 409,
              headers: { "Retry-After": "1" },
              json: { detail: "Request is in progress" },
            });
          }
          currentProfile = {
            ...currentProfile,
            avatar_key: objectId,
            avatar_source_key: sourceObjectId,
            avatar_crop: crop,
            version: currentProfile.version + 1,
          };
        } else {
          assert.equal(request.method(), "DELETE");
          currentProfile = {
            ...currentProfile,
            avatar_key: null,
            avatar_source_key: null,
            avatar_crop: null,
            version: currentProfile.version + 1,
          };
        }
        return route.fulfill({ json: currentProfile });
      }
      if (path === "/api/v1/settings/me" && request.method() === "PATCH") {
        assert.equal(
          request.headers()["if-match"],
          `"${currentSettings.version}"`,
        );
        assert.ok(request.headers()["idempotency-key"]);
        settingsWrites++;
        currentSettings = {
          ...currentSettings,
          ...request.postDataJSON(),
          version: currentSettings.version + 1,
        };
        return route.fulfill({ json: currentSettings });
      }
      if (path === "/api/v1/profiles/me/share-link" && qrAttempts++ === 0)
        return route.fulfill({
          status: 503,
          json: { detail: "temporarily unavailable" },
        });
      const data = {
        "/api/v1/auth/me": {
          id: userId,
          email: "sample@example.org",
          role: "USER",
          createdAt: date,
        },
        "/api/v1/profiles/me": currentProfile,
        "/api/v1/settings/me": currentSettings,
        "/api/v1/profiles/batch": [profile, peer],
        [`/api/v1/profiles/${peerId}`]: peer,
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
        [`/api/v1/profiles/${peerId}/avatar/download`]: {
          url: origin + "/art/fox-icon.png",
          expiresAt: date,
        },
        [`/api/v1/profiles/${userId}/avatar/download`]: {
          url: origin + "/art/fox-icon.png",
          expiresAt: date,
        },
        "/api/v1/profiles/me/avatar/source/download": {
          url: origin + "/art/fox-icon.png",
          expiresAt: date,
        },
        "/api/v1/profiles/me/share-link": {
          username: profile.username,
          v: "a".repeat(64),
        },
      };
      return route.fulfill({
        status: path in data ? 200 : 404,
        json: data[path] ?? { code: "not_found" },
      });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(origin + "/app");
    await page.locator(".sidebar-heading .heading-action").waitFor();
    await page.evaluate(() => {
      window.originalHeading = document.querySelector(".sidebar-heading");
      window.originalTitle = document.querySelector(".sidebar-heading h1");
      window.originalAction = document.querySelector(".heading-action");
    });
    const entrance = await page.evaluateHandle(() => {
      const state = {};
      function record(event) {
        if (
          !event.target.matches(".profile-slot") ||
          event.propertyName !== "clip-path"
        )
          return;
        const transition = event.target
          .getAnimations()
          .find((animation) => animation.transitionProperty === "clip-path");
        if (!transition) return;
        state.duration = transition.effect.getTiming().duration;
        document.removeEventListener("transitionrun", record);
      }
      document.addEventListener("transitionrun", record);
      return state;
    });
    await page.getByRole("button", { name: "открыть свой профиль" }).click();
    await page.locator(".screen-home .profile-card").waitFor();
    await page.waitForFunction((state) => state.duration, entrance, {
      timeout: 3000,
    });
    assert.equal((await entrance.jsonValue()).duration, 460);
    await page.evaluate(() => {
      window.profileEntranceAnimations = document
        .getAnimations()
        .filter((animation) => {
          const target = animation.effect?.target;
          return (
            target instanceof Element &&
            (target.matches(".profile-slot, .sidebar-page, .profile-pane") ||
              target.closest(".profile-slot, .sidebar-heading"))
          );
        });
      window.profileEntranceAnimations.forEach((animation) =>
        animation.pause(),
      );
      window.openingSidebar = document.querySelector(".chat-sidebar");
    });
    for (const time of [0, 120, 190, 255, 325, 380, 460]) {
      const sample = await page.evaluate((time) => {
        window.profileEntranceAnimations.forEach((animation) => {
          animation.currentTime = time;
        });
        const slot = document.querySelector(".profile-slot");
        const pane = slot.querySelector(".profile-pane");
        const style = getComputedStyle(slot);
        const box = slot.getBoundingClientRect();
        const trigger = document
          .querySelector(".rail-avatar")
          .getBoundingClientRect();
        const size = parseFloat(
          style.getPropertyValue("--profile-origin-size"),
        );
        const left = parseFloat(
          style.getPropertyValue("--profile-origin-left"),
        );
        const top = parseFloat(style.getPropertyValue("--profile-origin-top"));
        const scale = new DOMMatrixReadOnly(getComputedStyle(pane).transform).a;
        return {
          scale,
          seed: parseFloat(style.getPropertyValue("--profile-origin-scale")),
          actualX: box.left + left,
          expectedX: trigger.left + (trigger.width - size) / 2,
          actualY: box.top + top,
          expectedY: trigger.top + (trigger.height - size) / 2,
          stillHeading:
            window.originalHeading ===
              document.querySelector(".sidebar-heading") &&
            window.originalTitle ===
              document.querySelector(".sidebar-heading h1") &&
            window.originalAction === document.querySelector(".heading-action"),
          actionWidth: document
            .querySelector(".heading-action")
            .getBoundingClientRect().width,
          backWidth: document
            .querySelector(".heading-back")
            .getBoundingClientRect().width,
          listX: new DOMMatrixReadOnly(
            getComputedStyle(document.querySelector(".sidebar-page")).transform,
          ).m41,
          titleTurn: !!document.querySelector(".sidebar-heading .title-turn"),
          stillGlass:
            window.openingSidebar === document.querySelector(".chat-sidebar"),
        };
      }, time);
      assert.equal(sample.stillGlass, true);
      assert.equal(sample.stillHeading, true);
      if (time === 0) {
        assert.ok(
          sample.actionWidth > 44 && sample.backWidth < 1,
          JSON.stringify(sample),
        );
        assert.ok(sample.titleTurn);
        assert.ok(
          Math.abs(sample.scale - sample.seed) < 0.001,
          JSON.stringify(sample),
        );
        assert.ok(
          Math.abs(sample.actualX - sample.expectedX) < 1.5 &&
            Math.abs(sample.actualY - sample.expectedY) < 1.5,
          JSON.stringify(sample),
        );
      }
      if (time === 460) {
        assert.ok(Math.abs(sample.scale - 1) < 0.001);
        assert.ok(
          Math.abs(sample.actionWidth - 44) < 1 &&
            Math.abs(sample.backWidth - 54) < 1 &&
            sample.listX > 0,
          JSON.stringify(sample),
        );
      }
      if (
        process.env.PROFILE_SCREENSHOTS &&
        [190, 255, 325, 380].includes(time)
      )
        await page.screenshot({
          path: `${process.env.PROFILE_SCREENSHOTS}/${mobile ? "mobile" : "desktop"}-entrance-${time}.png`,
        });
    }
    await page.evaluate(() =>
      window.profileEntranceAnimations.forEach((animation) => animation.play()),
    );
    await page.waitForTimeout(500);
    assert.equal(
      (await page.locator(".sidebar-heading .flip-title").innerText()).trim(),
      "профиль",
    );
    for (const width of mobile ? [320, 768, 390] : [1024, 1440]) {
      await page.setViewportSize({ width, height: mobile ? 844 : 900 });
      await page.waitForTimeout(100);
      const card = await page
        .locator(".screen-home .profile-card")
        .boundingBox();
      assert.ok(card && card.width >= 228 && card.x + card.width <= width + 1);
    }
    if (mobile) {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(150);
      const card = await page
        .locator(".screen-home .profile-card")
        .boundingBox();
      assert.ok(card && card.width >= 228 && card.x + card.width <= 845);
      await page.setViewportSize({ width: 390, height: 844 });
    }
    if (process.env.PROFILE_SCREENSHOTS)
      await page.locator(".chat-sidebar").screenshot({
        path: `${process.env.PROFILE_SCREENSHOTS}/${mobile ? "mobile" : "desktop"}-home.png`,
      });
    await page
      .locator(".screen-home .peer-status")
      .getByText("в сети", { exact: true })
      .waitFor();
    await assertCardSpacing(page);
    await page.evaluate(() => {
      window.copiedNicks = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (value) => window.copiedNicks.push(value) },
      });
    });
    const copyNick = page.getByRole("button", {
      name: `скопировать ник @${profile.username}`,
    });
    await copyNick.click();
    await copyNick.click();
    const toast = page
      .locator(".toast-stack .chat-notice")
      .filter({ hasText: "ник скопирован" });
    assert.equal(await toast.count(), 2);
    assert.deepEqual(await page.evaluate(() => window.copiedNicks), [
      `@${profile.username}`,
      `@${profile.username}`,
    ]);
    await page.waitForTimeout(300);
    const toastBounds = await toast.first().boundingBox();
    assert.ok(
      Math.abs(toastBounds.x + toastBounds.width / 2 - (mobile ? 195 : 720)) <
        2,
    );
    await page.mouse.move(toastBounds.x + 30, toastBounds.y + 20);
    await page.mouse.down();
    await page.mouse.move(toastBounds.x + 145, toastBounds.y + 20, {
      steps: 4,
    });
    await page.mouse.up();
    await page.waitForFunction(
      () => document.querySelectorAll(".toast-stack .chat-notice").length === 1,
    );
    await page.waitForTimeout(260);
    const remainingToast = await toast.first().boundingBox();
    await page.mouse.move(remainingToast.x + 30, remainingToast.y + 26);
    await page.mouse.down();
    await page.mouse.move(remainingToast.x + 30, remainingToast.y - 36, {
      steps: 4,
    });
    await page.mouse.up();
    await toast.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "мой qr-код" }).click();
    await page
      .locator(".screen-qr")
      .getByRole("button", { name: "повторить" })
      .waitFor();
    assert.equal(
      await page.getByText("поиск по нику выключен", { exact: true }).count(),
      0,
    );
    await page
      .locator(".screen-qr")
      .getByRole("button", { name: "повторить" })
      .click();
    await page.locator("canvas.qr-art").waitFor();
    await page.waitForTimeout(500);
    const [downloaded] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /сохранить (qr-код|картинку)/ }).click(),
    ]);
    assert.equal(downloaded.suggestedFilename(), "andruha-profile_test.png");
    if (process.env.PROFILE_SCREENSHOTS)
      await downloaded.saveAs(
        `${process.env.PROFILE_SCREENSHOTS}/${mobile ? "mobile" : "desktop"}-qr-export.png`,
      );
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page.locator(".screen-home").waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute("data-profile-focus") === "qr",
    );
    await page
      .getByRole("button", { name: "приватность", exact: true })
      .click();
    const previewCard = page.locator(".screen-privacy .profile-card");
    const previewInfo = previewCard.locator(".profile-information");
    const previewIdentity = previewCard.locator(".profile-identity");
    const privacyOptions = page.locator(".screen-privacy .privacy-options");
    const birthPrivacy = page.getByRole("radiogroup", {
      name: "день рождения",
    });
    const searchPrivacy = page.getByRole("radiogroup", {
      name: "кто может найти по нику",
    });
    await previewCard.waitFor();
    await page.waitForTimeout(500);
    await sampleSectionResize(
      previewInfo,
      birthPrivacy.getByRole("radio", { name: "только я" }),
      false,
    );
    await sampleSectionResize(
      previewInfo,
      birthPrivacy.getByRole("radio", { name: "с годом" }),
      true,
    );
    for (const name of ["кто видит баннер", "кто видит описание"]) {
      const visibility = page.getByRole("radiogroup", { name, exact: true });
      const section =
        name === "кто видит баннер" ? previewIdentity : previewInfo;
      await sampleSectionResize(
        section,
        visibility.getByRole("radio", { name: "только я" }),
        false,
      );
      await sampleSectionResize(
        section,
        visibility.getByRole("radio", { name: "все", exact: true }),
        true,
      );
    }
    await sampleSectionResize(
      privacyOptions,
      searchPrivacy.getByRole("radio", { name: "никто" }),
      true,
    );
    await sampleSectionResize(
      privacyOptions,
      searchPrivacy.getByRole("radio", { name: "все" }),
      false,
    );
    await page.locator(".sidebar-heading .heading-back button").click();
    const discard = page.getByRole("button", {
      name: "не сохранять",
      exact: true,
    });
    const dangerStyle = await discard.evaluate((button) => {
      const style = getComputedStyle(button);
      return {
        ink: style.color,
        fill: style.backgroundColor,
        sheen: style.backgroundImage,
        other: getComputedStyle(button.previousElementSibling).backgroundColor,
      };
    });
    assert.equal(dangerStyle.ink, "rgb(255, 255, 255)");
    assert.notEqual(dangerStyle.fill, dangerStyle.other);
    assert.match(dangerStyle.sheen, /linear-gradient/);
    await discard.click();
    await page.locator(".screen-home").waitFor();
    assert.equal(settingsWrites, 0);
    await page.getByRole("button", { name: "оформление", exact: true }).click();
    await page.getByRole("button", { name: "облака", exact: true }).click();
    assert.equal(
      await page.locator("main.messenger").getAttribute("data-wallpaper"),
      "light",
    );
    assert.match(
      await page
        .locator(".chat-example")
        .evaluate((el) => getComputedStyle(el).backgroundImage),
      /chat-wallpaper-light/,
    );
    await page
      .locator(".screen-appearance")
      .getByRole("button", { name: "сохранить" })
      .click();
    await page.locator(".screen-home").waitFor();
    assert.equal(currentSettings.chat_background, "light");
    assert.equal(settingsWrites, 1);
    await page.getByRole("button", { name: "оформление", exact: true }).click();
    await page.getByRole("button", { name: "по теме", exact: true }).click();
    assert.equal(
      await page.locator("main.messenger").getAttribute("data-wallpaper"),
      "auto",
    );
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.locator(".screen-home").waitFor();
    assert.equal(
      await page.locator("main.messenger").getAttribute("data-wallpaper"),
      "light",
    );
    assert.equal(settingsWrites, 1);
    await page.getByRole("button", { name: /уведомления/ }).click();
    await page.getByRole("button", { name: "включить уведомления" }).click();
    await page.getByText("пока в разработке", { exact: true }).waitFor();
    for (const name of ["звук", "текст сообщений"]) {
      const group = page.getByRole("radiogroup", { name, exact: true });
      await group.getByRole("radio", { name: "выкл." }).click();
      assert.ok(await group.getByRole("radio", { name: "вкл." }).isChecked());
    }
    assert.equal(settingsWrites, 1);
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page.locator(".screen-home").waitFor();
    await page.getByRole("button", { name: /устройства и сеансы/ }).click();
    await page
      .getByText(/управление устройствами и сеансами пока в разработке/)
      .waitFor();
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page.locator(".screen-home").waitFor();
    await page.getByRole("button", { name: "изменить профиль" }).click();
    const folding = await page
      .locator(".heading-action-slot")
      .evaluate((slot) => {
        const button = slot.querySelector("button");
        const back = document.querySelector(".heading-back button");
        const motions = [slot, button].flatMap((element) =>
          element.getAnimations(),
        );
        for (const motion of motions) motion.pause();
        const frames = [0, 130, 310].map((time) => {
          for (const motion of motions) motion.currentTime = time;
          const style = getComputedStyle(button);
          const transform = new DOMMatrixReadOnly(style.transform);
          return {
            width: slot.getBoundingClientRect().width,
            scale: transform.a,
            x: transform.e,
            opacity: Number(style.opacity),
          };
        });
        for (const motion of motions) motion.play();
        return {
          frames,
          transitionsMatch:
            getComputedStyle(back).transitionDuration ===
            getComputedStyle(button).transitionDuration,
        };
      });
    assert.ok(folding.transitionsMatch);
    const [expanded, foldingMiddle, folded] = folding.frames;
    assert.ok(
      expanded.width > foldingMiddle.width &&
        foldingMiddle.width > folded.width,
    );
    assert.ok(foldingMiddle.scale < 1 && foldingMiddle.x > 0);
    assert.ok(folded.width < 1 && folded.opacity < 0.01);
    const titleTurn = page.locator(".title-turn .rotor");
    await titleTurn.waitFor({ state: "attached" });
    assert.ok(
      await titleTurn.evaluate((el) =>
        el
          .getAnimations()
          .some((animation) => animation.effect.getTiming().duration === 460),
      ),
    );
    await page.getByLabel("имя", { exact: true }).waitFor();
    const before = await page
      .locator(".sidebar-heading .panel-top")
      .boundingBox();
    await page.waitForTimeout(500);
    if (process.env.PROFILE_SCREENSHOTS)
      await page.locator(".chat-sidebar").screenshot({
        path: `${process.env.PROFILE_SCREENSHOTS}/${mobile ? "mobile" : "desktop"}-edit.png`,
      });
    await page.getByLabel("имя", { exact: true }).fill("   ");
    await page.locator(".screen-edit .action-dock button").click();
    await page.getByText("введи имя.", { exact: true }).waitFor();
    assert.equal(
      await page
        .getByLabel("имя", { exact: true })
        .getAttribute("aria-invalid"),
      "true",
    );
    await page.getByLabel("имя", { exact: true }).fill("Черновик");
    await page.getByLabel("ник", { exact: true }).fill("@@Alex");
    assert.equal(
      await page.getByLabel("ник", { exact: true }).inputValue(),
      "Alex",
    );
    await page.getByLabel("ник", { exact: true }).fill(profile.username);
    await page
      .getByRole("button", { name: "изменить баннер", exact: true })
      .click();
    await page.getByRole("radio", { name: "градиент" }).click();
    await page.getByRole("button", { name: "настроить градиент" }).click();
    await page.getByRole("button", { name: "добавить цвет" }).click();
    await page.getByRole("button", { name: "добавить цвет" }).click();
    assert.equal(await page.locator(".screen-banner .tint.stop").count(), 4);
    await page.getByRole("radio", { name: "цвет", exact: true }).click();
    await page.getByRole("radio", { name: "градиент", exact: true }).click();
    assert.equal(await page.locator(".screen-banner .tint.stop").count(), 4);
    await page.getByRole("radio", { name: "фото", exact: true }).click();
    await page.getByRole("button", { name: "коллекция", exact: true }).click();
    await page.locator(".collection-grid button").first().waitFor();
    assert.equal(await page.locator(".collection-grid button").count(), 10);
    await page.getByRole("radio", { name: "мемы", exact: true }).click();
    assert.equal(await page.locator(".collection-grid button").count(), 6);
    await page
      .getByRole("button", { name: "печатает с 2017 года", exact: true })
      .click();
    await page
      .locator(".screen-collection")
      .getByRole("button", { name: "изменить кадр", exact: true })
      .click();
    await page.locator(".screen-crop canvas").waitFor();
    await page.getByRole("radio", { name: "в профиле", exact: true }).click();
    assert.equal(
      await page.locator(".screen-crop .portrait:visible").count(),
      1,
    );
    await page.locator(".screen-crop .crop-stage").waitFor({ state: "hidden" });
    await page.locator(".screen-crop .live-frame").waitFor();
    if (process.env.PROFILE_SCREENSHOTS) {
      await page.waitForTimeout(500);
      await page.locator(".profile-slot").screenshot({
        path: `${process.env.PROFILE_SCREENSHOTS}/${mobile ? "mobile" : "desktop"}-banner-preview.png`,
      });
    }
    await page.getByRole("radio", { name: "кадр", exact: true }).click();
    await page.locator(".screen-crop canvas").waitFor();
    await page.locator(".sidebar-heading .heading-back button").click();
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.locator(".screen-collection").waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "печатает с 2017 года", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    await page.locator(".sidebar-heading .heading-back button").click();
    await page.locator(".screen-banner").waitFor();
    await page.getByRole("radio", { name: "градиент", exact: true }).click();
    assert.equal(await page.locator(".screen-banner .tint.stop").count(), 4);
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.locator(".screen-edit").waitFor();
    await page.getByRole("button", { name: /день рождения/ }).click();
    await page.locator(".date-picker").waitFor();
    await page
      .getByRole("listbox", { name: "день", exact: true })
      .press("ArrowDown");
    await page.waitForTimeout(500);
    const after = await page
      .locator(".sidebar-heading .panel-top")
      .boundingBox();
    assert.equal(before.y, after.y);
    assert.equal(before.height, after.height);
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.getByLabel("имя", { exact: true }).waitFor();
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("data-profile-focus") ===
        "birthday",
    );
    assert.equal(
      await page.getByLabel("имя", { exact: true }).inputValue(),
      "Черновик",
    );
    await page
      .getByRole("button", { name: "изменить фото", exact: true })
      .click();
    await page.locator(".screen-photo").waitFor();
    await page
      .locator('input[type="file"][accept="image/jpeg,image/png,image/webp"]')
      .setInputFiles("public/art/fox-icon.png");
    await page.locator(".screen-crop canvas").waitFor();
    await page.getByRole("button", { name: "увеличить", exact: true }).click();
    await page.getByRole("button", { name: "увеличить", exact: true }).click();
    await page.locator(".screen-crop canvas").press("ArrowLeft");
    await page
      .getByRole("button", { name: "сохранить фото", exact: true })
      .click();
    await page.locator(".screen-photo .action-dock").waitFor();
    await page.locator(".screen-photo .action-dock button").click();
    await page.locator(".screen-photo .form-error").waitFor();
    await page.locator(".screen-photo .action-dock button").click();
    await page
      .getByText("запрос ещё обрабатывается. повтори сохранение чуть позже.", {
        exact: true,
      })
      .waitFor();
    assert.ok(
      await page.locator(".screen-photo .action-dock button").isDisabled(),
    );
    await page.locator(".screen-photo .action-dock button").click();
    await page.locator(".screen-edit").waitFor();
    assert.equal(
      await page.getByLabel("имя", { exact: true }).inputValue(),
      "Черновик",
    );
    assert.equal(uploads.length, 2);
    await page
      .getByRole("button", { name: "изменить фото", exact: true })
      .click();
    await page
      .getByRole("button", { name: "изменить кадр", exact: true })
      .click();
    await page
      .locator(".screen-crop .zoom-tools output")
      .getByText("120%")
      .waitFor();
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.locator(".screen-photo").waitFor();
    await page
      .getByRole("button", { name: "удалить фото", exact: true })
      .click();
    await page.getByRole("button", { name: "удалить", exact: true }).click();
    await page.locator(".screen-edit").waitFor();
    assert.equal(currentProfile.avatar_key, null);
    await page.getByLabel("имя", { exact: true }).fill(profile.display_name);
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page.locator(".screen-home").waitFor();
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page.locator(".profile-pane").waitFor({ state: "detached" });
    await page.locator(`[data-dialog-id="${directId}"]`).click();
    const headerLayout = await page
      .locator(".conversation-header")
      .evaluate((header) => {
        const avatar = header
          .querySelector(".header-portrait")
          .getBoundingClientRect();
        const name = header
          .querySelector(".chat-summary")
          .getBoundingClientRect();
        const box = header.getBoundingClientRect();
        return {
          avatarCenter: avatar.y + avatar.height / 2,
          nameCenter: name.y + name.height / 2,
          center: box.y + box.height / 2,
          sideBySide: name.x >= avatar.right,
          avatarWidth: avatar.width,
          background: getComputedStyle(header.querySelector(".header-portrait"))
            .backgroundColor,
        };
      });
    assert.ok(
      headerLayout.sideBySide &&
        Math.abs(headerLayout.avatarCenter - headerLayout.nameCenter) < 1,
    );
    assert.ok(Math.abs(headerLayout.avatarCenter - headerLayout.center) < 1);
    assert.equal(headerLayout.avatarWidth, 44);
    assert.equal(headerLayout.background, "rgba(0, 0, 0, 0)");
    await page.locator(".chat-summary").click();
    const publicCard = page.locator(".peer-pane .profile-card");
    await publicCard.waitFor();
    await page.waitForTimeout(350);
    await assertCardSpacing(page, true);
    assert.match(await publicCard.innerText(), /Собеседник/);
    assert.match(await publicCard.innerText(), /@peer_test/);
    assert.doesNotMatch(await publicCard.innerText(), /2001|sample@example/);
    await page.locator(".peer-pane .peer-shared").waitFor();
    await page
      .getByText("здесь появятся фото и видео", { exact: true })
      .waitFor();
    await page.getByRole("radio", { name: "файлы" }).click();
    await page.getByText("здесь появятся файлы", { exact: true }).waitFor();
    await page.getByRole("radio", { name: "ссылки" }).click();
    await page.getByText("здесь появятся ссылки", { exact: true }).waitFor();
    if (process.env.PROFILE_SCREENSHOTS)
      await page.locator(".peer-pane").screenshot({
        path: `${process.env.PROFILE_SCREENSHOTS}/${mobile ? "mobile" : "desktop"}-peer.png`,
      });
    if (!mobile) {
      const peerGrip = page.getByRole("separator", {
        name: "ширина профиля собеседника",
      });
      await peerGrip.press("Home");
      for (let i = 0; i < 9; i++) await peerGrip.press("ArrowLeft");
      const gutterAt464 = await publicCard
        .locator(".profile-information")
        .evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
      await peerGrip.press("ArrowLeft");
      const gutterAt488 = await publicCard
        .locator(".profile-information")
        .evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
      assert.ok(
        gutterAt488 > gutterAt464 && gutterAt488 - gutterAt464 < 1.5,
        JSON.stringify({ gutterAt464, gutterAt488 }),
      );
      await peerGrip.dblclick();
      await page.waitForTimeout(100);
      await page.getByRole("button", { name: "открыть свой профиль" }).click();
      await page.locator(".screen-home").waitFor();
      await page.getByRole("button", { name: "изменить профиль" }).click();
      await page
        .getByLabel("имя", { exact: true })
        .fill("Черновик при двух панелях");
      const left = page.getByRole("separator", {
        name: "ширина боковой панели",
      });
      const right = page.getByRole("separator", {
        name: "ширина профиля собеседника",
      });
      await left.press("End");
      await right.press("End");
      await page.waitForTimeout(350);
      const main = await page.locator(".chat-main").boundingBox();
      assert.ok(main.width >= 345, `ширина переписки ${main.width}`);
      for (const handle of [left, right]) {
        const width = Number(await handle.getAttribute("aria-valuenow"));
        assert.ok(width >= 248 && width <= 700);
      }
      await page.setViewportSize({ width: 1024, height: 900 });
      await page.waitForFunction(() =>
        [".sidebar-heading", ".profile-slot"].every((selector) => {
          const style = getComputedStyle(document.querySelector(selector));
          return style.visibility === "hidden" && Number(style.opacity) === 0;
        }),
      );
      assert.deepEqual(
        await page.evaluate(() =>
          [".sidebar-heading", ".profile-slot"].map((selector) => {
            const style = getComputedStyle(document.querySelector(selector));
            return [style.visibility, Number(style.opacity)];
          }),
        ),
        [
          ["hidden", 0],
          ["hidden", 0],
        ],
      );
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(350);
      await left.press("End");
      await page.waitForTimeout(350);
      await assertCardSpacing(page, true);
      await page.getByLabel("имя", { exact: true }).press("Escape");
      await page
        .getByRole("button", { name: "вернуться", exact: true })
        .click();
      assert.equal(await page.locator(".peer-pane").count(), 1);
      const sheetWidth = (await page.locator(".chat-info-sheet").boundingBox())
        .width;
      const closing = await page.evaluateHandle(() => {
        const state = {};
        function record(event) {
          if (
            !event.target.matches(".chat-info-column") ||
            !["inline-size", "width"].includes(event.propertyName)
          )
            return;
          const motion = event.target
            .getAnimations()
            .find(
              (animation) =>
                animation.transitionProperty === event.propertyName,
            );
          if (!motion) return;
          document.removeEventListener("transitionrun", record);
          const motions = [
            motion,
            ...document
              .querySelector(".chat-sidebar")
              .getAnimations()
              .filter((animation) => animation.transitionProperty === "width"),
          ];
          for (const animation of motions) animation.pause();
          state.duration = motion.effect.getTiming().duration;
          state.samples = [0, 68, 145, 214, 287].map((time) => {
            for (const animation of motions) animation.currentTime = time;
            return {
              chat: document.querySelector(".chat-main").getBoundingClientRect()
                .width,
              sheet: document
                .querySelector(".chat-info-sheet")
                .getBoundingClientRect().width,
            };
          });
          for (const animation of motions) animation.play();
        }
        document.addEventListener("transitionrun", record);
        return state;
      });
      await page.locator(".peer-pane .peer-close").click();
      await page.waitForFunction((state) => state.duration, closing, {
        timeout: 3000,
      });
      const animation = await closing.jsonValue();
      assert.equal(animation.duration, 290);
      assert.ok(animation.samples[1].chat > animation.samples[0].chat);
      assert.ok(
        animation.samples.every(
          (sample) => Math.abs(sample.sheet - sheetWidth) < 1,
        ),
        JSON.stringify(animation.samples),
      );
      await page.locator(".peer-pane").waitFor({ state: "detached" });
      assert.equal(
        await page.getByLabel("имя", { exact: true }).inputValue(),
        "Черновик при двух панелях",
      );
    } else {
      await page.locator(".peer-pane .peer-close").click();
      await page.locator(".peer-pane").waitFor({ state: "detached" });
      await assertMobileListReturn(page, () =>
        page.getByRole("button", { name: "назад к чатам" }).click(),
      );
      await page.locator(`[data-dialog-id="${directId}"]`).click();
      await page.locator(".conversation-header").waitFor();
      await assertMobileListReturn(page, () =>
        page.locator(".conversation-messages").evaluate((element) => {
          const touch = (x) => ({ identifier: 1, clientX: x, clientY: 215 });
          const dispatch = (type, touches, changedTouches) => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperties(event, {
              touches: { value: touches },
              changedTouches: { value: changedTouches },
            });
            element.dispatchEvent(event);
          };
          dispatch("touchstart", [touch(24)], [touch(24)]);
          dispatch("touchmove", [touch(130)], [touch(130)]);
          dispatch("touchend", [], [touch(205)]);
        }),
      );
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(origin + "/app");
    await page.getByRole("button", { name: "открыть свой профиль" }).click();
    await page.locator(".screen-home .profile-card").waitFor();
    await page
      .getByRole("button", { name: "приватность", exact: true })
      .click();
    await previewCard.waitFor();
    await birthPrivacy.getByRole("radio", { name: "только я" }).click();
    assert.equal(
      await previewCard.evaluate(
        (el) => el.getAnimations({ subtree: true }).length,
      ),
      0,
    );
    await page.locator(".sidebar-heading .heading-back button").click();
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.locator(".screen-home").waitFor();
    await page.getByRole("button", { name: "изменить профиль" }).click();
    await page.locator(".screen-edit").waitFor();
    assert.equal(await page.locator(".title-turn").count(), 0);
    await page.locator(".sidebar-heading .heading-back button").click();
    await page
      .locator(".screen-home .peer-status")
      .getByText("в сети", { exact: true })
      .waitFor();
    suppressReady = true;
    await activeSocket.close({ code: 1001, reason: "test reconnect" });
    await page
      .locator(".screen-home .peer-status")
      .getByText("в сети недавно", { exact: true })
      .waitFor();
    assert.deepEqual(errors, []);
    await context.close();
    console.log(
      `PASS ${mobile ? "mobile" : "desktop"} profile, exact masthead, stable header and draft navigation`,
    );
  }
} finally {
  await browser.close();
}
