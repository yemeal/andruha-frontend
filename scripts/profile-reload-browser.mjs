import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = process.argv[2] ?? "http://127.0.0.1:5187";
const owner = "01941000-0000-7000-8000-000000000001";
const avatar = "01941000-0000-7000-8000-000000000004";
const banner = "01941000-0000-7000-8000-000000000007";
const date = "2026-12-07T04:05:00Z";
const profile = {
  user_id: owner,
  display_name: "Тест",
  username: "reload_test",
  avatar_key: avatar,
  banner: { kind: "file", object_id: banner, poster_id: banner },
  banner_visibility: "ALL",
  status: "ACTIVE",
  version: 1,
};
const saved = {
  dialogId: "01941000-0000-7000-8000-000000000002",
  kind: "SAVED",
  participantIds: [owner],
  createdAt: date,
  lastPosition: 0,
  lastMessage: null,
};
const responses = {
  "/api/v1/auth/me": {
    id: owner,
    email: "sample@example.org",
    role: "USER",
    createdAt: date,
  },
  "/api/v1/profiles/me": profile,
  "/api/v1/profiles/batch": [],
  "/api/v1/settings/me": {
    user_id: owner,
    theme: "dark",
    chat_background: "auto",
    version: 1,
    privacy: {
      who_can_see_avatar: "ALL",
      who_can_see_bio: "ALL",
      who_can_find_by_username: "ALL",
    },
  },
  "/api/v1/dialogues/": { items: [saved], nextCursor: null },
};
const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
});
try {
  for (const mobile of [true, false]) {
    const context = await browser.newContext({
      isMobile: mobile,
      hasTouch: mobile,
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    let requests = { avatar: 0, banner: 0, files: 0 };
    await context.routeWebSocket(/\/ws(?:[/?]|$)/, journalSocket);
    await context.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      for (const kind of ["avatar", "banner"]) {
        if (path === "/api/v1/profiles/" + owner + "/" + kind + "/download") {
          requests[kind]++;
          return route.fulfill({
            json: {
              url: origin + "/art/fox-icon.png?sample=" + kind,
              expiresAt: date,
            },
          });
        }
      }
      if (path === "/api/v1/profiles/me/share-link") return;
      if (path === "/api/v1/auth/logout") return route.fulfill({ status: 204 });
      return route.fulfill({
        status: path in responses ? 200 : 404,
        json: responses[path] ?? { code: "not_found" },
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const cdp = mobile ? await context.newCDPSession(page) : null;
    async function checkPinch() {
      if (!cdp) return;
      await cdp.send("Input.synthesizePinchGesture", {
        x: 175,
        y: 250,
        scaleFactor: 1.75,
        gestureSourceType: "touch",
      });
      assert.equal(await page.evaluate(() => window.visualViewport.scale), 1);
    }
    page.on("request", (r) => {
      if (r.url().includes("?sample=")) requests.files++;
    });
    await page.goto(origin + "/app");
    const title = page.locator(".sidebar-heading h1");
    const center = async () =>
      title.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.top + box.height / 2;
      });
    const observations = [];
    for (let visit = 0; visit < 2; visit++) {
      if (visit) await page.reload();
      const trigger = page.getByRole("button", {
        name: "открыть свой профиль",
      });
      await trigger.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const chats = await center();
      const bottom = await page
        .locator(".chat-sidebar")
        .evaluate((el) => innerHeight - el.getBoundingClientRect().bottom);
      if (!visit) await checkPinch();
      await trigger.click();
      await page.locator(".profile-pane .banner-picture img").first().waitFor();
      await page.locator(".profile-pane .portrait-photo img").first().waitFor();
      const profile = await center();
      if (!visit) await checkPinch();
      const touch = await page
        .locator(".profile-pane .screen-content")
        .first()
        .evaluate((el) => getComputedStyle(el).touchAction);
      await page.getByRole("button", { name: "мой qr-код" }).click();
      await page.locator(".profile-pane [role=status]").first().waitFor();
      const skeletons = await page
        .locator(".profile-pane [role=status] .ui-skeleton")
        .count();
      observations.push({
        mobile,
        visit,
        chats,
        profile,
        bottom,
        touch,
        skeletons,
        ...requests,
      });
    }
    console.table(observations);
    assert.deepEqual(requests, { avatar: 1, banner: 1, files: 2 });
    for (const row of observations) {
      assert.ok(Math.abs(row.chats - row.profile) < 1);
      assert.ok(row.skeletons >= 4);
      if (mobile) {
        assert.ok(row.bottom >= 24);
        assert.equal(row.touch, "pan-y");
      }
    }
    await page.locator(".sidebar-heading .heading-back button").click();
    await page
      .getByRole("button", { name: "выйти из аккаунта", exact: true })
      .click();
    await page.getByRole("button", { name: "выйти", exact: true }).click();
    await page.waitForURL(origin + "/");
    await page.goto(origin + "/app");
    await page.getByRole("button", { name: "открыть свой профиль" }).click();
    await page.locator(".profile-pane .banner-picture img").first().waitFor();
    await page.locator(".profile-pane .portrait-photo img").first().waitFor();
    assert.deepEqual(requests, { avatar: 2, banner: 2, files: 4 });
    console.log("PASS после выхода кэш профиля очищен");
    await context.close();
  }
} finally {
  await browser.close();
}
