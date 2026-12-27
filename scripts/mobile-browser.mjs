import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { preview } from "vite";

// Локальная сборка, без настоящего API, учётных записей и хранилища.
const server = await preview({
  configFile: false,
  build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = server.resolvedUrls.local[0];
const images = process.argv[3];
const id = (n) => "01941000-0000-7000-8000-" + String(n).padStart(12, "0");
const user = id(1),
  peer = id(2);
const date = new Date().toISOString();
const person = {
  user_id: peer,
  display_name: "Миша",
  username: "misha",
  bio: "Фотографирую город",
  avatar_key: null,
  is_verified: false,
};
const self = {
  user_id: user,
  display_name: "Саша",
  username: "sasha",
  status: "ACTIVE",
  version: 1,
  bio: "На связи",
};
const message = {
  messageId: id(10),
  clientMessageId: id(11),
  senderId: user,
  dialogId: id(4),
  position: 1,
  text: "Увидимся в субботу?",
  sentAt: date,
  isEdited: false,
  editedAt: null,
  version: 1,
  deliveryStatus: "READ",
  attachmentIds: [],
};
const saved = {
  dialogId: id(3),
  kind: "SAVED",
  participantIds: [user],
  createdAt: date,
  lastPosition: 0,
  lastMessage: null,
};
const direct = {
  ...saved,
  dialogId: id(4),
  kind: "DIRECT",
  participantIds: [user, peer],
  lastPosition: 1,
  lastMessage: message,
};
const group = {
  ...saved,
  dialogId: id(5),
  kind: "GROUP",
  participantIds: [user, peer],
};
group.group = {
  dialogId: group.dialogId,
  kind: group.kind,
  title: "Прогулки",
  ownerId: user,
  createdAt: date,
  version: 1,
  participantIds: group.participantIds,
  avatarObjectId: null,
};
const cards = [direct, group, saved];
const attachments = [id(51), id(52)].map((objectId, i) => ({
  objectId,
  mediaType: "image/png",
  fileName: "photo-" + i + ".png",
  sizeBytes: 1220,
}));
const album = {
  ...message,
  messageId: id(12),
  clientMessageId: id(13),
  dialogId: group.dialogId,
  text: null,
  attachments,
  attachmentIds: attachments.map((a) => a.objectId),
};
group.lastPosition = 1;
group.lastMessage = album;
const dialogs = "/api/v1/dialogues/";
const replies = {
  "/api/v1/auth/me": {
    id: user,
    email: "sample@example.org",
    role: "USER",
    createdAt: date,
  },
  "/api/v1/profiles/me": self,
  "/api/v1/profiles/batch": [person],
  ["/api/v1/profiles/" + peer]: person,
  "/api/v1/settings/me": {
    user_id: user,
    theme: "system",
    chat_background: "auto",
    privacy: {
      who_can_see_avatar: "ALL",
      who_can_see_bio: "ALL",
      who_can_find_by_username: "ALL",
    },
    version: 1,
  },
  [dialogs]: { items: cards, nextCursor: null },
  [dialogs + "direct"]: { dialog: direct, created: false },
};
for (const card of cards) {
  const path = dialogs + card.dialogId;
  replies[path] = card;
  replies[path + "/messages"] = {
    items: card.lastMessage ? [card.lastMessage] : [],
    nextCursor: null,
  };
}
const gates = new Map();
function hold(path) {
  let release;
  gates.set(
    path,
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  return release;
}
const showList = hold(dialogs);
const showProfile = hold("/api/v1/profiles/me");
const showMessages = hold(dialogs + direct.dialogId + "/messages");
const showPresence = hold("presence");

let browser, page;
try {
  if (images) await mkdir(images, { recursive: true });
  browser = await chromium.launch({
    channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
  });
  page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "light",
    serviceWorkers: "block",
  });
  const errors = [];
  const sent = Promise.withResolvers();
  const refreshedPresence = Promise.withResolvers();
  let watches = 0;
  let pushPresence;
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  page.setDefaultTimeout(5000);
  let guest = false;
  const ticket = (key) => ({
    url: origin + "art/fox-front.webp?media=" + encodeURIComponent(key),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(origin).origin) return route.abort();
    const path = url.pathname;
    if (path === dialogs + group.dialogId + "/attachments/thumbnails")
      return route.fulfill({
        json: route
          .request()
          .postDataJSON()
          .map(({ objectId }) => ticket(objectId)),
      });
    if (path.endsWith("/shared"))
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith("/download"))
      return route.fulfill({ json: ticket(path) });
    if (!path.startsWith("/api/")) return route.continue();
    if (
      path === dialogs + direct.dialogId + "/messages/" + message.messageId &&
      route.request().method() === "PATCH"
    )
      return route.fulfill({
        json: {
          ...message,
          text: route.request().postDataJSON().text,
          version: 2,
          isEdited: true,
          editedAt: new Date().toISOString(),
        },
      });
    if (path.endsWith("/auth/register"))
      return route.fulfill({ status: 201, json: { userId: user } });
    if (path.endsWith("/auth/login")) {
      guest = false;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/auth/logout")) {
      guest = true;
      return route.fulfill({ status: 204 });
    }
    if (guest && path.endsWith("/auth/me"))
      return route.fulfill({ status: 403, json: { code: "forbidden" } });
    await gates.get(path);
    await route.fulfill({
      status: path in replies ? 200 : 404,
      json: replies[path] ?? { code: "not_found" },
    });
  });
  await page.routeWebSocket(/.*/, (socket) => {
    const send = (frame) => socket.send(JSON.stringify(frame));
    socket.onMessage(async (data) => {
      const frame = JSON.parse(data);
      if (frame.type === "message.send.v1") {
        sent.resolve(frame.payload.text);
        return send({
          type: "command.accepted.v1",
          requestId: frame.requestId,
        });
      }
      if (frame.type === "sync.request.v1")
        return send({
          type: "sync.page.v1",
          requestId: frame.requestId,
          payload: { items: [], cursor: "sample", hasMore: false },
        });
      if (frame.type !== "presence.watch.v1" || !frame.payload.dialogId) return;
      await gates.get("presence");
      watches++;
      pushPresence = (online) =>
        send({
          type: "presence.changed.v1",
          payload: {
            dialogId: frame.payload.dialogId,
            userId: peer,
            online,
            lastSeenAt: null,
          },
        });
      send({
        type: "presence.snapshot.v1",
        requestId: frame.requestId,
        payload: {
          dialogId: frame.payload.dialogId,
          items: [
            {
              userId: peer,
              online: true,
              lastSeenAt: null,
              expiresInMs: 10000,
            },
          ],
        },
      });
      if (watches === 2) refreshedPresence.resolve();
    });
    send({
      type: "connection.ready.v1",
      payload: {
        presenceAvailable: true,
        syncAvailable: true,
        sendAvailable: true,
      },
    });
  });
  const find = (selector) => page.locator(selector);
  const visible = (selector) => find(selector).first().waitFor();
  const gone = (selector) =>
    find(selector).first().waitFor({ state: "hidden" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const input = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) =>
    input.send("Input.dispatchTouchEvent", { type, touchPoints });
  const tap = (selector) =>
    (typeof selector === "string" ? find(selector) : selector).tap();
  const open = async (card) => {
    await tap('.chat-item[data-dialog-id="' + card.dialogId + '"]');
    await visible(".chat-summary");
    await settle();
  };
  async function settle() {
    await page.waitForFunction(
      () =>
        !document
          .getAnimations()
          .some(
            (a) =>
              a.playState === "running" &&
              a.effect?.getTiming().iterations !== Infinity &&
              (a instanceof CSSTransition ||
                ["chat-fade-in", "load-appear"].includes(a.animationName)),
          ),
    );
  }
  async function shot(key) {
    await settle();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      key + " выходит за ширину экрана",
    );
    if (images) await page.screenshot({ path: join(images, key + ".png") });
  }
  async function swipe(
    x = 34,
    y = 430,
    dx = 210,
    dy = 2,
    { cancel = false, hold = false } = {},
  ) {
    await settle();
    await touch("touchStart", [{ x, y }]);
    for (let i = 1; i <= 5; i++)
      await touch("touchMove", [{ x: x + (dx * i) / 5, y: y + (dy * i) / 5 }]);
    if (cancel) {
      await visible(".swiping-chat");
      if (images) await page.screenshot({ path: join(images, "11-swipe.png") });
    }
    // Удержание имитирует остановку пальца до отпускания.
    if (hold) await page.waitForTimeout(120);
    await touch(cancel ? "touchCancel" : "touchEnd", []);
    await settle();
  }

  async function checkScrollBoundary(selector) {
    // Имитируем доступную прокрутку документа за краем экрана iOS.
    const overflow = await page.addStyleTag({
      content: "body::after { content: ''; display: block; height: 110vh }",
    });
    const area = await find(selector).boundingBox();
    const x = area.x + area.width / 2;
    const y = area.y + area.height / 2;
    await swipe(x, y, 0, -150, { hold: true });
    assert.equal(await page.evaluate(() => scrollY), 0, selector);
    // У длинного списка тот же жест должен прокручивать содержимое.
    const tail = await page.addStyleTag({
      content:
        selector +
        "::after { content: ''; display: block; height: 110vh; flex: none }",
    });
    await find(selector).evaluate((list) => (list.scrollTop = 0));
    await swipe(x, y, 0, -150, { hold: true });
    assert.ok(
      await find(selector).evaluate((list) => list.scrollTop > 0),
      selector,
    );
    assert.equal(await page.evaluate(() => scrollY), 0, selector);
    await tail.evaluate((el) => el.remove());
    await overflow.evaluate((el) => el.remove());
  }

  async function checkKeyboard() {
    const frames = await page.evaluate(async () => {
      const field = document.querySelector("#message-input");
      const bounds = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const viewport = window.visualViewport;
      const full = viewport.height;
      const frame = () => new Promise(requestAnimationFrame);
      async function sample(height, offsetTop, event, visibleTop = offsetTop) {
        Object.defineProperties(viewport, {
          height: { configurable: true, value: height },
          offsetTop: { configurable: true, value: offsetTop },
        });
        if (event) viewport.dispatchEvent(new Event(event));
        await frame();
        await frame();
        const composer = bounds(".composer");
        return [
          bounds(".conversation-header").top - visibleTop,
          height + visibleTop - composer.bottom,
          composer.top - bounds(".history-entry-last .message-bubble").bottom,
        ].map(Math.round);
      }
      const initial = await sample(full, 0);
      field.focus();
      // Пока доступна вся высота экрана, сдвинуть страницу некуда.
      const early = await sample(full, 320, "scroll", 0);
      const partial = await sample(full - 80, 320, "resize", 80);
      const resized = await sample(full - 320, 0, "resize");
      // Safari может сообщить о прокрутке уже после движения клавиатуры.
      const shifted = await sample(full - 320, 250);
      const opened = await sample(full - 320, 320, "scroll");
      field.blur();
      const stale = await sample(full, 320, "resize", 0);
      const closed = await sample(full, 0);
      delete viewport.height;
      delete viewport.offsetTop;
      viewport.dispatchEvent(new Event("resize"));
      return {
        initial,
        early,
        partial,
        resized,
        shifted,
        opened,
        stale,
        closed,
      };
    });
    for (const [phase, gaps] of Object.entries(frames))
      assert.deepEqual(gaps, frames.initial, phase);
  }

  await page.goto(origin);
  await visible('.header-register[href="/app"]');
  await shot("14-landing");
  await tap(".mobile-menu");
  await visible(".site-links.open");
  await swipe(45, 115);
  await gone(".site-links.open");
  const historySize = await page.evaluate(() => history.length);
  await tap(".header-register");
  await page.waitForURL(origin + "app");
  await visible(".list-skeleton");
  assert.equal(await page.evaluate(() => history.length), historySize);
  await shot("01-loading");
  showList();
  await visible(".chat-item");
  await tap(button("открыть свой профиль"));
  const profile = find(".profile-slot .profile-pane");
  await profile.locator(".profile-skeleton").waitFor();
  await shot("02-profile-loading");
  const profileHeight = async () =>
    Math.round((await profile.boundingBox()).height);
  const placeholderHeight = await profileHeight();
  showProfile();
  const home = profile.locator(".screen-home .portrait-text h2");
  await home.waitFor();
  assert.ok(
    Math.abs(placeholderHeight - (await profileHeight())) <= 6,
    "высота профиля при загрузке",
  );
  assert.equal(await home.textContent(), self.display_name);
  await tap(button("изменить профиль"));
  assert.equal(
    await profile.locator("#profile-name").inputValue(),
    self.display_name,
  );
  await tap(".sidebar-heading .heading-back button");
  await home.waitFor();
  await tap(button("оформление"));
  await profile.locator(".screen-appearance").waitFor();
  await settle();
  const dark = page.getByRole("radio", { name: "тёмная" });
  const light = page.getByRole("radio", { name: "светлая" });
  const surface = () =>
    find("main.messenger").evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
  const lightSurface = await surface();
  await tap(dark);
  await visible(".is-appearance-transition");
  assert.ok(await light.isDisabled());
  assert.match(await surface(), /^rgb\(/);
  const rect = await light.boundingBox();
  await touch("touchStart", [
    { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
  ]);
  await touch("touchEnd", []);
  if (images) {
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .some((a) => a.animationName === "chat-theme-reveal"),
    );
    await page.screenshot({ path: join(images, "12-reveal.png") });
  }
  await gone(".is-appearance-transition");
  assert.ok(await dark.isChecked());
  assert.ok(await light.isEnabled());
  await visible('main[data-theme="dark"]');
  assert.match(await surface(), /^rgb\(/);
  assert.notEqual(await surface(), lightSurface);
  await shot("03-theme");
  await swipe(50, 160);
  await tap(button("не сохранять"));
  await home.waitFor();
  await visible('main[data-theme="light"]');
  await swipe(50, 160);
  await gone(".profile-slot");
  await shot("04-chats");
  await checkScrollBoundary(".chat-list");
  console.log("landing → app, profile loading, rapid theme taps OK");

  await open(direct);
  await visible(".presence-skeleton");
  await visible(".history-skeleton");
  const titleY = async () =>
    Math.round((await find(".summary-copy strong").boundingBox()).y);
  const initialY = await titleY();
  assert.ok(
    !(await find(".summary-copy").innerText()).includes(person.username),
  );
  await shot("05-history-loading");
  showMessages();
  showPresence();
  await visible(".message-bubble");
  await visible(".summary-copy [data-online]");
  assert.equal(await titleY(), initialY);
  await tap(".mobile-back");
  await gone(".chat-summary");
  const resumePresence = hold("presence");
  await open(direct);
  const status = find(".summary-copy .presence-label");
  assert.equal(await find(".presence-skeleton").count(), 0);
  assert.equal(await status.innerText(), "в сети");
  const original = await status.elementHandle();
  resumePresence();
  await Promise.race([
    refreshedPresence.promise,
    delay(5000, undefined, { ref: false }),
  ]);
  assert.equal(watches, 2);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  assert.equal(
    await find(".summary-copy small").getAttribute("aria-busy"),
    "false",
  );
  assert.ok(await original.evaluate((el) => el.isConnected));
  assert.equal(await status.evaluate((el) => el.getAnimations().length), 0);
  pushPresence(false);
  await visible(".summary-copy .presence-change-enter-active");
  await gone(".summary-copy .presence-change-enter-active");
  assert.equal(await status.innerText(), "не в сети");
  assert.equal(await titleY(), initialY);
  pushPresence(true);
  await visible(".summary-copy [data-online]");
  await settle();
  await shot("06-direct");
  await checkScrollBoundary(".conversation-messages");
  await checkKeyboard();
  await swipe(60, 300, 18, 190);
  await swipe(30, 420, 39);
  await swipe(30, 420, 160, 1, { cancel: true });
  await visible(".messenger.has-chat:not(.swiping-chat)");
  await find("#message-input").fill("черновик");
  const field = await find("#message-input").boundingBox();
  await swipe(field.x + 12, field.y + 10, 146, 0, { hold: true });
  assert.equal(await find("#message-input").inputValue(), "черновик");
  await tap(".chat-summary");
  await visible(".person-portrait");
  await shot("07-person");
  await page.goBack();
  await gone(".info-pane");
  await visible(".chat-summary");
  await tap(".composer-attachment");
  await visible(".attachment-menu:popover-open");
  await page.goBack();
  await gone(".attachment-menu:popover-open");
  await visible(".chat-summary");
  await tap(".composer-attachment");
  await visible(".attachment-menu:popover-open");
  await swipe();
  await gone(".attachment-menu:popover-open");
  await visible(".chat-summary");
  await tap(".composer-attachment");
  await visible(".attachment-menu:popover-open");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    tap(page.getByRole("menuitem", { name: "файл", exact: true })),
  ]);
  await chooser.setFiles({
    name: "sample.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  await visible(".upload-confirmation");
  await shot("15-file");
  const caption = find(".upload-confirmation textarea");
  await caption.press("End");
  await caption.press("Shift+Enter");
  assert.equal(await caption.inputValue(), "черновик\n");
  await swipe(36, 380);
  await gone(".upload-confirmation");
  await visible(".chat-summary");
  const bubble = await find(".message-bubble").boundingBox();
  await touch("touchStart", [{ x: bubble.x + 20, y: bubble.y + 18 }]);
  await visible("#message-actions:popover-open");
  await touch("touchEnd", []);
  await shot("16-message");
  await swipe();
  await gone("#message-actions:popover-open");
  await visible(".chat-summary");
  await swipe();
  await gone(".chat-summary");
  await open(direct);
  assert.equal(await find("#message-input").inputValue(), "черновик");
  await find(".message-bubble").press("Shift+F10");
  await tap(page.getByRole("menuitem", { name: "редактировать" }));
  const composer = find("#message-input");
  await composer.fill("правка");
  await composer.press("Shift+Enter");
  await page.keyboard.insertText("вторая строка");
  await composer.press("Enter");
  await gone(".composer-editing");
  assert.equal(
    await find(".message-text").textContent(),
    "правка\nвторая строка",
  );
  assert.equal(await composer.inputValue(), "черновик");
  await composer.press("End");
  await composer.press("Shift+Enter");
  await page.keyboard.insertText("продолжение");
  assert.equal(await composer.inputValue(), "черновик\nпродолжение");
  await composer.press("Enter");
  assert.equal(await composer.inputValue(), "");
  assert.equal(
    await Promise.race([sent.promise, delay(5000, undefined, { ref: false })]),
    "черновик\nпродолжение",
  );
  console.log("viewport, scroll boundaries, Enter and Shift+Enter OK");
  await tap(".mobile-back");
  await gone(".chat-summary");
  console.log(
    "presence, messages, cancelled gestures, person, attachment picker OK",
  );

  await open(group);
  await visible(".photo-tile img");
  await tap(find(".photo-tile").first());
  await visible(".photo-stage img:not(.pending-poster)");
  await swipe(290, 400, -160);
  const photo = find(".photo-stage img:not(.pending-poster)");
  assert.equal(await photo.getAttribute("alt"), attachments[1].fileName);
  await photo.evaluate(async (img) => {
    await img.decode();
    await Promise.all(img.getAnimations().map((effect) => effect.finished));
  });
  await shot("13-viewer");
  await swipe();
  assert.equal(await photo.getAttribute("alt"), attachments[0].fileName);
  await swipe(180, 320, 0, 180);
  await gone(".photo-viewer[open]");
  await visible(".chat-summary");
  console.log("album: horizontal navigation, swipe down to close OK");
  await tap(".chat-summary");
  await visible(".group-portrait");
  await shot("08-group");
  await tap('[data-member="' + peer + '"]');
  await gone(".info-pane");
  await visible(".chat-summary");
  assert.match(await find(".chat-summary").innerText(), /Миша/);
  await tap(".mobile-back");
  await gone(".chat-summary");
  await open(group);
  await tap(".chat-summary");
  await visible(".group-portrait");
  await tap(".invite-button");
  await visible(".panel-form");
  await shot("17-invite");
  await swipe(30, 500);
  await visible(".group-portrait");
  await tap(button("редактировать группу"));
  await visible("#group-title");
  await visible("#group-description");
  await shot("18-edit-group");
  await page.goBack();
  await visible(".group-portrait");
  await swipe();
  await gone(".info-pane");
  await page.goBack();
  await gone(".chat-summary");
  console.log("group → direct, invite, edit → group → conversation → list OK");

  await tap(button("новый чат"));
  await visible(".new-chat-dialog");
  await tap('.new-chat-dialog input[value="create"]');
  await visible(".group-identity");
  await shot("09-create");
  await swipe(36, 420);
  await gone(".new-chat-dialog");
  const search = find(".chat-search input");
  await search.fill("избран");
  await open(saved);
  await tap(".conversation-search");
  await visible(".saved-search-dialog");
  await shot("10-saved");
  await swipe(36, 500);
  await gone(".saved-search-dialog");
  await swipe();
  await gone(".chat-summary");
  assert.equal(await search.inputValue(), "избран");
  await swipe();
  assert.equal(await search.inputValue(), "");
  await swipe();
  assert.equal(page.url(), origin + "app");
  console.log("new group, saved search, list filter, root swipe OK");

  guest = true;
  await page.goto(origin);
  await tap(".header-login");
  await visible(".auth-card");
  await shot("19-login");
  await tap(".auth-switch a");
  await page.waitForURL(origin + "register");
  await shot("20-register");
  await swipe(12, 210);
  await page.waitForURL(origin);
  await visible(".landing");
  console.log("login → register → landing OK");
  await tap(".header-register");
  await visible(".auth-card");
  await find("input[type=email]").fill("sample@example.org");
  for (const password of await find("input[type=password]").all())
    await password.fill("local-sample");
  await tap(".form-submit");
  await visible(".profile-setup");
  await shot("21-setup");
  await swipe(12, 210);
  await visible(".profile-setup");
  await tap(".setup-later");
  await page.waitForURL(origin + "app");
  await visible(".chat-item");
  await page.goBack();
  await page.waitForURL(origin + "app");
  await visible(".chat-item");
  console.log("registration → setup → app, back cannot reach landing OK");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [320, 640],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await open(direct);
    await visible(".presence-label[data-online]");
    await shot("chat-" + width);
    await swipe(42, 172, 212);
    await gone(".chat-summary");
    await visible(".chat-item");
  }
  await tap(button("открыть свой профиль"));
  await home.waitFor();
  await tap(button("выйти из аккаунта"));
  await tap(button("выйти"));
  await visible(".header-login");
  await page.setViewportSize({ width: 393, height: 852 });
  async function centerForGesture(target) {
    await target.waitFor();
    await target.evaluate(async (el) => {
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      el.scrollIntoView({ block: "center", behavior: "instant" });
      await new Promise(requestAnimationFrame);
    });
    await settle();
    return target.boundingBox();
  }
  const game = await centerForGesture(find(".dialogue-card"));
  await swipe(game.x + 52, game.y + game.height / 2, 120, 0, { hold: true });
  await visible(".dialogue-card.is-answered");
  assert.equal(page.url(), origin);
  await shot("22-game");
  const apple = find(".game-snack.snack-apple").first();
  const food = await centerForGesture(apple);
  const x = food.x + food.width / 2;
  const y = food.y + food.height / 2;
  await touch("touchStart", [{ x, y }]);
  await touch("touchMove", [{ x: x < 196 ? x + 70 : x - 70, y }]);
  await visible(".game-snack.is-dragging");
  await shot("23-snack");
  await page.waitForTimeout(120);
  await touch("touchEnd", []);
  await gone(".game-snack.is-dragging");
  assert.equal(page.url(), origin);
  console.log("landing game and food drag OK");
  await page.evaluate(() => window.scrollTo(0, 0));
  await tap(".header-login");
  await find("input[type=email]").fill("sample@example.org");
  await find("input[type=password]").fill("local-sample");
  await tap(".form-submit");
  await visible(".chat-item");
  await page.goBack();
  await page.waitForURL(origin + "app");
  await visible(".chat-item");
  console.log(
    "narrow and landscape screens, reduced motion, logout → login → app OK",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  if (page) {
    console.error(
      page.url(),
      (await page.locator("body").innerText()).slice(0, 320),
    );
    if (images) await page.screenshot({ path: join(images, "debug.png") });
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
