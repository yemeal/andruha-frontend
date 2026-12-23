import { journalSocket } from "./journal-fixture.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

// Проверяем именно собранный клиент: Vite может записать 320ms как .32s.
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:5173");
assert.equal(origin.hostname, "127.0.0.1");
const userId = "01941000-0000-7000-8000-000000000001";
const dialogId = "01941000-0000-7000-8000-000000000002";
const date = "2026-12-07T04:05:00Z";
const saved = {
  dialogId,
  kind: "SAVED",
  participantIds: [userId],
  createdAt: date,
  lastPosition: 0,
  lastMessage: null,
};
const groupId = "01941000-0000-7000-8000-000000000003";
const messages = ["Я бы чуть увеличил луну", "А лису оставил как есть"].map(
  (text, index) => ({
    dialogId: groupId,
    messageId: "01941000-0000-7000-8000-00000000001" + index,
    clientMessageId: "01941000-0000-7000-8000-00000000002" + index,
    senderId: userId,
    position: index + 1,
    sentAt: date,
    text,
    attachmentIds: [],
    isEdited: false,
    editedAt: null,
    version: 1,
    deliveryStatus: "READ",
  }),
);
const group = {
  ...saved,
  kind: "GROUP",
  dialogId: groupId,
  lastPosition: messages.length,
  lastMessage: messages.at(-1),
  group: {
    dialogId: groupId,
    kind: "GROUP",
    title: "Северный клуб любителей зимних маршрутов и длинных прогулок",
    ownerId: userId,
    participantIds: [userId],
    createdAt: date,
    version: 1,
    avatarObjectId: null,
  },
};

async function verifyAttachmentMenu(page, mobile) {
  const clip = page.locator(".composer-attachment");
  const menu = page.locator(".attachment-menu:popover-open");
  const field = page.locator("#message-input");
  await field.fill("черновик");
  if (mobile) await clip.tap();
  else await clip.hover();
  await menu.waitFor({ timeout: 2000 });
  await menu.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)),
  );
  const composer = await page.locator(".composer").boundingBox();
  const bounds = await menu.boundingBox();
  assert.ok(
    bounds.y + bounds.height <= composer.y - 11,
    "меню целиком над полем ввода",
  );
  assert.equal(await clip.getAttribute("aria-expanded"), "true");
  if (!mobile) {
    assert.ok(await field.evaluate((el) => document.activeElement === el));
    const button = await clip.boundingBox();
    await page.mouse.move(button.x + button.width / 2, composer.y - 6);
    await page.waitForTimeout(300);
    assert.ok(await menu.isVisible(), "меню не закрывается на пути от скрепки");
    await menu.getByRole("menuitem", { name: "файл" }).hover();
    await page.mouse.move(composer.x + composer.width / 2, composer.y + 24);
    await menu.waitFor({ state: "hidden", timeout: 1200 });
    await clip.hover();
    await menu.waitFor();
  }
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  if (!mobile)
    assert.ok(await field.evaluate((el) => document.activeElement === el));
  assert.equal(await field.inputValue(), "черновик");
}

async function verifyContour(page, mobile) {
  const row = page.locator(`[data-dialog-id="${groupId}"]`);
  await row.getByRole("img", { name: "группа" }).waitFor();
  assert.equal(await page.locator(".chat-group-icon").count(), 1);
  if (mobile) await page.setViewportSize({ width: 320, height: 640 });
  await row.click();
  await page.locator(".run-continued .message-receipt").waitFor();
  await page.locator(".chat-avatar-transition").waitFor({ state: "detached" });
  const view = await page.evaluate(async () => {
    await document.fonts.ready;
    const get = (s) => document.querySelector(s);
    const css = (s) => getComputedStyle(get(s));
    const box = (s) => get(s).getBoundingClientRect();
    const text = box(".message-text");
    const meta = box(".message-meta");
    const active = get(".chat-item.active");
    const bars = [".conversation-header", ".composer"];
    return {
      capsule:
        parseFloat(getComputedStyle(active).borderRadius) >=
        active.offsetHeight / 2,
      avatar: css(".chat-item.active .chat-avatar").borderRadius,
      titleFits:
        get(".conversation-header").scrollWidth <=
        get(".conversation-header").clientWidth,
      glass: bars.every(
        (s) =>
          css(s).backdropFilter.includes("blur(") &&
          css(s).borderRadius === "32px",
      ),
      singleComposer:
        document.querySelectorAll("#message-input").length === 1 &&
        css(".composer").borderWidth === "0px" &&
        !css(".composer").boxShadow.includes("0px 0px 0px 1px") &&
        box(".composer").height === 64,
      send: css(".composer button[type=submit]").borderRadius,
      clipInside:
        box(".composer-attachment").left > box(".composer").left &&
        box(".composer-attachment").right < box("#message-input").left,
      inlineTime: meta.left > text.right && meta.top < text.bottom,
      tails: [".run-continues", ".run-continued"].map(
        (selector) =>
          getComputedStyle(get(".message-row" + selector), "::after")
            .content !== "none",
      ),
      corners: [
        css(".run-continues .message-bubble").borderTopRightRadius,
        css(".run-continues .message-bubble").borderBottomRightRadius,
        css(".run-continued .message-bubble").borderTopRightRadius,
        css(".run-continued .message-bubble").borderBottomRightRadius,
      ],
    };
  });
  assert.deepEqual(view, {
    capsule: true,
    avatar: "50%",
    titleFits: true,
    glass: true,
    singleComposer: true,
    send: "50%",
    clipInside: true,
    inlineTime: true,
    tails: [false, true],
    corners: ["20px", "8px", "8px", "0px"],
  });

  const slide = await page.evaluateHandle(() => {
    const state = {};
    function observe(event) {
      if (!event.target.matches(".chat-info-sheet, .chat-info-column")) return;
      const animation = event.target
        .getAnimations()
        .find((a) => a.transitionProperty === event.propertyName);
      if (!animation) return;
      state.duration = animation.effect.getTiming().duration;
      document.removeEventListener("transitionrun", observe);
    }
    document.addEventListener("transitionrun", observe);
    return state;
  });
  await verifyAttachmentMenu(page, mobile);
  await page.locator(".chat-summary").click();
  await page.locator(".group-portrait").waitFor();
  await page.waitForFunction((s) => s.duration, slide, { timeout: 3000 });
  assert.equal((await slide.jsonValue()).duration, 290);
  await page.locator(".info-icon[aria-label=закрыть]").click();
  await page.locator(".info-pane").waitFor({ state: "detached" });
  assert.equal(await page.locator("#message-input").inputValue(), "черновик");
  if (mobile) {
    await page.locator(".mobile-back").click();
    await page.locator(".chat-summary").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 390, height: 844 });
  }
}

async function verifyModalMotion(page, selector, phase, interact) {
  const record = await page.evaluateHandle(
    ({ selector, phase }) => {
      const state = {};
      function recordMotion(event) {
        const el = event.target;
        if (
          event.propertyName !== "transform" ||
          !el.matches(selector) ||
          !el.closest(".chat-modal-" + phase + "-active")
        )
          return;
        const slide = el
          .getAnimations()
          .find((animation) => animation.transitionProperty === "transform");
        if (!slide || slide.currentTime === null) return;
        const duration = slide.effect.getTiming().duration;
        const time = slide.currentTime;
        slide.currentTime = phase === "enter" ? 0 : duration - 1;
        const { transform, transitionTimingFunction: easing } =
          getComputedStyle(el);
        slide.currentTime = time;
        state.motion = {
          duration,
          easing,
          offset: new DOMMatrixReadOnly(transform).m42,
        };
        document.removeEventListener("transitionrun", recordMotion);
      }
      document.addEventListener("transitionrun", recordMotion);
      return state;
    },
    { selector, phase },
  );
  await interact();
  const motion = await page.waitForFunction((state) => state.motion, record, {
    timeout: 3000,
  });
  const { duration, easing, offset } = await motion.jsonValue();
  assert.equal(duration, 290);
  assert.ok(offset > 0, "окно должно двигаться снизу вверх и обратно");
  return easing;
}

async function verifyThemeChange(page, mobile, reducedMotion) {
  await page.getByRole("button", { name: "оформление", exact: true }).click();
  await page.locator(".screen-appearance").waitFor();
  const reveal = await page.evaluateHandle(() => {
    const state = { started: false };
    function onAnimation(event) {
      if (event.animationName !== "chat-theme-reveal") return;
      state.started = true;
      document.removeEventListener("animationstart", onAnimation);
    }
    document.addEventListener("animationstart", onAnimation);
    return state;
  });
  const dark = page.getByRole("radio", { name: "тёмная" });
  await (mobile ? dark.tap() : dark.click());
  await page.locator('main[data-theme="dark"]').waitFor();
  if (!reducedMotion)
    await page.waitForFunction((state) => state.started, reveal, {
      timeout: 2000,
    });
  await page
    .locator(".is-appearance-transition")
    .waitFor({ state: "detached" });
  assert.equal((await reveal.jsonValue()).started, !reducedMotion);
}

async function switchMode(dialog, radio, reduce) {
  const heights = await dialog.evaluate(
    async (el, { radio, reduce }) => {
      const height = () => el.getBoundingClientRect().height;
      const before = height();
      el.querySelector('input[value="' + radio + '"]').click();
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      const resize = el
        .getAnimations()
        .find((a) => a.effect.getKeyframes().some((frame) => frame.height));
      if (reduce || !resize)
        return {
          before,
          after: height(),
          duration: resize?.effect.getTiming().duration,
        };
      const duration = resize.effect.getTiming().duration;
      resize.pause();
      resize.currentTime = duration / 2;
      const middle = height();
      resize.finish();
      return { before, middle, after: height(), duration };
    },
    { radio, reduce },
  );
  assert.ok(
    Math.abs(heights.before - heights.after) > 24,
    "режимы должны отличаться высотой",
  );
  if (reduce) {
    assert.equal(heights.duration, undefined);
    return;
  }
  assert.equal(heights.duration, 320, "изменение высоты окна занимает 320 мс");
  assert.ok(
    heights.middle > Math.min(heights.before, heights.after) + 1 &&
      heights.middle < Math.max(heights.before, heights.after) - 1,
    "у окна должна быть промежуточная высота",
  );
}

async function verifyFieldInteraction(page, dialog) {
  const name = dialog.locator(".group-identity input");
  await name.click();
  await name.pressSequentially("группа");
  assert.equal(await name.inputValue(), "группа");
  assert.deepEqual(
    await name.evaluate((el) => {
      const css = getComputedStyle(el);
      return [css.outlineStyle, css.backgroundImage];
    }),
    ["none", "none"],
  );
  const search = dialog.locator(".recipient-search input");
  await page.keyboard.press("Tab");
  assert.ok(await search.evaluate((el) => document.activeElement === el));
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => {
    const field = document.activeElement;
    return (
      field instanceof HTMLInputElement &&
      field.matches(".group-identity input") &&
      field.selectionStart === field.selectionEnd &&
      getComputedStyle(field).outlineStyle === "none"
    );
  });
  await page.keyboard.type("ы");
  assert.equal(await name.inputValue(), "группаы");
}

const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
});
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1280, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: "light",
      reducedMotion: "no-preference",
    });
    await context.routeWebSocket(/\/ws(?:[/?]|$)/, (ws) => journalSocket(ws));
    await context.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const replies = {
        "/api/v1/auth/me": {
          id: userId,
          email: "sample@example.org",
          role: "USER",
          createdAt: date,
        },
        "/api/v1/profiles/me": {
          user_id: userId,
          display_name: "Саша",
          username: "sasha",
          status: "ACTIVE",
          version: 1,
        },
        "/api/v1/profiles/batch": [],
        "/api/v1/settings/me": {
          user_id: userId,
          theme: "system",
          version: 1,
          chat_background: "auto",
          privacy: {
            who_can_see_avatar: "ALL",
            who_can_see_bio: "ALL",
            who_can_find_by_username: "ALL",
          },
        },
        "/api/v1/dialogues/": { items: [saved, group], nextCursor: null },
        ["/api/v1/dialogues/" + groupId]: group,
        ["/api/v1/dialogues/" + groupId + "/messages"]: {
          items: messages,
          nextCursor: null,
        },
      };
      return route.fulfill({
        status: path in replies ? 200 : 404,
        json: replies[path] ?? { code: "not_found" },
      });
    });
    const page = await context.newPage();
    await page.goto(new URL("/app", origin).href);
    const profileButton = page.getByRole("button", {
      name: "открыть свой профиль",
    });
    await profileButton.locator(".chat-avatar").waitFor();
    await verifyContour(page, mobile);
    const profile = ".profile-slot .profile-pane";
    await profileButton.click();
    await page.locator(profile).waitFor();
    await page
      .locator(".profile-entrance-enter-active")
      .waitFor({ state: "detached" });
    await verifyThemeChange(page, mobile, false);
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "не сохранять", exact: true })
      .click();
    await page.locator(".screen-home").waitFor();
    await page.locator(".sidebar-heading .heading-back button").first().click();
    await page.locator(profile).waitFor({ state: "detached" });

    const newChatButton = page.getByRole("button", {
      name: "новый чат",
      exact: true,
    });
    const dialog = page.getByRole("dialog", { name: "новый чат" });
    const newChat = ".new-chat-dialog";
    const chatEnter = await verifyModalMotion(page, newChat, "enter", () =>
      newChatButton.click(),
    );
    assert.equal(chatEnter, "cubic-bezier(0.23, 0.65, 0.32, 1.095)");
    await page
      .locator(".chat-modal-enter-active")
      .waitFor({ state: "detached" });
    const bounds = await dialog.boundingBox();
    assert.ok(
      Math.abs(bounds.y + bounds.height / 2 - page.viewportSize().height / 2) <=
        2,
      "окно нового чата должно быть по центру",
    );
    await switchMode(dialog, "create", false);
    await switchMode(dialog, "find", false);
    const chatLeave = await verifyModalMotion(page, newChat, "leave", () =>
      dialog.getByRole("button", { name: "закрыть", exact: true }).click(),
    );
    assert.equal(chatLeave, "cubic-bezier(0.68, -0.095, 0.77, 0.35)");
    await page.locator(newChat).waitFor({ state: "detached" });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await newChatButton.click();
    assert.equal(
      await dialog.evaluate((el) => getComputedStyle(el).transform),
      "none",
    );
    await switchMode(dialog, "create", true);
    await verifyFieldInteraction(page, dialog);
    await dialog.getByRole("button", { name: "закрыть", exact: true }).click();
    await profileButton.click();
    await verifyThemeChange(page, mobile, true);
    console.log(
      mobile ? "Телефон" : "Десктоп",
      "— капсула, сообщения, меню вложений, выезд панели, анимации окон и темы, смена режима и уменьшенное движение прошли.",
    );
    await context.close();
  }
} finally {
  await browser.close();
}
