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

async function checkCloseFade(dialog) {
  const result = await dialog.evaluate((viewer) => {
    const frame = viewer.querySelector(".photo-stage > *");
    viewer.querySelector('[aria-label="закрыть фото"]').click();
    const animations = viewer
      .getAnimations({ subtree: true })
      .filter((a) => a.id.startsWith("media-"));
    const samples = [0, 0.5, 0.95].map((progress) => {
      for (const animation of animations) {
        animation.pause();
        animation.currentTime =
          animation.effect.getTiming().duration * progress;
      }
      return (
        Number(getComputedStyle(viewer).opacity) *
        Number(getComputedStyle(frame).opacity)
      );
    });
    for (const animation of animations) animation.play();
    return { open: viewer.open, count: animations.length, samples };
  });
  assert.ok(result.open && result.count, JSON.stringify(result));
  const [start, middle, end] = result.samples;
  assert.ok(
    start > 0.95 && middle < start && end < 0.05,
    JSON.stringify(result),
  );
  await dialog.waitFor({ state: "detached" });
}

let browser;
try {
  browser = await chromium.launch();
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "no-preference",
    });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin)
        ? route.continue()
        : route.abort(),
    );
    await page.goto(origin + "design-book/index.html#media-loading");
    const example = page.locator(".media-example");
    const dialog = page.locator("#media-demo-viewer dialog[open]");
    const save = async (name) => {
      if (process.argv[3])
        await page.screenshot({
          path: join(process.argv[3], name + "-" + width + ".png"),
        });
    };
    await example
      .locator("img")
      .evaluateAll((images) =>
        Promise.all(images.map((image) => image.decode())),
      );
    await save("media-book");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (const size of [320, 960]) {
      await example
        .locator('[data-size="' + size + '"]')
        .first()
        .click();
      const small = dialog.locator(".pending-poster");
      await small.waitFor();
      await page.waitForFunction(() =>
        document.getAnimations().some((a) => a.id === "media-zoom"),
      );
      await page.waitForFunction(
        () => !document.getAnimations().some((a) => a.id === "media-zoom"),
      );
      const bounds = await small.boundingBox();
      const area = await dialog.locator(".photo-stage").boundingBox();
      assert.equal(await small.evaluate((img) => img.naturalWidth), size);
      assert.ok(
        Math.abs(bounds.width - Math.min(area.width, area.height)) < 1,
        JSON.stringify({ bounds, area }),
      );
      if (size === 320) await save("media-pending");
      const full = dialog.locator(".full-photo");
      await full.waitFor();
      assert.equal(await full.evaluate((img) => img.naturalWidth), 1254);
      const after = await full.boundingBox();
      for (const field of ["width", "height", "x", "y"])
        assert.ok(
          Math.abs(bounds[field] - after[field]) < 1,
          JSON.stringify({ bounds, after }),
        );
      if (size === 320) await save("media-full");
      await checkCloseFade(dialog);
    }
    await page.locator("[name=media-delay][value=error]").check();
    await example.locator("[data-size]").first().click();
    await dialog.getByRole("button", { name: "повторить" }).waitFor();
    await checkCloseFade(dialog);
    await example.locator("[data-size]").first().click();
    await dialog.getByRole("button", { name: "повторить" }).click();
    await dialog.locator(".full-photo").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.locator('[name=media-delay][value="2000"]').check();
    await page.evaluate(() => {
      window.originalDecoded = false;
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = async function () {
        await decode.call(this);
        if (this.src.startsWith("blob:")) {
          window.originalDecoded = true;
          HTMLImageElement.prototype.decode = decode;
        }
      };
    });
    await example.locator("[data-size]").first().click();
    const poster = await dialog.locator(".pending-poster").elementHandle();
    await page.waitForFunction(() =>
      document.getAnimations().some((a) => a.id === "media-zoom"),
    );
    await page.waitForFunction(
      () => !document.getAnimations().some((a) => a.id === "media-zoom"),
    );
    await dialog.evaluate((viewer) => {
      viewer.querySelector('[aria-label="закрыть фото"]').click();
      for (const animation of viewer.getAnimations({ subtree: true })) {
        if (!animation.id.startsWith("media-")) continue;
        animation.pause();
        animation.currentTime = animation.effect.getTiming().duration / 2;
      }
    });
    await page.waitForFunction(() => window.originalDecoded);
    assert.ok(await poster.evaluate((image) => image.isConnected));
    await dialog.evaluate((viewer) => {
      for (const animation of viewer.getAnimations({ subtree: true }))
        if (animation.id.startsWith("media-")) animation.play();
    });
    await dialog.waitFor({ state: "detached" });
    await page.locator('[name=media-delay][value="6000"]').check();
    await example.locator("[data-size]").last().click();
    await dialog.locator(".pending-poster").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      width,
      "320 → original, 960 → original, геометрия, ошибка, повтор, затухание и закрытие во время загрузки",
    );
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
