import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { componentIndex } from "../docs/design-book/component-index.mjs";
import { journalSocket } from "./journal-fixture.mjs";

const outDir = process.argv[2] || "dist";
const measureOnly = process.argv.includes("--measure-only");
const catalog = measureOnly ? [] : await componentIndex();
const user = "alex";
const date = "2026-12-01T10:00:00Z";
const saved = {
  dialogId: "saved",
  kind: "SAVED",
  participantIds: [user],
  createdAt: date,
  lastPosition: 0,
  lastMessage: null,
};
const groups = Array.from({ length: 1000 }, (_, i) => {
  const dialogId = "group-" + i;
  return {
    ...saved,
    dialogId,
    kind: "GROUP",
    group: {
      dialogId,
      kind: "GROUP",
      title: "Клуб " + i,
      ownerId: user,
      createdAt: date,
      participantIds: [user],
      version: 1,
      avatarObjectId: null,
    },
  };
});
const messages = Array.from({ length: 320 }, (_, i) => ({
  dialogId: "group-999",
  messageId: "message-" + i,
  clientMessageId: "local-" + i,
  senderId: user,
  position: i + 1,
  sentAt: date,
  text: "Строка " + i + " текст".repeat(i % 12),
  attachmentIds: [],
  isEdited: false,
  editedAt: null,
  version: 1,
  deliveryStatus: "READ",
}));
groups.at(-1).lastPosition = messages.length;
groups.at(-1).lastMessage = messages.at(-1);
const replies = {
  "/api/v1/auth/me": {
    id: user,
    email: "sample@example.org",
    role: "USER",
    createdAt: date,
  },
  "/api/v1/profiles/me": {
    user_id: user,
    display_name: "Саша",
    username: user,
    status: "ACTIVE",
    version: 1,
  },
  "/api/v1/profiles/batch": [],
  "/api/v1/settings/me": {
    user_id: user,
    theme: "system",
    version: 1,
    chat_background: "auto",
    privacy: {},
  },
  "/api/v1/dialogues/": { items: [saved, ...groups], nextCursor: null },
  "/api/v1/dialogues/group-999": groups.at(-1),
  "/api/v1/dialogues/group-999/messages": { items: messages, nextCursor: null },
};
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
  });
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      reducedMotion: "reduce",
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.routeWebSocket(/\/ws(?:[/?]|$)/, (ws) => journalSocket(ws));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(origin).origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = replies[url.pathname];
      return route.fulfill({
        status: json ? 200 : 404,
        json: json || { code: "not_found" },
      });
    });
    await page.goto(origin + "app");
    const rows = page.locator(".chat-item");
    await rows.first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => {
      const assets = performance
        .getEntriesByType("resource")
        .filter((e) => e.name.includes("/assets/"));
      return {
        rows: document.querySelectorAll(".chat-item").length,
        nodes: document.querySelectorAll(".chat-list *").length,
        js: assets
          .filter((e) => e.name.endsWith(".js"))
          .reduce((n, e) => n + e.decodedBodySize, 0),
        css: assets
          .filter((e) => e.name.endsWith(".css"))
          .reduce((n, e) => n + e.decodedBodySize, 0),
      };
    });
    const search = page.locator(".chat-search input");
    // До следующего кадра, включая изменение DOM. Это локальная проба, не полевой INP.
    const timings = await search.evaluate(async (el) => {
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      const times = [];
      for (const query of ["клуб 999", "", "клуб 999", "", "клуб 999", ""]) {
        await frame();
        const start = performance.now();
        el.value = query;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await frame();
        times.push(Math.round(performance.now() - start));
      }
      return times;
    });
    console.log({ width, ...metrics, filterFrameMs: timings });
    if (!measureOnly) {
      assert.ok(
        metrics.rows < 40,
        "Длинный список должен монтировать только видимые строки с запасом",
      );
      assert.ok(
        metrics.js > 0 && metrics.js < 450000,
        "Бюджет JS при входе в чат",
      );
      assert.ok(
        metrics.css > 0 && metrics.css < 120000,
        "Бюджет CSS при входе в чат",
      );
      assert.ok(metrics.nodes < 650, "Размер DOM списка чатов");
      await page.route("**/assets/NewChatDialog-*.js", (route) =>
        route.abort(),
      );
      const create = page.locator("button.compose-chat");
      await create.click();
      const error = page.getByRole("dialog", {
        name: "не удалось открыть окно",
      });
      await error.getByRole("button", { name: "закрыть" }).click();
      await error.waitFor({ state: "detached" });
      await page.unroute("**/assets/NewChatDialog-*.js");
    }
    const last = page.locator('[data-dialog-id="group-999"].chat-item');
    const settled = () =>
      page.waitForFunction(
        () => !document.querySelector(".chat-item.v-leave-active"),
      );
    await settled();
    await rows.first().focus();
    await page.keyboard.press("End");
    await page.waitForFunction(
      () => document.activeElement?.dataset.dialogId === "group-999",
    );
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(
      () => document.activeElement?.dataset.dialogId === "group-998",
    );
    await page.keyboard.press("Home");
    await page.waitForFunction(
      () => document.activeElement?.dataset.dialogId === "saved",
    );
    await page
      .locator(".chat-list")
      .evaluate((el) => (el.scrollTop = el.scrollHeight));
    await last.waitFor();
    await search.fill("КЛУБ 999 ");
    await settled();
    await last.waitFor();
    assert.equal(await rows.count(), 1);
    await search.fill("");
    await settled();
    await rows.nth(1).waitFor();
    await page
      .locator(".chat-list")
      .evaluate((el) => (el.scrollTop = el.scrollHeight));
    await last.click();
    await page.locator("#message-input").fill("черновик");
    const viewport = page.locator(".conversation-messages");
    const history = page.locator("[data-history-message]");
    await page.locator('[data-history-message="message-319"]').waitFor();
    assert.equal(await history.count(), 80);
    const anchor = page.locator('[data-history-message="message-240"]');
    await viewport.evaluate((el) => (el.scrollTop = 0));
    const top = await anchor.evaluate((el) => el.getBoundingClientRect().top);
    await page.locator(".history-action").click();
    if (!measureOnly) {
      await page.locator(".history-list-virtual").waitFor();
      await anchor.waitFor();
      const delta = await anchor.evaluate(async (el, initial) => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        return Math.abs(el.getBoundingClientRect().top - initial);
      }, top);
      assert.ok(delta < 6, "При догрузке смещение строки " + delta + " px");
      assert.equal(
        await anchor
          .locator(".message-text")
          .first()
          .evaluate((el) => getComputedStyle(el).userSelect),
        "text",
      );
      assert.ok((await history.count()) < 60);
      await viewport.evaluate((el) => (el.scrollTop = 0));
      await page.locator('[data-history-message="message-160"]').waitFor();
      await viewport.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await page.locator('[data-history-message="message-319"]').waitFor();
      assert.equal(
        await page.locator("#message-input").inputValue(),
        "черновик",
      );
    }
    if (!measureOnly) {
      await page.goto(origin + "design-book/index.html#components");
      const entries = page.locator("#uses-body summary code");
      await entries.first().waitFor();
      assert.deepEqual(
        await entries.allTextContents(),
        catalog.map((row) => row.name),
      );
      const demo = page.locator("#chat-example");
      await demo.locator(".chat-item").nth(1).click();
      assert.match(await page.locator("#chat-demo-state").innerText(), /София/);
      await demo
        .locator(".chat-list")
        .evaluate((el) => (el.scrollTop = el.scrollHeight));
      await demo.locator('[data-dialog-id="998"]').waitFor();
      await demo.getByLabel("поиск по чатам").fill(" соф ");
      await demo
        .locator('[data-dialog-id="998"]')
        .waitFor({ state: "detached" });
      await demo.locator('[data-dialog-id="sofia"]').waitFor();
      assert.equal(await demo.locator(".chat-item").count(), 1);
      await page.locator("#component-search").fill("Birthday");
      await page
        .locator("#uses-body summary")
        .filter({ hasText: "profile/Birthday" })
        .first()
        .click();
      assert.ok(
        (await page.locator("#uses-body details[open] dd").count()) > 0,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
