import { mkdir, writeFile } from "node:fs/promises";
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
const initialGroup = {
  dialogId: id(5),
  createdAt,
  kind: "GROUP",
  participantIds: [me, peer],
  ownerId: me,
  title: "Поход",
  version: 1,
};
const message = {
  dialogId: initialGroup.dialogId,
  messageId: id(6),
  clientMessageId: id(7),
  position: 1,
  senderId: peer,
  sentAt: createdAt,
  text: "Позвать @sasha",
  attachmentIds: [],
  version: 1,
  isEdited: false,
  editedAt: null,
  deliveryStatus: "READ",
};
const empty = { items: [], nextCursor: null };
const dialogs = "/api/v1/dialogues/";
const profiles = "/api/v1/profiles";
const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
});

async function check(mobile, member = false) {
  const group = { ...initialGroup };
  const card = { ...group, group, lastPosition: 1, lastMessage: message };
  const context = await browser.newContext({
    viewport: mobile
      ? member
        ? { width: 320, height: 680 }
        : { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: member ? "reduce" : "no-preference",
  });
  const extra = ["Лиза", "Роман", "Маша", "Алексей", "Даша", "Костя"].map(
    (display_name, i) => ({
      ...owner,
      user_id: id(i + 10),
      display_name,
      username: ["liza", "roman", "masha", "alex", "dasha", "kostya"][i],
    }),
  );
  Object.assign(person, {
    banner: { kind: "collection", key: "banner-04" },
    avatar_key: id(90),
  });
  group.ownerId = member ? extra[0].user_id : me;
  group.description =
    "Ходим в горы по выходным. Здесь выбираем маршруты и делимся фотографиями.";
  if (member) {
    group.banner = { kind: "file", object_id: id(71), poster_id: id(72) };
    group.avatarObjectId = id(73);
    group.description =
      "План похода и список снаряжения\nhttps://example.org/hike\n" +
      "Встречаемся в субботу у вокзала. ".repeat(6);
  }
  group.participantIds = [me, peer, ...extra.map((p) => p.user_id)];
  card.participantIds = group.participantIds;
  const data = {
    "/api/v1/auth/me": {
      id: me,
      email: "sample@example.org",
      role: "USER",
      createdAt,
    },
    "/api/v1/settings/me": {
      user_id: me,
      theme: member ? "light" : "dark",
      privacy: {
        who_can_see_avatar: "ALL",
        who_can_see_bio: "ALL",
        who_can_find_by_username: "ALL",
      },
      version: 1,
    },
    [profiles + "/me"]: owner,
    [profiles + "/batch"]: [owner, person, ...extra],
    [profiles + "/" + peer]: person,
    [profiles + "/" + peer + "/avatar/download"]: {
      url: origin + "/art/fox-front.webp",
      expiresAt: new Date(Date.now() + 90000).toISOString(),
    },
    [dialogs]: { items: [saved, direct, card], nextCursor: null },
  };
  for (const chat of [saved, direct, card]) {
    data[dialogs + chat.dialogId] = chat;
    data[dialogs + chat.dialogId + "/messages"] = {
      ...empty,
      items: chat.lastMessage ? [chat.lastMessage] : [],
    };
  }
  await context.routeWebSocket(/\/ws(?:[/?]|$)/, journalSocket);
  const hits = [],
    errors = [];

  const directRequests = [],
    changes = [];
  const tickets = [];
  const mediaGets = [];
  const avatarPath = "/art/fox-icon.png?group-avatar";
  const posterPath = "/art/fox-plane-480.webp?group-poster";
  const operations = [];
  context.on("request", (request) => {
    if (request.url() === origin + avatarPath) mediaGets.push("avatar");
    if (request.url() === origin + posterPath) mediaGets.push("poster");
  });
  await context.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    const root = dialogs + group.dialogId;
    if (
      path === root + "/avatar/download" ||
      path === root + "/banner/download"
    ) {
      const avatar = path.endsWith("avatar/download");
      tickets.push(avatar ? "avatar" : url.searchParams.get("objectId"));
      return route.fulfill({
        json: {
          url: origin + (avatar ? avatarPath : posterPath),
          expiresAt: new Date(Date.now() + 90000).toISOString(),
        },
      });
    }
    if (path === root + "/ownership" || path.startsWith(root + "/members/")) {
      operations.push([
        req.method(),
        path,
        req.postData() && req.postDataJSON(),
      ]);
      if (path.endsWith("ownership")) {
        group.ownerId = req.postDataJSON().newOwnerId;
        group.version++;
        return route.fulfill({ json: group });
      }
      group.participantIds = group.participantIds.filter(
        (uid) => uid !== path.split("/").at(-1),
      );
      card.participantIds = group.participantIds;
      group.version++;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/shared")) {
      hits.push(url.searchParams.get("type"));
      return route.fulfill({ json: empty });
    }
    if (path === dialogs + "direct") {
      directRequests.push(req.postDataJSON().peerId);
      return route.fulfill({ json: { dialog: direct, created: false } });
    }
    if (
      path === dialogs + group.dialogId + "/group" &&
      req.method() === "PATCH"
    ) {
      const change = req.postDataJSON();
      changes.push(change);
      Object.assign(group, change, { version: group.version + 1 });
      return route.fulfill({ json: group });
    }
    return route.fulfill({
      status: path in data ? 200 : 404,
      json: data[path] ?? { code: "not_found" },
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.goto(origin + "/app");
  await page.locator('[data-dialog-id="' + group.dialogId + '"]').click();
  await page.locator(".chat-summary").click();
  const panel = page.locator(".info-pane"),
    row = panel.locator('[data-member="' + peer + '"]');
  await row.waitFor();
  const output = process.env.GROUP_CAPTURES;
  const shot = async (name, subject = panel) => {
    if (!output) return;
    await mkdir(output, { recursive: true });
    await page.waitForTimeout(475);
    const clip = await subject.boundingBox();
    const session = await context.newCDPSession(page);
    const result = await session.send("Page.captureScreenshot", {
      format: "webp",
      quality: 94,
      clip: { ...clip, scale: 1 },
    });
    await writeFile(
      output + "/" + name + ".webp",
      Buffer.from(result.data, "base64"),
    );
    await session.detach();
  };
  const label = mobile
    ? member
      ? "member-mobile"
      : "group-mobile"
    : "group-panel";
  if (member) {
    const checkMedia = async () => {
      await panel
        .locator(".group-portrait .banner-picture img.banner-ready")
        .waitFor();
      await panel
        .locator(".group-portrait .portrait-photo img.photo-ready")
        .waitFor();
      assert.deepEqual(tickets.slice().sort(), [id(72), "avatar"]);
      assert.deepEqual(mediaGets.slice().sort(), ["avatar", "poster"]);
    };
    await checkMedia();
    await page.reload();
    await page.locator('[data-dialog-id="' + group.dialogId + '"]').click();
    await page.locator(".chat-summary").click();
    await row.waitFor();
    await checkMedia();
  }
  if (!member) await row.locator("img.photo-ready").waitFor();
  await shot(label);
  assert.deepEqual(hits, []);
  assert.equal(await panel.locator(".roster .row-arrow").count(), 0);
  assert.equal(await panel.locator(".person-row").count(), 8);
  assert.equal(
    await panel.locator(".group-description .bio").textContent(),
    group.description,
  );
  if (member) {
    await panel.getByText("ещё", { exact: true }).click();
    assert.equal(
      await panel.locator(".group-description a").getAttribute("href"),
      "https://example.org/hike",
    );
    await panel.getByText("свернуть", { exact: true }).click();
  }
  const tab = (name) =>
    panel.locator(".segmented-option").filter({ hasText: name }).click();
  await tab("медиа");
  await panel.locator(".shared-empty").waitFor();
  await tab("люди");
  await row.waitFor();
  await tab("медиа");
  await panel.locator(".shared-empty").waitFor();
  await tab("люди");
  await row.waitFor();
  assert.deepEqual(hits, ["media"]);
  const checkTitle = async () =>
    assert.ok(
      await panel
        .locator(".panel-top h1")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  await panel.locator(".invite-button").click();
  await panel.locator(".group-invite").waitFor();
  await checkTitle();
  if (!mobile) await shot("invite");
  if (mobile) await page.goBack();
  else await panel.locator(".peer-close").click();
  await row.waitFor();
  await panel.locator(".group-edit").click();
  await panel.locator("#group-title").waitFor();
  await checkTitle();
  assert.equal(
    await panel.locator("#group-description").count(),
    member ? 0 : 1,
  );
  if (!mobile) await shot("group-settings");
  if (member) await panel.locator(".peer-close").click();
  else {
    await panel.locator("#group-description").fill("");
    await panel.getByRole("button", { name: "сохранить", exact: true }).click();
    await panel.locator(".group-description").waitFor({ state: "detached" });
    assert.deepEqual(changes, [{ description: null }]);
  }
  await row.waitFor();
  if (mobile) {
    await row.scrollIntoViewIfNeeded();
    const box = await row.boundingBox(),
      session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + 90, y: box.y + 25 }],
    });
    await page.waitForTimeout(610);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await session.detach();
  } else await row.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "действия с участником" });
  await menu.waitFor();
  assert.equal(await menu.getByRole("menuitem").count(), member ? 1 : 2);
  assert.deepEqual(directRequests, []);
  if (!mobile) await shot("transfer");
  await menu.getByText("исключить из группы").click();
  const confirm = panel.locator("dialog[open]");
  await confirm.waitFor();
  if (!mobile) await shot("group-confirm", confirm);
  await confirm.getByText("отмена").click();
  await confirm.waitFor({ state: "hidden" });
  assert.deepEqual(operations, []);
  if (!member) {
    await row.press("Shift+F10");
    await menu.getByText("передать владение").click();
    await confirm.waitFor();
    await confirm
      .getByRole("button", { name: "передать владение", exact: true })
      .click();
    await row.locator(".role-label").waitFor();
    assert.deepEqual(operations, [
      ["POST", dialogs + group.dialogId + "/ownership", { newOwnerId: peer }],
    ]);
  } else {
    const other = panel.locator('[data-member="' + extra[1].user_id + '"]');
    await other.scrollIntoViewIfNeeded();
    await other.press("Shift+F10");
    await menu.getByText("исключить из группы").click();
    await confirm
      .getByRole("button", { name: "исключить", exact: true })
      .click();
    await other.waitFor({ state: "detached" });
    assert.deepEqual(operations, [
      [
        "DELETE",
        dialogs + group.dialogId + "/members/" + extra[1].user_id,
        null,
      ],
    ]);
  }
  if (!mobile) {
    await panel.locator(".peer-close").click();
    await panel.waitFor({ state: "detached" });
    await page.locator(".sender-avatar").first().click();
    await panel.locator(".person-portrait .bio").waitFor();
    await panel.locator(".person-portrait img.photo-ready").waitFor();
    await shot("member");
    await panel.locator(".peer-close").click();
    await panel.waitFor({ state: "detached" });
    await page.locator(".chat-summary").click();
    await row.waitFor();
  }
  if (mobile) await row.tap();
  else await row.click();
  await panel.waitFor({ state: "detached" });
  assert.deepEqual(directRequests, [peer]);
  assert.deepEqual(errors, []);
  console.log(label, "OK");
  await context.close();
}
try {
  await check(false);
  await check(true);
  await check(true, true);
} finally {
  await browser.close();
}
