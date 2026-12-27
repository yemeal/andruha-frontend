import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = process.argv[2] ?? "http://127.0.0.1:5187";
const id = (n) => "01941000-0000-7000-8000-" + String(n).padStart(12, "0");
const me = id(1),
  peer = id(2);
const createdAt = "2026-12-07T04:05:00Z";
const owner = {
  user_id: me,
  display_name: "Миша",
  username: "misha",
  status: "ACTIVE",
  version: 1,
};
const person = {
  ...owner,
  user_id: peer,
  display_name: "Саша",
  username: "sasha",
  bio: "Гуляю по городу",
};
const saved = {
  dialogId: id(3),
  createdAt,
  kind: "SAVED",
  participantIds: [me],
  lastPosition: 0,
  lastMessage: null,
};
const direct = {
  ...saved,
  dialogId: id(4),
  kind: "DIRECT",
  participantIds: [me, peer],
};
const group = {
  dialogId: id(5),
  createdAt,
  kind: "GROUP",
  participantIds: [me, peer],
  ownerId: me,
  title: "Поход",
  version: 1,
};
const message = {
  dialogId: group.dialogId,
  messageId: id(6),
  clientMessageId: id(7),
  position: 1,
  senderId: me,
  sentAt: createdAt,
  text: "Позвать @sasha",
  attachmentIds: [],
  version: 1,
  isEdited: false,
  editedAt: null,
  deliveryStatus: "READ",
};
const card = { ...group, group, lastPosition: 1, lastMessage: message };
const empty = { items: [], nextCursor: null };
const dialogs = "/api/v1/dialogues/";
const profiles = "/api/v1/profiles";
const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
});

async function check(mobile) {
  const context = await browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: mobile ? "reduce" : "no-preference",
  });
  const gates = new Map();
  function hold(key) {
    const { promise, resolve } = Promise.withResolvers();
    gates.set(key, promise);
    return () => {
      gates.delete(key);
      resolve();
    };
  }
  const own = hold(profiles + "/me");
  const batch = hold(profiles + "/batch");
  const read = hold(profiles + "/" + peer);
  const materials = hold(dialogs + direct.dialogId + "/shared");
  const history = hold(dialogs + saved.dialogId + "/messages");
  const mention = hold(profiles);
  const readers = hold(
    dialogs + group.dialogId + "/messages/" + message.messageId + "/readers",
  );
  const data = {
    "/api/v1/auth/me": {
      id: me,
      email: "sample@example.org",
      role: "USER",
      createdAt,
    },
    "/api/v1/settings/me": {
      user_id: me,
      theme: mobile ? "light" : "dark",
      privacy: {
        who_can_see_avatar: "ALL",
        who_can_see_bio: "ALL",
        who_can_find_by_username: "ALL",
      },
      version: 1,
    },
    [profiles]: person,
    [profiles + "/me"]: owner,
    [profiles + "/batch"]: [owner, person],
    [profiles + "/" + peer]: person,
    [dialogs]: { items: [saved, direct, card], nextCursor: null },
    [dialogs + direct.dialogId + "/shared"]: empty,
    [dialogs + group.dialogId + "/messages/" + message.messageId + "/readers"]:
      empty,
  };
  for (const chat of [saved, direct, card]) {
    data[dialogs + chat.dialogId] = chat;
    data[dialogs + chat.dialogId + "/messages"] = {
      ...empty,
      items: chat.lastMessage ? [chat.lastMessage] : [],
    };
  }
  await context.routeWebSocket(/\/ws(?:[/?]|$)/, journalSocket);
  let profileAttempts = 0;
  let peerRequests = 0;
  await context.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === profiles + "/" + peer) peerRequests++;
    await gates.get(path);
    if (path === profiles + "/me" && !profileAttempts++)
      return route.fulfill({ status: 503, json: { code: "unavailable" } });
    return route.fulfill({
      status: path in data ? 200 : 404,
      json: data[path] ?? { code: "not_found" },
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(7500);
  const open = (chat) =>
    page.locator('[data-dialog-id="' + chat.dialogId + '"]').click();
  const back = async () => {
    if (mobile) await page.locator(".mobile-back").click();
  };
  await page.goto(origin + "/app");
  const trigger = page.getByRole("button", { name: "открыть свой профиль" });
  const pending = page.locator(".profile-slot .profile-skeleton");
  await trigger.click();
  await pending.waitFor();
  assert.equal(await pending.locator(".menu .row").count(), 4);
  const cover = await pending.locator(".banner-picture").boundingBox();
  assert.ok(Math.abs(cover.width / cover.height - 8 / 3) < 0.02);
  await page.locator(".heading-back button").click();
  await pending.waitFor({ state: "detached" });
  await trigger.click();
  await pending.waitFor();
  own();
  await page.getByRole("button", { name: "повторить", exact: true }).click();
  await page.locator(".screen-home .profile-information").waitFor();
  await page.locator(".heading-back button").click();
  await page.locator(".profile-slot").waitFor({ state: "detached" });
  await open(direct);
  await page.locator(".chat-summary").click();
  await page.locator(".peer-pane .profile-skeleton").waitFor();
  const tabs = page.locator(".peer-pane .shared-menu");
  const skeleton = page.locator(".peer-pane .content-skeleton");
  await skeleton.waitFor();
  assert.equal(await skeleton.locator(".skeleton-tile").count(), 9);
  batch();
  await page.locator(".peer-pane .profile-information").waitFor();
  await page.locator(".chat-info-sheet").evaluate(async (el) => {
    await Promise.allSettled(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.effect.getTiming().iterations !== Infinity)
        .map((a) => a.finished),
    );
  });
  assert.equal(await page.locator(".peer-pane .profile-skeleton").count(), 0);
  const before = await tabs.boundingBox();
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === profiles + "/" + peer,
  );
  read();
  await (await response).finished();
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  assert.equal(peerRequests, 1);
  assert.ok(Math.abs((await tabs.boundingBox()).y - before.y) < 1);
  for (const [kind, name] of [
    ["file", "файлы"],
    ["link", "ссылки"],
  ]) {
    await page.getByRole("radio", { name }).click();
    const rows = page.locator(
      '.peer-pane [data-kind="' + kind + '"] .skeleton-item',
    );
    await rows.first().waitFor();
    assert.equal(await rows.count(), 3);
    assert.equal((await rows.first().boundingBox()).height, 61);
  }
  materials();
  await page.locator(".peer-pane .shared-empty").waitFor();
  await page.locator(".peer-close").click();
  await page.locator(".peer-pane").waitFor({ state: "detached" });
  await back();
  await open(saved);
  await page.locator(".conversation-search").click();
  await page.locator('.saved-search-dialog [data-kind="search"]').waitFor();
  assert.equal(
    await page.locator(".saved-search-dialog .avatar-skeleton").count(),
    0,
  );
  history();
  await page
    .locator('.saved-search-dialog [data-kind="search"]')
    .waitFor({ state: "detached" });
  await page.locator(".saved-search-close").click();
  await back();
  await open(card);
  const username = page.locator(".message-mention").first();
  if (mobile) await username.tap();
  else await username.hover();
  const tooltip = page.getByRole("tooltip");
  await tooltip.locator('[data-kind="mention"] .skeleton-bio').waitFor();
  mention();
  await tooltip.getByText(person.bio).waitFor();
  await page.locator("#message-input").click();
  await tooltip.waitFor({ state: "detached" });
  await page.locator(".message-bubble").first().click({ button: "right" });
  await page
    .getByText("кто прочитал", { exact: true })
    .filter({ visible: true })
    .click();
  const names = page.locator('dialog[open] [data-kind="readers"]');
  await names.waitFor();
  assert.equal(await names.locator(".avatar-skeleton").count(), 2);
  assert.equal(await names.locator(".preview-skeleton").count(), 0);
  readers();
  await page.getByText("пока никто не прочитал.").waitFor();
  const dev = await page.locator('script[src="/@vite/client"]').count();
  await page.goto(
    origin + (dev ? "/docs" : "") + "/design-book/index.html#skeletons",
  );
  await page.locator("#loading-peer .skeleton-tile").first().waitFor();
  await page.locator('#skeletons input[value="dark"]').check();
  assert.equal(
    await page
      .locator("#skeletons .loading-samples")
      .first()
      .getAttribute("data-theme"),
    "dark",
  );
  await page.locator('#loading-peer input[value="file"]').check();
  await page.locator('#loading-peer [data-kind="file"]').waitFor();
  assert.equal(await page.locator("#loading-mention .skeleton-bio").count(), 1);
  assert.equal(
    await page
      .locator("#skeletons .ui-pending")
      .evaluateAll((nodes) =>
        nodes.some((node) => node.scrollWidth > node.clientWidth + 1),
      ),
    false,
  );
  const motion = await page
    .locator("#loading-owner .ui-skeleton")
    .first()
    .evaluate((el) => getComputedStyle(el, "::after").animationName);
  assert.equal(motion, mobile ? "none" : "skeleton-sheen");
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    "PASS",
    mobile ? "mobile" : "desktop",
    "profiles, materials, search, mentions, readers, design book",
  );
}
try {
  await check(false);
  await check(true);
} finally {
  await browser.close();
}
