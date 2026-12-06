import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright-core";
import { createLogger, createServer as createVite } from "vite";

const loopback = "127.0.0.1";
const gateway = new URL(process.argv[2]);
assert.equal(gateway.hostname, loopback, "use an isolated local Gateway");
assert.equal(gateway.href, `${gateway.origin}/`);
const settingsPath = "/api/v1/settings/me";

async function registerAccount() {
  const credentials = {
    email: `theme-e2e-${randomUUID()}@example.com`,
    password: `Theme-e2e-${randomUUID()}`,
  };
  const response = await fetch(new URL("/api/v1/auth/register", gateway), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify(credentials),
  });
  assert.equal(response.status, 201, "fixture registration must finish");
  return credentials;
}

async function login(page, origin, account) {
  await page.goto(`${origin}/login`);
  await page.getByLabel("почта", { exact: true }).fill(account.email);
  await page.getByLabel("пароль", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "войти", exact: true }).click();
  await page.waitForURL(`${origin}/app`);
}

async function openProfile(page) {
  await page
    .getByRole("button", { name: "открыть свой профиль", exact: true })
    .click();
  return page.getByRole("group", { name: "тема оформления" });
}

async function logout(page, origin) {
  await page.getByRole("button", { name: "выйти из аккаунта" }).click();
  await page.waitForURL(`${origin}/`);
}

async function returnTo(page) {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

function isThemeWrite(request) {
  return (
    new URL(request.url()).pathname === settingsPath &&
    request.method() === "PATCH"
  );
}

async function whileThemeWriteIsHeld(page, choose, act, responseStatus) {
  const release = Promise.withResolvers();
  const context = page.context();
  const hold = async (route) => {
    if (isThemeWrite(route.request())) await release.promise;
    await route.continue();
  };
  await context.route(`**${settingsPath}`, hold);
  try {
    await Promise.all([page.waitForRequest(isThemeWrite), choose()]);
    await act();
    const finished = page.waitForResponse(
      (response) =>
        isThemeWrite(response.request()) &&
        response.status() === responseStatus,
    );
    release.resolve();
    await finished;
  } finally {
    release.resolve();
    await context.unroute(`**${settingsPath}`, hold);
  }
}

async function expectServerTheme(page, origin, expected) {
  const deadline = Date.now() + 6_000;
  let actual;
  do {
    const response = await page.request.get(`${origin}${settingsPath}`);
    assert.equal(response.status(), 200, "own settings must be readable");
    actual = (await response.json()).theme;
    if (actual === expected) return;
    await setTimeout(100);
  } while (Date.now() < deadline);
  assert.equal(actual, expected, "the choice must be saved in User Profile");
}

const cacheDir = await mkdtemp(join(tmpdir(), "andruha-theme-browser-"));
const server = createServer();
let vite;
let browser;
try {
  vite = await createVite({
    root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir,
    configFile: false,
    plugins: [vue()],
    customLogger: createLogger("silent"),
    server: {
      middlewareMode: { server },
      hmr: false,
      watch: null,
      proxy: { "/api": { target: gateway.origin, changeOrigin: true } },
    },
  });
  server.on("request", vite.middlewares);
  await once(server.listen(0, loopback), "listening");
  const origin = `http://${loopback}:${server.address().port}`;
  browser = await chromium.launch({
    channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
  });
  const context = await browser.newContext({
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const account = await registerAccount();
  const page = await context.newPage();
  await login(page, origin, account);
  const secondContext = await browser.newContext({
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const second = await secondContext.newPage();
  await login(second, origin, account);
  await second.locator('main[data-theme="light"]').waitFor();
  const appearance = await openProfile(page);
  const disconnectWrites = (route) =>
    route.request().method() === "PATCH"
      ? route.abort("internetdisconnected")
      : route.continue();
  await context.route(`**${settingsPath}`, disconnectWrites);
  await appearance.getByText("тёмная", { exact: true }).click();
  await page.locator('main[data-theme="dark"]').waitFor();
  await expectServerTheme(page, origin, "system");
  await page.close();

  await context.unroute(`**${settingsPath}`, disconnectWrites);
  let reopened = await context.newPage();
  await reopened.goto(`${origin}/app`);
  await expectServerTheme(reopened, origin, "dark");
  await reopened.locator('main[data-theme="dark"]').waitFor();
  console.log("Theme persisted after reopening the offline tab");

  await returnTo(second);
  await second.locator('main[data-theme="dark"]').waitFor({ timeout: 5_000 });
  console.log("The second browser applied the saved theme on return");

  const attempts = [];
  const failFirstWrite = async (route) => {
    const request = route.request();
    if (request.method() !== "PATCH") return route.continue();
    const headers = request.headers();
    attempts.push({
      key: headers["idempotency-key"],
      etag: headers["if-match"],
      body: request.postDataJSON(),
    });
    if (attempts.length === 1) return route.fulfill({ status: 503 });
    return route.continue();
  };
  await context.route(`**${settingsPath}`, failFirstWrite);
  let reopenedAppearance = await openProfile(reopened);
  await reopenedAppearance.getByText("светлая", { exact: true }).click();
  await reopenedAppearance.getByText("тема ещё не сохранена.").waitFor();
  await expectServerTheme(reopened, origin, "light");
  assert.ok(attempts[0]?.key, "the write must have an idempotency key");
  assert.deepEqual(attempts[0]?.body, { theme: "light" });
  assert.deepEqual(
    attempts[1],
    attempts[0],
    "a retry must preserve its intent",
  );
  await context.unroute(`**${settingsPath}`, failFirstWrite);
  console.log("A transient write failure was retried with the same request");

  const sibling = await context.newPage();
  await sibling.goto(`${origin}/app`);
  await sibling.locator('main[data-theme="light"]').waitFor();
  await reopenedAppearance.getByText("тёмная", { exact: true }).click();
  await expectServerTheme(reopened, origin, "dark");
  await sibling.locator('main[data-theme="dark"]').waitFor({ timeout: 5_000 });
  await sibling.close();
  console.log("Another tab of the same account saw the confirmed theme");

  await second.emulateMedia({ colorScheme: "dark" });
  await returnTo(second);
  const secondAppearance = await openProfile(second);
  await secondAppearance.getByText("системная", { exact: true }).click();
  await expectServerTheme(second, origin, "system");
  await returnTo(reopened);
  await reopened.locator('main[data-theme="light"]').waitFor();
  await second.locator('main[data-theme="dark"]').waitFor();
  console.log("Devices resolved the same system mode using their own schemes");

  await whileThemeWriteIsHeld(
    reopened,
    () => reopenedAppearance.getByText("светлая", { exact: true }).click(),
    async () => {
      await secondAppearance.getByText("тёмная", { exact: true }).click();
      await expectServerTheme(second, origin, "dark");
    },
    409,
  );
  await reopened.locator('main[data-theme="dark"]').waitFor();
  await reopenedAppearance
    .getByText("настройки обновились. повторите выбор темы.")
    .waitFor();
  await expectServerTheme(reopened, origin, "dark");
  console.log(
    "A stale write applied the current server theme after a conflict",
  );

  await whileThemeWriteIsHeld(
    reopened,
    () => reopenedAppearance.getByText("светлая", { exact: true }).click(),
    () => reopenedAppearance.getByText("системная", { exact: true }).click(),
    200,
  );
  await expectServerTheme(reopened, origin, "system");
  console.log("Rapid switches persisted the last choice");

  const firstWrite = Promise.withResolvers();
  const sendFailure = Promise.withResolvers();
  let delayedWrite;
  const delayDelivery = async (route) => {
    const request = route.request();
    if (!isThemeWrite(request) || delayedWrite) return route.continue();
    const headers = request.headers();
    delayedWrite = {
      headers: {
        "If-Match": headers["if-match"],
        "Idempotency-Key": headers["idempotency-key"],
      },
      data: request.postDataJSON(),
    };
    firstWrite.resolve();
    await sendFailure.promise;
    return route.fulfill({ status: 503 });
  };
  await context.route(`**${settingsPath}`, delayDelivery);
  try {
    await Promise.all([
      reopenedAppearance.getByText("светлая", { exact: true }).click(),
      Promise.race([
        firstWrite.promise,
        setTimeout(5_000, undefined, { ref: false }).then(() => {
          assert.fail("the first write was not sent");
        }),
      ]),
    ]);
    await reopenedAppearance.getByText("системная", { exact: true }).click();
    sendFailure.resolve();
    await reopenedAppearance.getByText("тема ещё не сохранена.").waitFor();
    await reopened.close();
  } finally {
    sendFailure.resolve();
    await context.unroute(`**${settingsPath}`, delayDelivery);
  }
  reopened = await context.newPage();
  await Promise.all([
    reopened.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === settingsPath &&
        response.request().method() === "GET" &&
        response.ok(),
    ),
    reopened.goto(`${origin}/app`),
  ]);
  const delayedResponse = await reopened.request.patch(
    `${origin}${settingsPath}`,
    delayedWrite,
  );
  assert.ok(
    delayedResponse.ok() ||
      (delayedResponse.status() === 409 &&
        delayedResponse.headers()["retry-after"]),
    "the delayed write must reach the server with its original key",
  );
  await expectServerTheme(reopened, origin, "system");
  reopenedAppearance = await openProfile(reopened);
  await reopened.waitForFunction(
    () =>
      document.getElementById("appearance-status")?.textContent?.trim() === "",
  );
  console.log(
    "A delayed earlier write did not replace the reopened tab's last choice",
  );

  await context.route(`**${settingsPath}`, disconnectWrites);
  await reopenedAppearance.getByText("тёмная", { exact: true }).click();
  await reopenedAppearance.getByText("тема ещё не сохранена.").waitFor();
  await reopened.evaluate(() =>
    localStorage.setItem("andruha:appearance", "dark"),
  );
  await logout(reopened, origin);
  const otherAccount = await registerAccount();
  await login(reopened, origin, otherAccount);
  await reopened.locator('main[data-theme="light"]').waitFor();
  await expectServerTheme(reopened, origin, "system");
  await openProfile(reopened);
  await logout(reopened, origin);
  await context.unroute(`**${settingsPath}`, disconnectWrites);
  await login(reopened, origin, account);
  await expectServerTheme(reopened, origin, "dark");
  console.log("A pending choice resumed only for its own account");
} finally {
  try {
    await browser?.close();
  } finally {
    server.close();
    try {
      await vite?.close();
    } finally {
      assert.equal(dirname(resolve(cacheDir)), resolve(tmpdir()));
      await rm(cacheDir, { force: true, recursive: true });
    }
  }
}
