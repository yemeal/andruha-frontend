import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { preview } from "vite";

const server = await preview({
  configFile: false,
  build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = server.resolvedUrls.local[0];
const images = process.argv[3];
const id = (n) => "01941000-0000-7000-8000-" + String(n).padStart(12, "0");
const me = id(1),
  peer = id(2),
  sofiaDialogId = id(10);
const date = new Date().toISOString();
const sofia = {
  user_id: id(3),
  display_name: "София Миронова",
  username: "sofia",
  bio: "Рисую лис и собираю маршруты для прогулок по городу.",
  is_verified: true,
  avatar_key: null,
};
const chats = [false, true].map((saved) => {
  const dialogId = id(saved ? 4 : 5);
  const lastMessage = {
    dialogId,
    messageId: id(saved ? 6 : 7),
    clientMessageId: id(saved ? 8 : 9),
    position: 1,
    senderId: saved ? me : peer,
    sentAt: date,
    text: saved ? "Позвать @sofia" : "Эскизы у @Sofia. Ты знаешь @sever?",
    attachmentIds: [],
    version: 1,
    isEdited: false,
    editedAt: null,
    deliveryStatus: "READ",
  };
  return {
    dialogId,
    kind: saved ? "SAVED" : "DIRECT",
    createdAt: date,
    participantIds: saved ? [me] : [me, peer],
    lastPosition: 1,
    lastMessage,
  };
});

async function check(browser, mobile) {
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 360, height: 740 }
      : { width: 1180, height: 760 },
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: mobile ? "dark" : "light",
  });
  page.setDefaultTimeout(5000);
  const errors = [],
    queries = [],
    directRequests = [],
    sent = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.routeWebSocket(/\/ws/, (socket) => {
    const send = (type, payload, requestId) =>
      socket.send(JSON.stringify({ type, payload, requestId }));
    socket.onMessage((data) => {
      const { type, payload, requestId } = JSON.parse(data);
      if (type === "sync.request.v1")
        send(
          "sync.page.v1",
          { items: [], cursor: "sample", hasMore: false },
          requestId,
        );
      if (type === "message.send.v1") {
        sent.push(payload.text);
        send("command.accepted.v1", {}, requestId);
      }
    });
    send("connection.ready.v1", { syncAvailable: true, sendAvailable: true });
  });
  const replies = {
    "/api/v1/auth/me": {
      id: me,
      email: "sample@example.org",
      role: "USER",
      createdAt: date,
    },
    "/api/v1/profiles/me": {
      user_id: me,
      display_name: "Саша",
      version: 1,
      status: "ACTIVE",
    },
    "/api/v1/profiles/batch": [
      { user_id: peer, display_name: "Миша", username: "misha" },
      sofia,
    ],
    "/api/v1/settings/me": { user_id: me, theme: "system", version: 1 },
    "/api/v1/dialogues/": { items: chats, nextCursor: null },
  };
  for (const chat of chats) {
    const path = "/api/v1/dialogues/" + chat.dialogId;
    replies[path] = chat;
    replies[path + "/messages"] = {
      items: [chat.lastMessage],
      nextCursor: null,
    };
  }
  await page.route("**/api/**", (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === "/api/v1/profiles") {
      const name = searchParams.get("username");
      queries.push(name);
      if (name === "sofia") return route.fulfill({ json: sofia });
      return route.fulfill({ status: name === "sever" ? 404 : 503, json: {} });
    }
    if (
      pathname === "/api/v1/dialogues/direct" &&
      route.request().method() === "POST"
    ) {
      const { peerId } = route.request().postDataJSON();
      directRequests.push(peerId);
      if (peerId !== sofia.user_id)
        return route.fulfill({ status: 404, json: {} });
      const dialog = {
        dialogId: sofiaDialogId,
        kind: "DIRECT",
        createdAt: date,
        participantIds: [me, sofia.user_id],
        lastPosition: 0,
        lastMessage: null,
      };
      if (!chats.some((chat) => chat.dialogId === dialog.dialogId))
        chats.push(dialog);
      replies["/api/v1/dialogues/" + dialog.dialogId] = dialog;
      replies["/api/v1/dialogues/" + dialog.dialogId + "/messages"] = {
        items: [],
        nextCursor: null,
      };
      return route.fulfill({ json: { dialog, created: true } });
    }
    return route.fulfill({
      status: pathname in replies ? 200 : 404,
      json: replies[pathname] ?? {},
    });
  });
  const open = async (chat) => {
    await page
      .locator('.chat-item[data-dialog-id="' + chat.dialogId + '"]')
      .click();
    await page.locator(".message-mention").first().waitFor();
    await page
      .locator(".chat-avatar-transition")
      .waitFor({ state: "detached" });
    assert.equal(
      await page.locator(".message-text").first().textContent(),
      chat.lastMessage.text,
    );
  };
  const card = page.getByRole("tooltip");
  const show = async (tag, text) => {
    const button = page.getByRole("button", { name: tag, exact: true });
    if (mobile) await button.tap();
    else await button.hover();
    await card.getByText(text, { exact: true }).waitFor();
    await page
      .locator(".mention-glass-enter-active")
      .waitFor({ state: "detached" });
    const rect = await card.boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(
      rect.x >= 0 &&
        rect.x + rect.width <= width &&
        rect.y >= 0 &&
        rect.y + rect.height <= height,
    );
  };
  const dismiss = async () => {
    if (mobile) await page.touchscreen.tap(155, 255);
    else await page.mouse.move(10, 10);
    await card.waitFor({ state: "detached" });
  };
  const shot = async (state) => {
    if (images)
      await page.screenshot({
        path: join(images, (mobile ? "mobile-" : "desktop-") + state + ".png"),
      });
  };
  await page.goto(origin + "app");
  await open(chats[0]);
  assert.deepEqual(queries, []);
  const transitions = await page.evaluateHandle(() => {
    const phases = [];
    document.addEventListener("transitionrun", (event) => {
      if (
        event.propertyName !== "transform" ||
        !event.target.matches(".mention-preview")
      )
        return;
      phases.push(
        event.target.classList.contains("mention-glass-enter-active")
          ? "enter"
          : "leave",
      );
    });
    return phases;
  });
  await show("@Sofia", sofia.display_name);
  await card.getByText(sofia.bio).waitFor();
  await card.locator(".verified").waitFor();
  assert.match(
    await card.evaluate((el) => getComputedStyle(el).backdropFilter),
    /blur/,
  );
  await shot("profile");
  if (!mobile) {
    await card.hover();
    await page.waitForTimeout(250);
    assert.ok(await card.isVisible());
  }
  await dismiss();
  assert.deepEqual(await transitions.jsonValue(), ["enter", "leave"]);
  await show("@Sofia", sofia.display_name);
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await show("@sever", "такого профиля нет");
  await shot("missing");
  await dismiss();
  await show("@sever", "такого профиля нет");
  await dismiss();
  assert.deepEqual(queries, ["sofia", "sever"]);
  if (mobile) await page.locator(".mobile-back").click();
  await open(chats[1]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const previous = await transitions.jsonValue();
  await show("@sofia", sofia.display_name);
  await dismiss();
  assert.deepEqual(await transitions.jsonValue(), previous);
  assert.deepEqual(queries, ["sofia", "sever"]);
  const input = page.locator("#message-input");
  const message = "Напиши @north или на mail@example.org";
  await input.fill(message);
  await input.press("Enter");
  await show("@north", "не удалось загрузить профиль");
  assert.deepEqual(sent, [message]);
  assert.equal(await page.locator(".message-mention").count(), 2);
  await dismiss();
  await show("@north", "не удалось загрузить профиль");
  assert.deepEqual(queries, ["sofia", "sever", "north", "north"]);
  await dismiss();
  await show("@sofia", sofia.display_name);
  const sofiaMention = page.getByRole("button", {
    name: "@sofia",
    exact: true,
  });
  if (mobile) await sofiaMention.tap();
  else await sofiaMention.click();
  await page.waitForFunction(
    (dialogId) =>
      document
        .querySelector(".chat-item.active")
        ?.getAttribute("data-dialog-id") === dialogId,
    sofiaDialogId,
  );
  await card.waitFor({ state: "detached" });
  assert.deepEqual(directRequests, [sofia.user_id]);
  assert.deepEqual(queries, ["sofia", "sever", "north", "north"]);
  await page.goto(origin + "design-book/index.html#mentions");
  await show("@sofia", sofia.display_name);
  await dismiss();
  await show("@sever", "такого профиля нет");
  assert.deepEqual(errors, []);
  console.log(
    mobile ? "Телефон" : "Десктоп",
    "— отправка, оба чата, кэш и ошибки",
    queries,
  );
  await page.close();
}

const browser = await chromium.launch();
try {
  await check(browser, false);
  await check(browser, true);
} finally {
  await browser.close();
  await server.close();
}
