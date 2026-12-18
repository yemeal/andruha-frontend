import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let zoom;
before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  zoom = await vite.ssrLoadModule("/src/ui/mediaZoom.ts");
  ({ MEDIA_ZOOM_IDENTITY, MAX_MEDIA_SCALE } = zoom);
});
after(async () => vite?.close());

let MEDIA_ZOOM_IDENTITY;
let MAX_MEDIA_SCALE;
const box = {
  width: 1000,
  height: 800,
  viewportWidth: 1000,
  viewportHeight: 800,
};
const identity = () => ({ ...MEDIA_ZOOM_IDENTITY });
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + " != " + expected);
}
function assertTransformPoint(state, point, expected) {
  near(state.x + point.x * state.scale, expected.x);
  near(state.y + point.y * state.scale, expected.y);
}

test("clamps scale to 1..4 and resets pan at the base scale", () => {
  assert.equal(zoom.clampMediaScale(0.5), 1);
  assert.equal(zoom.clampMediaScale(9), MAX_MEDIA_SCALE);
  assert.equal(zoom.clampMediaScale(Number.NaN), 1);
  assert.deepEqual(
    zoom.clampMediaZoom({ scale: 1, x: 50, y: -30 }, box),
    MEDIA_ZOOM_IDENTITY,
  );
  assert.deepEqual(zoom.clampMediaZoom({ scale: 2, x: 5000, y: -5000 }, box), {
    scale: 2,
    x: 500,
    y: -400,
  });
  assert.deepEqual(
    zoom.clampMediaZoom(
      { scale: 9, x: 0, y: 9999 },
      {
        width: 200,
        height: 150,
        viewportWidth: 1000,
        viewportHeight: 800,
      },
    ),
    { scale: 4, x: 0, y: 0 },
  );
});

test("zoom keeps the content under the focal point in place", () => {
  const focal = { x: 100, y: -50 };
  const state = zoom.zoomToMediaScale(identity(), 2, focal, box);
  assert.deepEqual(state, { scale: 2, x: -100, y: 50 });
  assertTransformPoint(state, focal, focal);
  const clamped = zoom.zoomToMediaScale(
    identity(),
    MAX_MEDIA_SCALE,
    { x: 250, y: 200 },
    box,
  );
  assert.equal(clamped.scale, MAX_MEDIA_SCALE);
  assert.deepEqual(clamped, { scale: 4, x: -750, y: -600 });
  assertTransformPoint(clamped, { x: 250, y: 200 }, { x: 250, y: 200 });
  assert.deepEqual(
    zoom.zoomToMediaScale(clamped, 1, focal, box),
    MEDIA_ZOOM_IDENTITY,
  );
});

test("zoom only pans an axis that overflows the viewport", () => {
  const small = {
    width: 400,
    height: 300,
    viewportWidth: 1000,
    viewportHeight: 800,
  };
  assert.deepEqual(
    zoom.zoomToMediaScale(identity(), 2, { x: 400, y: 300 }, small),
    { scale: 2, x: 0, y: 0 },
  );
  assert.deepEqual(
    zoom.zoomToMediaScale(identity(), 3, { x: 400, y: 300 }, small),
    { scale: 3, x: -100, y: -50 },
  );
});

test("zoomBy multiplies scale and clamps bounds", () => {
  const state = zoom.zoomMediaBy(identity(), 2, { x: 0, y: 0 }, box);
  assert.deepEqual(state, { scale: 2, x: 0, y: 0 });
  assert.equal(
    zoom.zoomMediaBy(state, 10, { x: 0, y: 0 }, box).scale,
    MAX_MEDIA_SCALE,
  );
  assert.deepEqual(
    zoom.zoomMediaBy(state, 0.01, { x: 0, y: 0 }, box),
    MEDIA_ZOOM_IDENTITY,
  );
  assert.deepEqual(zoom.zoomMediaBy(state, -2, { x: 0, y: 0 }, box), state);
});

test("wheel zooms in with negative delta, out with positive and clamps", () => {
  const focal = { x: 120, y: 80 };
  const zoomedIn = zoom.wheelMediaZoom(identity(), -100, focal, box);
  near(zoomedIn.scale, Math.exp(0.2));
  assertTransformPoint(zoomedIn, focal, focal);
  const zoomedOut = zoom.wheelMediaZoom(zoomedIn, 50, focal, box);
  near(zoomedOut.scale, Math.exp(0.1));
  assertTransformPoint(zoomedOut, focal, focal);
  assert.deepEqual(
    zoom.wheelMediaZoom(identity(), 100, focal, box),
    MEDIA_ZOOM_IDENTITY,
  );
  assert.equal(
    zoom.wheelMediaZoom(identity(), -1e6, focal, box).scale,
    MAX_MEDIA_SCALE,
  );
  assert.deepEqual(
    zoom.wheelMediaZoom(identity(), Number.NaN, focal, box),
    MEDIA_ZOOM_IDENTITY,
  );
});

test("pan moves within limits and is disabled at the base scale", () => {
  const state = { scale: 2, x: 0, y: 0 };
  assert.deepEqual(zoom.panMediaZoom(state, 80, -60, box), {
    scale: 2,
    x: 80,
    y: -60,
  });
  assert.deepEqual(zoom.panMediaZoom(state, 9999, -9999, box), {
    scale: 2,
    x: 500,
    y: -400,
  });
  assert.deepEqual(
    zoom.panMediaZoom(identity(), 100, 100, box),
    MEDIA_ZOOM_IDENTITY,
  );
  assert.deepEqual(zoom.panMediaZoom(state, Number.NaN, 10, box), state);
});

test("pinch scales around the midpoint and follows its movement", () => {
  const start = { focal: { x: 40, y: 20 }, distance: 100 };
  const state = zoom.pinchMediaZoom(
    identity(),
    start,
    { focal: { x: 40, y: 20 }, distance: 200 },
    box,
  );
  assert.equal(state.scale, 2);
  assertTransformPoint(state, start.focal, start.focal);
  const moved = zoom.pinchMediaZoom(
    identity(),
    start,
    { focal: { x: 90, y: 70 }, distance: 100 },
    box,
  );
  assert.equal(moved.scale, 1);
  const panOnly = zoom.pinchMediaZoom(
    { scale: 2, x: 0, y: 0 },
    start,
    { focal: { x: 90, y: 70 }, distance: 100 },
    box,
  );
  assert.deepEqual(panOnly, { scale: 2, x: 50, y: 50 });
  const zoomedIn = zoom.pinchMediaZoom(
    identity(),
    start,
    { focal: { x: 40, y: 20 }, distance: 1e6 },
    box,
  );
  assert.equal(zoomedIn.scale, MAX_MEDIA_SCALE);
  assert.deepEqual(
    zoom.pinchMediaZoom(identity(), start, { ...start, distance: 0 }, box),
    MEDIA_ZOOM_IDENTITY,
  );
});

test("pinch keeps an already zoomed content point under the fingers", () => {
  const initial = { scale: 2, x: -80, y: 30 };
  const start = { focal: { x: 120, y: -40 }, distance: 80 };
  const current = { focal: { x: 180, y: 10 }, distance: 160 };
  const state = zoom.pinchMediaZoom(initial, start, current, box);
  assert.equal(state.scale, 4);
  assertTransformPoint(
    state,
    {
      x: (start.focal.x - initial.x) / initial.scale,
      y: (start.focal.y - initial.y) / initial.scale,
    },
    current.focal,
  );
});

test("style exposes CSS variables only outside the identity state", () => {
  assert.equal(zoom.mediaZoomStyle(identity()), undefined);
  assert.deepEqual(zoom.mediaZoomStyle({ scale: 2.5, x: -12, y: 7.5 }), {
    "--media-zoom-scale": "2.5",
    "--media-zoom-x": "-12px",
    "--media-zoom-y": "7.5px",
  });
});
