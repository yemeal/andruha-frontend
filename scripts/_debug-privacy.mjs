import { chromium } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = "http://127.0.0.1:5175";
const userId = "01941000-0000-7000-8000-000000000001";
const date = "2026-12-07T04:05:00Z";
const profile = {
  user_id: userId,
  display_name: "Тестовый пользователь",
  username: "profile_test",
  bio: "Снимаю на плёнку. Иногда на телефон.",
  avatar_key: "01941000-0000-7000-8000-000000000004",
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
const responses = {
  "/api/v1/auth/me": { id: userId, email: "profile_test@example.test", role: "USER" },
  "/api/v1/profiles/me": profile,
  "/api/v1/settings/me": settings,
  "/api/v1/profiles/batch": [profile],
  "/api/v1/dialogues/": {
    items: [
      {
        dialogId: "01941000-0000-7000-8000-000000000002",
        kind: "SAVED",
        participantIds: [userId],
        createdAt: date,
        lastPosition: 0,
        lastMessage: null,
      },
    ],
    nextCursor: null,
  },
  [`/api/v1/profiles/${userId}/avatar/download`]: {
    url: origin + "/art/fox-icon.png",
    expiresAt: date,
  },
  "/api/v1/profiles/me/avatar/source/download": {
    url: origin + "/art/fox-icon.png",
    expiresAt: date,
  },
  "/api/v1/profiles/me/share-link": { username: "profile_test", v: "a".repeat(64) },
};
async function sampleSectionResize(section, trigger, expands) {
  const before = (await section.boundingBox()).height;
  await trigger.click();
  const result = await section.evaluate((element) => {
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      for (const animation of parent.getAnimations()) {
        if (
          animation.effect?.getKeyframes().some((frame) => frame.height)
        )
          animation.cancel();
      }
    }
    const animations = element.getAnimations().map((a) => ({
      state: a.playState,
      frames: a.effect?.getKeyframes().map((f) => f.height),
    }));
    const motion = element
      .getAnimations()
      .find((animation) =>
        animation.effect?.getKeyframes().some((frame) => frame.height),
      );
    if (!motion) return { animations };
    motion.pause();
    const duration = motion.effect.getTiming().duration;
    const heights = [0, duration / 4, duration * 0.78, duration - 1].map(
      (time) => {
        motion.currentTime = time;
        return element.getBoundingClientRect().height;
      },
    );
    motion.finish();
    return { animations, duration, heights };
  });
  console.log(
    expands ? "expand" : "collapse",
    "before",
    before,
    JSON.stringify(result),
  );
}
const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    reducedMotion: "no-preference",
  });
  await context.routeWebSocket(/\/ws(?:[/?]|$)/, (ws) => journalSocket(ws));
  await context.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    return route.fulfill({
      status: path in responses ? 200 : 404,
      json: responses[path] ?? { code: "not_found" },
    });
  });
  const page = await context.newPage();
  await page.goto(`${origin}/app`);
  await page.getByRole("button", { name: "открыть свой профиль" }).click();
  await page.locator(".screen-home").waitFor();
  await page.locator(".profile-entrance-enter-active").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "приватность", exact: true }).click();
  const previewInfo = page.locator(".screen-privacy .profile-card .profile-information");
  await previewInfo.waitFor();
  await page.waitForTimeout(600);
  const birthPrivacy = page.getByRole("radiogroup", { name: "день рождения" });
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
  await context.close();
} finally {
  await browser.close();
}
