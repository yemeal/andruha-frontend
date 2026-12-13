import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright-core";
import { preview } from "vite";

const gateway = new URL(process.argv[2]);
assert.equal(
  gateway.hostname,
  "127.0.0.1",
  "нужен изолированный локальный Gateway",
);
assert.equal(gateway.href, gateway.origin + "/");
const server = await preview({
  configFile: false,
  build: { outDir: process.argv[3] || "dist" },
  preview: {
    host: "127.0.0.1",
    port: 0,
    proxy: { "/api": { target: gateway.origin, changeOrigin: true } },
  },
});
const origin = server.resolvedUrls.local[0];
const nick = "fox_" + randomUUID().slice(0, 8);
const profilePath = "/api/v1/profiles/me";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
let browser;

async function register(width, height, pending = false) {
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: width <= 780,
    hasTouch: width <= 780,
  });
  const email = "setup-" + randomUUID() + "@example.com";
  const password = "Setup-" + randomUUID();
  const writes = [];
  const keys = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === profilePath && request.method() === "PATCH")
      writes.push(request.postDataJSON());
    if (path === "/api/v1/auth/register")
      keys.push(request.headers()["idempotency-key"]);
  });
  if (pending)
    await page.route(
      "**/api/v1/auth/register",
      (route) => route.fulfill({ status: 202, json: { status: "PENDING" } }),
      { times: 1 },
    );
  await page.goto(origin + "register");
  await field(page, "почта").fill(email);
  await field(page, "пароль").fill(password);
  await field(page, "повтори пароль").fill(password);
  await button(page, "создать аккаунт").click();
  if (pending) {
    await page.getByText("аккаунт создаётся.").waitFor();
    await button(page, "проверить создание").click();
  }
  await page.getByRole("heading", { name: "твой профиль" }).waitFor();
  assert.ok(keys[0]);
  assert.deepEqual(keys, pending ? [keys[0], keys[0]] : [keys[0]]);
  assert.equal(await page.locator("input[type=password]").count(), 0);
  await page.getByText(/по точному @нику/).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const later = button(page, "настроить позже");
  const box = await later.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= height);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  return { page, email, password, writes, later };
}

async function profile(page) {
  await page.waitForURL(origin + "app");
  const response = await page.request.get(new URL(profilePath, origin).href);
  assert.equal(response.status(), 200);
  return response.json();
}

try {
  browser = await chromium.launch();
  const first = await register(1366, 800, true);
  await field(first.page, "имя").fill("  Саша Лис  ");
  await field(first.page, "ник").fill("@" + nick.toUpperCase());
  await button(first.page, "сохранить и перейти к чатам").click();
  const saved = await profile(first.page);
  assert.deepEqual(first.writes, [
    { display_name: "Саша Лис", username: nick },
  ]);
  assert.equal(saved.display_name, "Саша Лис");
  assert.equal(saved.username, nick);
  await first.page.close();
  console.log("PASS регистрация после 202 и сохранение обоих полей");

  const { page, later, writes, email, password } = await register(320, 568);
  await field(page, "ник").fill("@я");
  await button(page, "сохранить и перейти к чатам").click();
  await page.getByRole("alert").waitFor();
  await later.click();
  const skipped = await profile(page);
  assert.equal(skipped.username, null);
  assert.deepEqual(writes, []);
  await button(page, "новый чат").first().click();
  const chat = page.getByRole("dialog", { name: "новый чат" });
  await chat.getByRole("textbox").fill("@" + nick);
  await chat.getByText("Саша Лис", { exact: true }).waitFor();
  await chat.getByText("@" + nick, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await button(page, "открыть свой профиль").click();
  await field(page, "имя").fill("Лена");
  await field(page, "ник").fill("@" + nick);
  await button(page, "сохранить").click();
  await page.getByText(/ник уже занят/).waitFor();
  await field(page, "ник").fill("@" + nick.toUpperCase() + "_3");
  await button(page, "сохранить").click();
  await page.locator(".profile-form").waitFor({ state: "hidden" });
  const edited = await profile(page);
  assert.equal(edited.display_name, "Лена");
  assert.equal(edited.username, nick + "_3");
  await button(page, "открыть свой профиль").click();
  await button(page, "выйти из аккаунта").click();
  await page.waitForURL(origin);
  await page.goto(origin + "login");
  await field(page, "почта").fill(email);
  await field(page, "пароль").fill(password);
  await button(page, "войти").click();
  await page.waitForURL(origin + "app");
  await page.close();
  console.log(
    "PASS пропуск, поиск с другого аккаунта, правка в профиле и обычный вход",
  );

  const nameOnly = await register(390, 844);
  await field(nameOnly.page, "имя").fill("Оля");
  await field(nameOnly.page, "ник").fill(nick);
  const save = button(nameOnly.page, "сохранить и перейти к чатам");
  await save.click();
  await nameOnly.page.getByText(/ник уже занят/).waitFor();
  assert.equal(await field(nameOnly.page, "имя").inputValue(), "Оля");
  await field(nameOnly.page, "ник").clear();
  await save.click();
  const named = await profile(nameOnly.page);
  assert.equal(named.username, null);
  assert.equal(named.display_name, "Оля");
  assert.deepEqual(nameOnly.writes.at(-1), { display_name: "Оля" });
  await nameOnly.page.close();
  console.log("PASS занятый ник и сохранение одного имени");

  const nickOnly = await register(375, 667);
  await field(nickOnly.page, "ник").fill(nick + "_2");
  await nickOnly.page.route(
    "**" + profilePath,
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await button(nickOnly.page, "сохранить и перейти к чатам").click();
  await nickOnly.page.getByRole("alert").waitFor();
  assert.ok(await nickOnly.later.isEnabled());
  assert.equal(await field(nickOnly.page, "ник").inputValue(), nick + "_2");
  await button(nickOnly.page, "сохранить и перейти к чатам").click();
  const found = await profile(nickOnly.page);
  assert.equal(found.username, nick + "_2");
  assert.equal(found.display_name, skipped.display_name);
  assert.deepEqual(nickOnly.writes, [{ username: nick + "_2" }]);
  console.log("PASS сохранение одного ника после недоступности профиля");
} finally {
  await browser?.close();
  await server.close();
}
