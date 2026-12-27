import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = process.argv[2] ?? "http://127.0.0.1:5175";
const userId = "01941000-0000-7000-8000-000000000001";
const date = "2026-12-07T04:05:00Z";
const profile = {
  user_id: userId,
  display_name: "Алекс Минин",
  username: "alex",
  avatar_key: "01941000-0000-7000-8000-000000000004",
  birthday: { day: 15, month: 11, year: 2001 },
  birthday_visibility: "PARTIAL",
  banner: { kind: "collection", key: "banner-01" },
  banner_visibility: "ALL",
  bio: "Снимаю на плёнку.",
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
  "/api/v1/auth/me": { id: userId, email: "alex@example.test", role: "USER" },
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
  "/api/v1/profiles/me/share-link": { username: "alex", v: "a".repeat(64) },
};
const engine = process.env.PROFILE_ENGINE === "webkit" ? webkit : chromium;
const browser = await engine.launch(
  engine === chromium
    ? { channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome" }
    : {},
);

try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: "dark",
      reducedMotion: "no-preference",
    });
    const unexpected = [];
    await context.routeWebSocket(/\/ws(?:[/?]|$)/, (ws) => journalSocket(ws));
    await context.route("**/api/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (
        path.endsWith("/banner/source/download") ||
        (request.method() !== "GET" && path !== "/api/v1/profiles/batch")
      )
        unexpected.push(`${request.method()} ${path}`);
      return route.fulfill({
        status: path in responses ? 200 : 404,
        json: responses[path] ?? { code: "not_found" },
      });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const screen = (name) => page.locator(`.screen-${name}:not([inert])`);
    const back = page.locator(".sidebar-heading .heading-back button");
    async function settled(name) {
      await screen(name).waitFor();
      await page.waitForFunction(
        () =>
          !document.querySelector(
            ".profile-pane :is(.forward-enter-active,.forward-leave-active,.back-enter-active,.back-leave-active)",
          ),
      );
      await page
        .locator(".sidebar-heading .title-turn")
        .waitFor({ state: "detached" });
    }
    async function travel(from, to, direction, action) {
      const flow = ["home", "edit", "banner"];
      const shared = flow.includes(from) && flow.includes(to);
      await page.evaluate(
        ({ from, to, shared, direction }) => {
          window.profileMotionTrace = {};
          if (shared) {
            window.flowPortrait = document.querySelector(
              ".screen-profile-flow .profile-identity",
            );
            window.flowPortraitHeight =
              window.flowPortrait.getBoundingClientRect().height;
          }
          function recordTitle(event) {
            const element = event.target;
            if (
              !(element instanceof HTMLElement) ||
              !element.matches(".sidebar-heading .title-turn .rotor")
            )
              return;
            const style = getComputedStyle(element);
            window.profileMotionTrace.title = {
              direction: style.animationDirection,
              duration: style.animationDuration,
            };
            document.removeEventListener("animationstart", recordTitle);
          }
          document.addEventListener("animationstart", recordTitle);
          function record(event) {
            const el = event.target;
            if (
              event.propertyName !== "transform" ||
              !(el instanceof HTMLElement)
            )
              return;
            let name;
            if (shared && el.classList.contains("profile-flow-controls")) {
              if (el.classList.contains(`${direction}-leave-active`))
                name = "outgoing";
              if (el.classList.contains(`${direction}-enter-active`))
                name = "incoming";
            } else if (!shared) {
              if (el.classList.contains(`screen-${from}`)) name = "outgoing";
              if (el.classList.contains(`screen-${to}`)) name = "incoming";
            }
            if (!name) return;
            const motion = el
              .getAnimations()
              .find(
                (animation) => animation.transitionProperty === "transform",
              );
            if (!motion) return;
            const frames = motion.effect.getKeyframes();
            const fraction = (frame) => {
              // Сборщик сокращает translateX(38%) до translate(38%).
              const percent = /^translateX?\((-?[\d.]+)%\)$/.exec(
                frame.transform,
              );
              if (percent) return Number(percent[1]) / 100;
              const matrix = new DOMMatrixReadOnly(
                frame.transform === "none" ? undefined : frame.transform,
              );
              return matrix.m41 / el.offsetWidth;
            };
            const start = fraction(frames[0]);
            const end = fraction(frames.at(-1));
            window.profileMotionTrace[name] = {
              start,
              end,
              duration: motion.effect.getTiming().duration,
              inert: el.inert,
            };
            if (
              window.profileMotionTrace.incoming &&
              window.profileMotionTrace.outgoing
            )
              document.removeEventListener("transitionrun", record);
          }
          document.addEventListener("transitionrun", record);
        },
        { from, to, shared, direction },
      );
      await action();
      await screen(to).waitFor();
      await page.waitForFunction(
        () =>
          window.profileMotionTrace.incoming &&
          window.profileMotionTrace.outgoing &&
          window.profileMotionTrace.title,
      );
      const trace = await page.evaluate(() => window.profileMotionTrace);
      const approximate = (a, b) =>
        assert.ok(Math.abs(a - b) < 0.015, JSON.stringify(trace));
      approximate(trace.incoming.start, direction === "forward" ? 0.38 : -0.24);
      approximate(trace.incoming.end, 0);
      approximate(trace.outgoing.start, 0);
      approximate(trace.outgoing.end, direction === "forward" ? -0.24 : 0.38);
      assert.equal(trace.incoming.duration, 320);
      assert.equal(trace.outgoing.duration, 320);
      assert.equal(trace.outgoing.inert, true);
      assert.equal(
        trace.title.direction,
        direction === "forward" ? "normal" : "reverse",
      );
      assert.equal(trace.title.duration, "0.46s");
      await settled(to);
      if (shared) {
        assert.ok(
          await page.evaluate(
            () =>
              document.querySelector(
                ".screen-profile-flow .profile-identity",
              ) === window.flowPortrait,
          ),
        );
        const heightDelta = await page.evaluate(() =>
          Math.abs(
            window.flowPortrait.getBoundingClientRect().height -
              window.flowPortraitHeight,
          ),
        );
        assert.ok(
          heightDelta < 1,
          `Profile preview height changed by ${heightDelta}px`,
        );
      }
    }
    async function assertMotion(locator, name, duration) {
      const actual = await locator.evaluate((el) => ({
        name: getComputedStyle(el).animationName,
        duration: getComputedStyle(el).animationDuration,
      }));
      assert.equal(actual.name, name);
      assert.equal(actual.duration, duration);
    }

    await page.goto(`${origin}/app`);
    await page.getByRole("button", { name: "открыть свой профиль" }).click();
    await settled("home");
    await page
      .locator(".profile-entrance-enter-active")
      .waitFor({ state: "detached" });
    for (const section of [
      "privacy",
      "notifications",
      "sessions",
      "appearance",
      "birthday",
    ]) {
      await travel("home", section, "forward", () =>
        screen("home").locator(`[data-profile-focus="${section}"]`).click(),
      );
      if (section === "appearance") {
        const check = screen(section).locator(".choice-check");
        await assertMotion(check, "lens-press", "0.345s");
      }
      await travel(section, "home", "back", () => back.click());
    }
    await travel("home", "qr", "forward", () =>
      screen("home").locator('[data-profile-focus="qr"]').click(),
    );
    await travel("qr", "qrstyle", "forward", () =>
      screen("qr").locator('[data-profile-focus="qrstyle"]').click(),
    );
    const qrPalettes = screen("qrstyle").getByRole("group", {
      name: "градиенты под аватарку",
    });
    await qrPalettes.getByRole("button").first().waitFor();
    assert.equal(await qrPalettes.getByRole("button").count(), 6);
    assert.ok(
      await screen("qrstyle")
        .getByRole("button", { name: "сохранить фон" })
        .isDisabled(),
    );
    await screen("qrstyle")
      .locator(".banner-controls")
      .evaluate((element) => {
        window.colorSection = element;
      });
    await screen("qrstyle")
      .getByRole("button", { name: "настроить градиент" })
      .click();
    await screen("qrstyle").locator('[data-pick="0"]').click();
    await screen("qrstyle").locator(".banner-controls .color-plane").waitFor();
    assert.ok(
      await page.evaluate(
        () =>
          document.querySelector(".screen-qrstyle .banner-controls") ===
          window.colorSection,
      ),
    );
    const cursor = screen("qrstyle").locator(".color-cursor");
    assert.equal(
      await cursor.evaluate((el) => getComputedStyle(el).transitionDuration),
      "0.15s",
    );
    await screen("qrstyle")
      .locator(".picker-actions")
      .getByRole("button", { name: "отмена", exact: true })
      .click();
    await screen("qrstyle").locator(".banner-options:not([inert])").waitFor();
    await travel("qrstyle", "qr", "back", () => back.click());
    await travel("qr", "home", "back", () => back.click());

    await travel("home", "edit", "forward", () =>
      page.getByRole("button", { name: "изменить профиль" }).click(),
    );
    await travel("edit", "photo", "forward", () =>
      screen("edit").locator('[data-profile-focus="photo"]').click(),
    );
    await travel("photo", "crop", "forward", () =>
      screen("photo").locator('[data-profile-focus="recrop"]').click(),
    );
    const zoom = screen("crop").getByRole("button", {
      name: "увеличить",
      exact: true,
    });
    await zoom.click();
    await assertMotion(
      screen("crop").locator(".zoom-tools output span"),
      "lens-press",
      "0.235s",
    );
    await assertMotion(zoom.locator(".glass-press"), "flash", "0.415s");
    await zoom.locator(".glass-press").waitFor({ state: "detached" });
    await screen("crop").getByRole("radio", { name: "в профиле" }).click();
    await assertMotion(
      screen("crop").locator(".live-frame"),
      "float-in",
      "0.26s",
    );
    await back.click();
    await travel("crop", "photo", "back", () =>
      page.getByRole("button", { name: "не сохранять", exact: true }).click(),
    );
    await travel("photo", "edit", "back", () => back.click());

    await screen("edit")
      .locator('[data-profile-focus="banner"]')
      .evaluate((element) => {
        window.bannerActionElement = element;
      });
    await travel("edit", "banner", "forward", () =>
      screen("edit").locator('[data-profile-focus="banner"]').click(),
    );
    assert.ok(
      await page.evaluate(
        () =>
          document.querySelector(
            ".screen-banner .morph-banner-action.is-compact",
          ) === window.bannerActionElement,
      ),
    );
    const palette = screen("banner").locator(".banner-controls");
    await palette.getByRole("radio", { name: "цвет", exact: true }).click();
    await page.waitForTimeout(360);
    const solidHeight = (await palette.boundingBox()).height;
    await palette.getByRole("radio", { name: "градиент", exact: true }).click();
    const avatarPresets = palette.getByRole("group", {
      name: "градиенты под аватарку",
    });
    await avatarPresets.getByRole("button").first().waitFor();
    assert.equal(await avatarPresets.getByRole("button").count(), 6);
    assert.equal(
      await palette.getByRole("group", { name: "готовые градиенты" }).count(),
      0,
    );
    assert.equal(
      await palette
        .getByRole("button", { name: "под аватарку", exact: true })
        .count(),
      0,
    );
    assert.equal(
      await palette
        .getByRole("radiogroup", { name: "форма градиента" })
        .count(),
      0,
    );
    await page.waitForTimeout(360);
    assert.ok(
      Math.abs((await palette.boundingBox()).height - solidHeight) <= 2,
    );
    const suggested = avatarPresets.getByRole("button", {
      name: "цвета аватарки",
    });
    await suggested.click();
    await palette.getByRole("button", { name: "случайный градиент" }).click();
    assert.equal(await suggested.getAttribute("aria-pressed"), "false");
    await palette.getByRole("button", { name: "отменить правку" }).click();
    assert.equal(await suggested.getAttribute("aria-pressed"), "true");
    await palette.getByRole("button", { name: "повторить правку" }).click();
    assert.equal(await suggested.getAttribute("aria-pressed"), "false");
    await suggested.click();
    const quickHeight = (await palette.boundingBox()).height;
    await palette.getByRole("button", { name: "настроить градиент" }).click();
    await palette
      .getByRole("radiogroup", { name: "форма градиента" })
      .waitFor();
    assert.ok(
      await palette.evaluate((element) =>
        element
          .getAnimations()
          .some((animation) =>
            animation.effect.getKeyframes().some((frame) => frame.height),
          ),
      ),
    );
    await page.waitForTimeout(360);
    assert.ok((await palette.boundingBox()).height > quickHeight);
    const angle = palette.getByRole("spinbutton", { name: "угол в градусах" });
    await angle.fill("123");
    await angle.press("Enter");
    assert.equal(await angle.inputValue(), "123");
    await palette.evaluate((element) => {
      window.colorSection = element;
    });
    await palette.locator('[data-pick="1"]').click();
    await palette.locator(".color-editor .color-plane").waitFor();
    assert.ok(
      await page.evaluate(
        () =>
          document.querySelector(".screen-banner .banner-controls") ===
          window.colorSection,
      ),
    );
    const colorInput = palette.locator("#color-code");
    const originalColor = await colorInput.inputValue();
    const applyColor = screen("banner")
      .locator(".picker-actions")
      .getByRole("button", { name: "готово", exact: true });
    await colorInput.fill("#zz");
    assert.ok(await applyColor.isDisabled());
    await colorInput.fill(originalColor);
    assert.ok(await applyColor.isEnabled());
    await applyColor.click();
    await palette.locator(".banner-options:not([inert])").waitFor();
    await page.waitForTimeout(360);
    const plus = palette.getByRole("button", { name: "добавить цвет" });
    const rotate = palette.getByRole("button", { name: "повернуть градиент" });
    const reverse = palette.getByRole("button", {
      name: "поменять цвета местами",
    });
    const plusBefore = await plus.boundingBox();
    const rotationBefore = await rotate.boundingBox();
    const reverseBefore = await reverse.boundingBox();
    const outline = palette.locator(".split-surface .split-outline");
    const collapsed = await outline.getAttribute("d");
    await plus.click();
    assert.equal(
      await palette.locator(".split-actions .glass-press").count(),
      0,
    );
    await page.waitForFunction(() => {
      const surface = document.querySelector(".screen-banner .split-surface");
      return (
        surface?.getBoundingClientRect().width >= 70 &&
        surface
          .querySelector(".split-outline")
          ?.getAttribute("d")
          .includes(" H ")
      );
    });
    await page.waitForFunction(() =>
      document
        .querySelector(".screen-banner .split-surface .split-outline")
        ?.getAttribute("d")
        .includes(" C "),
    );
    const connected = await outline.getAttribute("d");
    assert.notEqual(connected, collapsed);
    assert.equal(connected.match(/M /g).length, 1);
    await page.waitForTimeout(560);
    const minus = palette.getByRole("button", {
      name: /убрать последний .*цвет/,
    });
    const plusAfter = await plus.boundingBox();
    assert.ok((await minus.boundingBox()).x < plusAfter.x);
    assert.ok(
      Math.abs(
        plusBefore.x + plusBefore.width - plusAfter.x - plusAfter.width,
      ) < 2,
    );
    assert.equal((await outline.getAttribute("d")).match(/M /g).length, 2);
    assert.ok(
      await palette.locator(".split-surface").evaluate((element) => {
        const [base, sheen] = element.querySelectorAll("path");
        return base.getAttribute("d") === sheen.getAttribute("d");
      }),
    );
    assert.ok(Math.abs((await rotate.boundingBox()).x - rotationBefore.x) < 1);
    assert.ok(Math.abs((await reverse.boundingBox()).x - reverseBefore.x) < 1);
    await minus.click();
    await page.waitForFunction(() =>
      document
        .querySelector(".screen-banner .split-surface .split-outline")
        ?.getAttribute("d")
        .includes(" C "),
    );
    await page.waitForFunction(() => {
      const surface = document.querySelector(".screen-banner .split-surface");
      return (
        surface?.getBoundingClientRect().width >= 62 &&
        surface
          .querySelector(".split-outline")
          ?.getAttribute("d")
          .includes(" H ")
      );
    });
    await page.waitForTimeout(560);
    assert.equal(await outline.getAttribute("d"), collapsed);
    assert.ok(Math.abs((await rotate.boundingBox()).x - rotationBefore.x) < 1);
    await palette.getByRole("radio", { name: "фото", exact: true }).click();
    await page.waitForTimeout(360);
    await assertMotion(
      screen("banner").locator(".collection-link"),
      "float-in",
      "0.26s",
    );
    await travel("banner", "crop", "forward", () =>
      screen("banner").locator('[data-profile-focus="recrop-banner"]').click(),
    );
    await back.click();
    await travel("crop", "banner", "back", () =>
      page.getByRole("button", { name: "не сохранять", exact: true }).click(),
    );
    await travel("banner", "collection", "forward", () =>
      screen("banner").locator('[data-profile-focus="collection"]').click(),
    );
    const tiles = screen("collection").locator(".collection-grid button");
    await assertMotion(tiles.first(), "float-in", "0.295s");
    assert.deepEqual(
      await tiles.evaluateAll((elements) =>
        elements
          .slice(0, 3)
          .map((el) => Number.parseFloat(getComputedStyle(el).animationDelay)),
      ),
      [0, 0.021, 0.042],
    );
    await screen("collection").getByRole("radio", { name: "мемы" }).click();
    await page.waitForFunction(
      () =>
        !document.querySelector(
          ".screen-collection :is(.collection-reveal-enter-active, .collection-reveal-leave-active)",
        ),
    );
    const selected = tiles.nth(1);
    const selectedName = await selected.getAttribute("aria-label");
    await page.evaluate(() => {
      window.bannerReveal = [];
      function record(event) {
        if (
          !event.target.matches?.(".screen-collection .banner-picture img") ||
          event.propertyName !== "transform"
        )
          return;
        const transition = event.target
          .getAnimations()
          .find((motion) => motion.transitionProperty === "transform");
        if (!transition) return;
        window.bannerReveal.push(transition.effect.getTiming().duration);
        if (window.bannerReveal.length === 2)
          document.removeEventListener("transitionrun", record);
      }
      document.addEventListener("transitionrun", record);
    });
    await selected.click();
    await page.waitForFunction(() => window.bannerReveal.length === 2);
    assert.deepEqual(
      await page.evaluate(() => window.bannerReveal),
      [380, 380],
    );
    await assertMotion(
      selected.locator(".choice-check"),
      "lens-press",
      "0.345s",
    );
    await travel("collection", "crop", "forward", () =>
      screen("collection")
        .locator('[data-profile-focus="recrop-collection"]')
        .click(),
    );
    await back.click();
    await travel("crop", "collection", "back", () =>
      page.getByRole("button", { name: "не сохранять", exact: true }).click(),
    );
    assert.equal(
      await screen("collection")
        .getByRole("button", { name: selectedName, exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    await travel("collection", "crop", "forward", () =>
      screen("collection")
        .locator('[data-profile-focus="recrop-collection"]')
        .click(),
    );
    await travel("crop", "banner", "back", () =>
      screen("crop")
        .getByRole("button", { name: "сохранить баннер", exact: true })
        .click(),
    );
    await screen("banner")
      .getByRole("button", { name: "сохранить баннер", exact: true })
      .waitFor();
    await back.click();
    await travel("banner", "edit", "back", () =>
      page.getByRole("button", { name: "не сохранять", exact: true }).click(),
    );
    await travel("edit", "home", "back", () => back.click());

    await page.emulateMedia({ reducedMotion: "reduce" });
    await screen("home").locator('[data-profile-focus="appearance"]').click();
    await settled("appearance");
    await assertMotion(
      screen("appearance").locator(".choice-check"),
      "none",
      "0s",
    );
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log(
      `PASS ${engine.name()} ${mobile ? "mobile" : "desktop"}: profile screen motion, glass press, collection crop history and reduced motion`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
