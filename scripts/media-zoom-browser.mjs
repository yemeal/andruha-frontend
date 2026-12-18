import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const server = await createServer({
  root,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const origin = server.resolvedUrls.local[0];
const fixture = origin + "scripts/media-zoom-fixture.html?mode=";

function near(actual, expected, tolerance = 1) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    actual + " != " + expected + " (tolerance " + tolerance + ")",
  );
}

async function openViewer(browser, mode, { viewport, mobile = false }) {
  const page = await browser.newPage({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "no-preference",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  if (mode === "poster")
    await page.route("**/missing-original.png", (route) => route.abort());
  await page.goto(fixture + mode);
  const dialog = page.locator("dialog.photo-viewer[open]");
  await dialog.waitFor();
  return { page, dialog, errors };
}

function zoomState(page) {
  return page.evaluate(() => {
    const stage = document.querySelector(
      "dialog.photo-viewer[open] .photo-stage",
    );
    if (!stage) return null;
    const style = getComputedStyle(stage);
    const rawScale = style.getPropertyValue("--media-zoom-scale").trim();
    const rawX = style.getPropertyValue("--media-zoom-x").trim();
    const rawY = style.getPropertyValue("--media-zoom-y").trim();
    return {
      zoomed: stage.hasAttribute("data-zoomed"),
      panning: stage.hasAttribute("data-panning"),
      rawScale,
      rawX,
      rawY,
      scale: rawScale ? Number(rawScale) : 1,
      x: rawX ? parseFloat(rawX) : 0,
      y: rawY ? parseFloat(rawY) : 0,
      viewportScale: window.visualViewport?.scale ?? 1,
      devicePixelRatio: window.devicePixelRatio,
    };
  });
}

async function waitImage(page, selector = ".photo-stage > img") {
  await page.waitForFunction((selector) => {
    const image = document.querySelector(
      "dialog.photo-viewer[open] " + selector,
    );
    return image?.complete && image.naturalWidth > 0;
  }, selector);
}

async function waitVideo(page) {
  await page.waitForFunction(
    () => {
      const video = document.querySelector("dialog.photo-viewer[open] video");
      return video && video.readyState >= 2 && video.videoWidth > 0;
    },
    null,
    { timeout: 15000 },
  );
  await page.evaluate(() => {
    document.querySelector("dialog.photo-viewer[open] video")?.pause();
  });
}

async function wheel(page, cdp, point, deltaY, modifiers) {
  await page.mouse.move(point.x, point.y);
  await page.evaluate(() => {
    window.__wheel.length = 0;
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: point.x,
    y: point.y,
    deltaX: 0,
    deltaY,
    modifiers,
  });
  await page.waitForFunction(() => window.__wheel.length > 0);
}

async function waitScaled(page, minimum = 1.2) {
  await page.waitForFunction((minimum) => {
    const stage = document.querySelector(
      "dialog.photo-viewer[open] .photo-stage",
    );
    if (!stage) return false;
    const raw = getComputedStyle(stage)
      .getPropertyValue("--media-zoom-scale")
      .trim();
    return Number(raw || "1") > minimum;
  }, minimum);
}

function findBackdrop(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector("dialog.photo-viewer[open]");
    if (!dialog) return null;
    const stage = dialog.querySelector(".photo-stage");
    const dialogRect = dialog.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    for (
      let y = Math.ceil(stageRect.top) + 3;
      y < stageRect.bottom - 2;
      y += 8
    ) {
      for (
        let x = Math.ceil(stageRect.left) + 3;
        x < stageRect.right - 2;
        x += 8
      ) {
        if (document.elementFromPoint(x, y) === stage)
          return { x, y, target: "stage" };
      }
    }
    const candidates = [
      [dialogRect.left + 3, dialogRect.top + dialogRect.height / 2],
      [dialogRect.right - 3, dialogRect.top + dialogRect.height / 2],
      [dialogRect.left + dialogRect.width / 2, dialogRect.bottom - 3],
      [dialogRect.left + dialogRect.width / 2, dialogRect.top + 3],
    ];
    for (const [x, y] of candidates) {
      const target = document.elementFromPoint(x, y);
      if (target === dialog || target === stage)
        return { x, y, target: target === stage ? "stage" : "dialog" };
    }
    return null;
  });
}

async function pinch(cdp, centerX, centerY, fromHalf, toHalf, steps = 6) {
  const points = (half) => [
    { x: centerX - half, y: centerY, id: 1 },
    { x: centerX + half, y: centerY, id: 2 },
  ];
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: points(fromHalf),
  });
  for (let step = 1; step <= steps; step++) {
    const half = fromHalf + ((toHalf - fromHalf) * step) / steps;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: points(half),
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

async function swipe(cdp, from, to, steps = 6) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: from.x, y: from.y }],
  });
  for (let step = 1; step <= steps; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: from.x + ((to.x - from.x) * step) / steps,
          y: from.y + ((to.y - from.y) * step) / steps,
        },
      ],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

async function desktopPhoto(browser) {
  const { page, dialog, errors } = await openViewer(browser, "photo", {
    viewport: { width: 1200, height: 800 },
  });
  try {
    await waitImage(page);
    const image = dialog.locator(".photo-stage > img");
    const initial = await zoomState(page);
    assert.equal(initial.zoomed, false);
    const box = await image.boundingBox();
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cursor = {
      x: box.x + box.width * 0.56,
      y: box.y + box.height * 0.42,
    };
    const cdp = await page.context().newCDPSession(page);

    await wheel(page, cdp, cursor, -400, 2);
    await waitScaled(page, 1.5);
    const zoomed = await zoomState(page);
    assert.equal(zoomed.zoomed, true);
    assert.ok(zoomed.scale > 1.5 && zoomed.scale <= 4, String(zoomed.scale));
    assert.equal(zoomed.viewportScale, 1);
    near(zoomed.devicePixelRatio, initial.devicePixelRatio, 0);
    const zoomWheel = await page.evaluate(() => window.__wheel.at(-1));
    assert.equal(zoomWheel.ctrlKey, true);
    assert.equal(zoomWheel.defaultPrevented, true);
    assert.notEqual(
      await image.evaluate((element) => getComputedStyle(element).transform),
      "none",
    );
    const zoomedBox = await image.boundingBox();
    near(zoomedBox.width, box.width * zoomed.scale, 1.5);
    near(
      center.x + zoomed.x + (cursor.x - center.x) * zoomed.scale,
      cursor.x,
      1.5,
    );
    near(
      center.y + zoomed.y + (cursor.y - center.y) * zoomed.scale,
      cursor.y,
      1.5,
    );

    const beforePlain = await zoomState(page);
    await wheel(page, cdp, cursor, -200, 0);
    await delay(40);
    const afterPlain = await zoomState(page);
    near(afterPlain.scale, beforePlain.scale, 1e-6);
    const plainWheel = await page.evaluate(() => window.__wheel.at(-1));
    assert.equal(plainWheel.ctrlKey, false);
    assert.equal(plainWheel.defaultPrevented, false);

    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + 60, center.y + 35, { steps: 5 });
    await page.waitForFunction(() =>
      document
        .querySelector("dialog.photo-viewer[open] .photo-stage")
        ?.hasAttribute("data-panning"),
    );
    await page.mouse.up();
    const panned = await zoomState(page);
    assert.equal(panned.panning, false);
    assert.equal(panned.zoomed, true);
    assert.ok(
      Math.abs(panned.x - beforePlain.x) > 1 ||
        Math.abs(panned.y - beforePlain.y) > 1,
      "mouse pan moves the image",
    );
    near(panned.scale, beforePlain.scale, 1e-6);

    await delay(400);
    const backdrop = await findBackdrop(page);
    assert.ok(backdrop);
    await page.mouse.click(backdrop.x, backdrop.y);
    await page.waitForFunction(() => {
      const stage = document.querySelector(
        "dialog.photo-viewer[open] .photo-stage",
      );
      return stage && !stage.hasAttribute("data-zoomed");
    });
    const reset = await zoomState(page);
    assert.equal(reset.zoomed, false);
    near(reset.scale, 1, 1e-6);
    assert.equal(reset.rawScale, "");
    assert.equal(
      await page.evaluate(
        () => !!document.querySelector("dialog.photo-viewer[open]"),
      ),
      true,
      "backdrop click resets zoom without closing",
    );

    await wheel(page, cdp, cursor, -300, 2);
    await waitScaled(page);
    await page.keyboard.press("Escape");
    const animationIds = await page.evaluate(
      () =>
        document
          .querySelector("dialog.photo-viewer")
          ?.getAnimations({ subtree: true })
          .map((animation) => animation.id) ?? [],
    );
    assert.ok(
      animationIds.includes("media-fade"),
      JSON.stringify(animationIds),
    );
    assert.ok(
      !animationIds.includes("media-zoom"),
      JSON.stringify(animationIds),
    );
    await page.waitForFunction(
      () => !document.querySelector("dialog.photo-viewer")?.open,
    );
    await page.waitForFunction(() => window.__events.closed === 1);
    assert.deepEqual(errors, []);
    console.log(
      "desktop photo: wheel zoom, plain wheel, pan, backdrop reset, fade close OK",
    );
  } finally {
    await page.close();
  }
}

async function desktopVideo(browser) {
  const { page, dialog, errors } = await openViewer(browser, "video", {
    viewport: { width: 1200, height: 800 },
  });
  try {
    await waitVideo(page);
    await page.waitForFunction(
      () =>
        !document
          .querySelector("dialog.photo-viewer[open] .video-player")
          ?.classList.contains("idle"),
    );
    const video = dialog.locator("video");
    const player = dialog.locator(".video-player");
    const controls = dialog.locator(".video-controls");
    const viewport = dialog.locator(".video-viewport");
    const playerBox = await player.boundingBox();
    const controlsBox = await controls.boundingBox();
    const viewportBox = await viewport.boundingBox();
    const videoBox = await video.boundingBox();
    const point = {
      x: videoBox.x + videoBox.width / 2,
      y: videoBox.y + videoBox.height * 0.4,
    };
    const cdp = await page.context().newCDPSession(page);

    await wheel(page, cdp, point, -400, 2);
    await waitScaled(page, 1.5);
    const zoomed = await zoomState(page);
    assert.equal(zoomed.zoomed, true);
    assert.ok(zoomed.scale > 1.5 && zoomed.scale <= 4, String(zoomed.scale));
    for (const [locator, before] of [
      [player, playerBox],
      [controls, controlsBox],
      [viewport, viewportBox],
    ]) {
      const after = await locator.boundingBox();
      for (const field of ["x", "y", "width", "height"])
        near(after[field], before[field], 0.6);
    }
    assert.equal(
      await viewport.evaluate((element) => getComputedStyle(element).overflow),
      "hidden",
    );
    assert.notEqual(
      await dialog
        .locator(".video-picture")
        .evaluate((element) => getComputedStyle(element).transform),
      "none",
    );
    const scaledVideoBox = await video.boundingBox();
    assert.ok(scaledVideoBox.width > videoBox.width * 1.5 - 1);

    const pausedBefore = await video.evaluate((element) => element.paused);
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction((before) => {
      const element = document.querySelector("dialog.photo-viewer[open] video");
      return element && element.paused !== before;
    }, pausedBefore);
    const afterClick = await zoomState(page);
    assert.equal(afterClick.zoomed, true);
    near(afterClick.scale, zoomed.scale, 1e-6);
    await video.evaluate((element) => element.pause());

    const beforePan = await zoomState(page);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x - 50, point.y - 30, { steps: 5 });
    await page.waitForFunction(() =>
      document
        .querySelector("dialog.photo-viewer[open] .photo-stage")
        ?.hasAttribute("data-panning"),
    );
    await page.mouse.up();
    const afterPan = await zoomState(page);
    assert.equal(afterPan.zoomed, true);
    assert.ok(
      Math.abs(afterPan.x - beforePan.x) > 1 ||
        Math.abs(afterPan.y - beforePan.y) > 1,
      "mouse pan moves the video",
    );
    assert.equal(
      await video.evaluate((element) => element.paused),
      true,
      "pan release click must not toggle video playback",
    );
    const controlsAfterPan = await controls.boundingBox();
    for (const field of ["x", "y", "width", "height"])
      near(controlsAfterPan[field], controlsBox[field], 0.6);

    await page.keyboard.press("Escape");
    const animationIds = await page.evaluate(
      () =>
        document
          .querySelector("dialog.photo-viewer")
          ?.getAnimations({ subtree: true })
          .map((animation) => animation.id) ?? [],
    );
    assert.ok(
      animationIds.includes("media-fade"),
      JSON.stringify(animationIds),
    );
    assert.ok(
      !animationIds.includes("media-zoom"),
      JSON.stringify(animationIds),
    );
    await page.waitForFunction(
      () => !document.querySelector("dialog.photo-viewer")?.open,
    );
    assert.deepEqual(errors, []);
    console.log(
      "desktop video: wheel zoom, fixed controls, click toggle, pan, fade close OK",
    );
  } finally {
    await page.close();
  }
}

async function desktopPoster(browser) {
  const { page, dialog, errors } = await openViewer(browser, "poster", {
    viewport: { width: 1000, height: 760 },
  });
  try {
    const poster = dialog.locator(".pending-poster");
    await poster.waitFor();
    await waitImage(page, ".pending-poster");
    const box = await poster.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await wheel(
      page,
      cdp,
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      -300,
      2,
    );
    await waitScaled(page);
    const state = await zoomState(page);
    assert.equal(state.zoomed, true);
    assert.notEqual(
      await poster.evaluate((element) => getComputedStyle(element).transform),
      "none",
    );
    assert.deepEqual(errors, []);
    console.log("poster: zoom OK");
  } finally {
    await page.close();
  }
}

async function desktopNoZoom(browser, mode, selector, label) {
  const { page, dialog, errors } = await openViewer(browser, mode, {
    viewport: { width: 1000, height: 760 },
  });
  try {
    const content = dialog.locator(selector);
    await content.waitFor();
    await page.waitForFunction((selector) => {
      const element = document.querySelector(
        "dialog.photo-viewer[open] " + selector,
      );
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }, selector);
    const box = await content.boundingBox();
    let point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (mode === "embed") {
      const stage = await dialog.locator(".photo-stage").boundingBox();
      point = { x: stage.x + 12, y: stage.y + 12 };
    }
    const cdp = await page.context().newCDPSession(page);
    await wheel(page, cdp, point, -300, 2);
    await delay(80);
    const state = await zoomState(page);
    assert.equal(state.zoomed, false, label);
    assert.equal(state.rawScale, "", label);
    assert.equal(
      await content.evaluate((element) => getComputedStyle(element).transform),
      "none",
      label,
    );
    const event = await page.evaluate(() => window.__wheel.at(-1));
    assert.equal(event.ctrlKey, true, label);
    assert.equal(event.defaultPrevented, true, label);
    assert.deepEqual(errors, []);
    console.log(label + " OK");
  } finally {
    await page.close();
  }
}

async function mobilePhoto(browser) {
  const { page, dialog, errors } = await openViewer(browser, "photo", {
    viewport: { width: 390, height: 844 },
    mobile: true,
  });
  try {
    await waitImage(page);
    const image = dialog.locator(".photo-stage > img");
    const box = await image.boundingBox();
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await page.context().newCDPSession(page);

    await page.evaluate(() => {
      window.__lastTouchMove = null;
    });
    await pinch(cdp, center.x, center.y, 40, 75);
    await waitScaled(page, 1.5);
    const zoomed = await zoomState(page);
    assert.equal(zoomed.zoomed, true);
    assert.ok(zoomed.scale > 1.5 && zoomed.scale <= 4, String(zoomed.scale));
    assert.equal(zoomed.viewportScale, 1);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    const touchMove = await page.evaluate(() => window.__lastTouchMove);
    assert.equal(touchMove.defaultPrevented, true);
    near(
      await image.evaluate(
        (element) => new DOMMatrix(getComputedStyle(element).transform).a,
      ),
      zoomed.scale,
      0.02,
    );

    const beforePan = await zoomState(page);
    await swipe(
      cdp,
      { x: center.x + 30, y: center.y },
      { x: center.x - 80, y: center.y + 30 },
    );
    const panned = await zoomState(page);
    assert.equal(panned.zoomed, true);
    assert.ok(
      Math.abs(panned.x - beforePan.x) > 1 ||
        Math.abs(panned.y - beforePan.y) > 1,
      "one-finger pan moves the zoomed photo",
    );
    assert.deepEqual(await page.evaluate(() => window.__events.moves), []);
    assert.equal(
      await page.evaluate(
        () => !!document.querySelector("dialog.photo-viewer[open]"),
      ),
      true,
    );

    await delay(400);
    const backdrop = await findBackdrop(page);
    assert.ok(backdrop);
    await page.touchscreen.tap(backdrop.x, backdrop.y);
    await page.waitForFunction(() => {
      const stage = document.querySelector(
        "dialog.photo-viewer[open] .photo-stage",
      );
      return stage && !stage.hasAttribute("data-zoomed");
    });
    const reset = await zoomState(page);
    assert.equal(reset.zoomed, false);
    near(reset.scale, 1, 1e-6);
    assert.equal(
      await page.evaluate(
        () => !!document.querySelector("dialog.photo-viewer[open]"),
      ),
      true,
      "backdrop tap resets zoom without closing",
    );

    await swipe(cdp, center, { x: center.x - 140, y: center.y });
    assert.deepEqual(await page.evaluate(() => window.__events.moves), [1]);
    assert.equal(
      await page.evaluate(
        () => !!document.querySelector("dialog.photo-viewer[open]"),
      ),
      true,
    );
    await swipe(cdp, center, { x: center.x, y: center.y + 150 });
    await page.waitForFunction(
      () => !document.querySelector("dialog.photo-viewer")?.open,
    );
    assert.deepEqual(errors, []);
    console.log(
      "mobile photo: pinch zoom, pan instead of swipe, backdrop reset, swipes OK",
    );
  } finally {
    await page.close();
  }
}

async function mobileVideo(browser) {
  const { page, dialog, errors } = await openViewer(browser, "video", {
    viewport: { width: 390, height: 844 },
    mobile: true,
  });
  try {
    await waitVideo(page);
    await page.waitForFunction(
      () =>
        !document
          .querySelector("dialog.photo-viewer[open] .video-player")
          ?.classList.contains("idle"),
    );
    const video = dialog.locator("video");
    const player = dialog.locator(".video-player");
    const controls = dialog.locator(".video-controls");
    const viewport = dialog.locator(".video-viewport");
    const playerBox = await player.boundingBox();
    const controlsBox = await controls.boundingBox();
    const videoBox = await video.boundingBox();
    const center = {
      x: videoBox.x + videoBox.width / 2,
      y: videoBox.y + videoBox.height * 0.4,
    };
    const cdp = await page.context().newCDPSession(page);

    await pinch(cdp, center.x, center.y, 35, 70);
    await waitScaled(page, 1.4);
    const zoomed = await zoomState(page);
    assert.equal(zoomed.zoomed, true);
    assert.ok(zoomed.scale > 1.4 && zoomed.scale <= 4, String(zoomed.scale));
    assert.equal(zoomed.viewportScale, 1);
    for (const field of ["x", "y", "width", "height"]) {
      near((await controls.boundingBox())[field], controlsBox[field], 0.6);
      near((await player.boundingBox())[field], playerBox[field], 0.6);
    }
    assert.equal(
      await viewport.evaluate((element) => getComputedStyle(element).overflow),
      "hidden",
    );
    assert.notEqual(
      await dialog
        .locator(".video-picture")
        .evaluate((element) => getComputedStyle(element).transform),
      "none",
    );
    const scaledVideoBox = await video.boundingBox();
    assert.ok(scaledVideoBox.width > videoBox.width * 1.3);

    const beforeTap = await zoomState(page);
    const pausedBefore = await video.evaluate((element) => element.paused);
    await dialog.locator(".video-toolbar .video-action").first().tap();
    await page.waitForFunction((before) => {
      const element = document.querySelector("dialog.photo-viewer[open] video");
      return element && element.paused !== before;
    }, pausedBefore);
    const afterTap = await zoomState(page);
    assert.equal(afterTap.zoomed, true);
    near(afterTap.scale, beforeTap.scale, 1e-6);
    near(afterTap.x, beforeTap.x, 0.01);
    near(afterTap.y, beforeTap.y, 0.01);
    for (const field of ["x", "y", "width", "height"])
      near((await controls.boundingBox())[field], controlsBox[field], 0.6);
    assert.deepEqual(errors, []);
    console.log(
      "mobile video: pinch zoom, fixed controls, control tap without pan OK",
    );
  } finally {
    await page.close();
  }
}

let browser;
try {
  browser = await chromium.launch();
  await desktopPhoto(browser);
  await desktopVideo(browser);
  await desktopPoster(browser);
  await desktopNoZoom(browser, "embed", "iframe", "embed: not scaled");
  await desktopNoZoom(
    browser,
    "skeleton",
    ".ui-skeleton",
    "skeleton: not scaled",
  );
  await desktopNoZoom(
    browser,
    "error",
    ".photo-stage > button",
    "error: not scaled",
  );
  await mobilePhoto(browser);
  await mobileVideo(browser);
} finally {
  await browser?.close();
  await server.close();
}
