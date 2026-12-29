import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { journalSocket } from "./journal-fixture.mjs";

const server = await preview({
  configFile: false,
  build: { outDir: "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const base = new URL(server.resolvedUrls.local[0]);
const user = { id: "owner", role: "USER", email: "private@example.test" };
const saved = {
  kind: "SAVED",
  dialogId: "saved",
  participantIds: [user.id],
  createdAt: "2026-01-01T10:00:00Z",
  lastPosition: 0,
  lastMessage: null,
};
const replies = {
  "/api/v1/profiles/me": { user_id: user.id, status: "ACTIVE", version: 1 },
  "/api/v1/settings/me": {
    user_id: user.id,
    version: 1,
    theme: "system",
    privacy: {},
  },
  "/api/v1/dialogues/": { items: [saved], nextCursor: null },
  "/api/v1/profiles/batch": [],
};

let browser;
try {
  browser = await chromium.launch({
    channel: process.env.ANDRUHA_BROWSER_CHANNEL || undefined,
  });
  for (const [mode, width] of [
    ["guest", 390],
    ["recover", 390],
    ["offline", 390],
    ["signed", 390],
    ...[320, 360, 390, 430].map((w) => ["home", w]),
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 3,
    });
    page.setDefaultTimeout(7500);
    const errors = [],
      urls = [],
      calls = [],
      reports = [];
    let loggedIn = mode === "signed";
    page.on("pageerror", (e) => errors.push(e.message));
    await page.routeWebSocket(/.*/, (ws) => journalSocket(ws));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = url.pathname;
      if (url.origin !== base.origin) return route.abort();
      urls.push(path);
      if (path === "/blank")
        return route.fulfill({ contentType: "text/html", body: "<p>ok</p>" });
      if (path.startsWith("/_vitals/")) {
        reports.push({
          path,
          method: req.method(),
          headers: await req.allHeaders(),
          body: req.postData(),
        });
        return route.fulfill({ status: 204 });
      }
      if (mode === "home" && path.endsWith(".woff2"))
        await new Promise((r) => setTimeout(r, 600));
      if (!path.startsWith("/api/")) return route.continue();
      if (path.startsWith("/api/v1/auth/")) {
        const op = path.split("/").pop();
        calls.push(op);
        if (mode === "offline") return route.abort();
        if (mode === "home") await new Promise((r) => setTimeout(r, 100));
        if (op === "login" || (op === "refresh" && mode === "recover")) {
          loggedIn = true;
          return route.fulfill({ status: 204 });
        }
        if (op === "me" && loggedIn) return route.fulfill({ json: user });
        return route.fulfill({ status: 401, json: { code: "unauthorized" } });
      }
      const json = replies[path];
      return route.fulfill({ status: json ? 200 : 404, json: json ?? {} });
    });
    if (mode === "signed") {
      await page.goto(base.href);
      await page.locator('.header-register[href="/app"]').tap();
      await page.locator(".chat-item").first().waitFor();
      assert.deepEqual(calls, ["me"]);
    } else if (mode === "home") {
      await page.addInitScript(() => {
        window.shifts = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            if (!e.hadRecentInput) window.shifts += e.value;
        }).observe({ type: "layout-shift", buffered: true });
      });
      await page.goto(base.href, { waitUntil: "domcontentloaded" });
      await page.locator(".header-login").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(180);
      const cls = await page.evaluate(() => window.shifts);
      assert.ok(cls < 0.1, "CLS " + width + " = " + cls);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      assert.ok(urls.some((path) => path.endsWith(".woff2")));
      assert.ok(urls.includes("/art/fox-hero-720.webp"));
      assert.equal(
        urls.filter((path) => path.includes("/art/fox-hero")).length,
        1,
      );
      assert.equal(
        urls.some((path) => path.endsWith(".ttf") || path.includes("/lenis-")),
        false,
      );
      console.log("landing", width, "CLS", cls.toFixed(3));
      await page.locator(".header-login").tap();
      await page.locator(".auth-card input").first().waitFor();
      assert.deepEqual(calls, ["me", "refresh"]);
    } else {
      await page
        .context()
        .addCookies([{ url: base.href, name: "fixture", value: "private" }]);
      await page.goto(new URL("app?chat=saved&ignore=private", base).href);
      if (mode === "offline") {
        await page.locator(".session-state button").waitFor();
        assert.equal(new URL(page.url()).pathname, "/app");
        assert.deepEqual(calls, ["me"]);
      } else {
        if (mode === "guest") {
          await page.locator(".auth-card input").first().waitFor();
          assert.equal(new URL(page.url()).search, "?chat=saved");
          assert.equal(
            urls.some((u) => /\/Messenger-|fox-plane|chat-wallpaper/.test(u)),
            false,
          );
          for (const path of ["register", "login"]) {
            await page.locator('.auth-card a[href^="/' + path + '"]').tap();
            await page.waitForURL((u) => u.pathname === "/" + path);
          }
          assert.deepEqual(calls, ["me", "refresh"]);
          await page.getByLabel("почта", { exact: true }).fill(user.email);
          await page
            .getByLabel("пароль", { exact: true })
            .fill("only-for-test");
          await page.getByRole("button", { name: "войти", exact: true }).tap();
        }
        await page.locator(".chat-item").first().waitFor({ state: "attached" });
        assert.deepEqual(
          calls,
          mode === "guest"
            ? ["me", "refresh", "login", "me"]
            : ["me", "refresh", "me"],
        );
        assert.equal(
          urls.some((u) => u.includes("fox-plane")),
          false,
        );
        await page.waitForTimeout(500);
        const sent = page.waitForRequest((req) =>
          req.url().includes("/_vitals/"),
        );
        await page.goto(new URL("blank", base).href);
        await sent;
        assert.equal(reports.length, 1);
        const report = reports[0];
        assert.equal(report.method, "POST");
        assert.equal(report.headers.cookie, undefined);
        assert.equal(report.headers.referer, undefined);
        assert.equal(report.body, null);
        assert.match(
          report.path,
          /^\/_vitals\/[\w-]{8}\/mobile\/app\/\d+\/(?:-|\d+)\/\d+\/(?:-|\d+)\/\d+$/,
        );
        console.log(mode, calls.join(" → "), report.path);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
