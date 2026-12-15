import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let layout;
before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ photoLayout: layout } = await vite.ssrLoadModule(
    "/src/messaging/photoLayout.ts",
  ));
});
after(async () => vite?.close());

const tall = 9 / 16,
  wide = 16 / 9,
  portrait = 3 / 4;
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.01, actual + " ≠ " + expected);
}
function rowCounts(ratios) {
  const { cells } = layout(ratios);
  return [...new Set(cells.map((cell) => cell.y))].map(
    (y) => cells.filter((cell) => cell.y === y).length,
  );
}

test("single photos keep their natural aspect and pairs use their orientation", () => {
  for (const ratio of [tall, portrait, 1, wide, 4])
    near(layout([ratio]).ratio, ratio);
  const stack = layout([wide, wide]);
  near(stack.ratio, 1);
  near(stack.cells[1].y, 0.5);
  for (const pair of [
    [tall, portrait],
    [portrait, 4 / 3],
  ]) {
    const { ratio, cells } = layout(pair);
    near(cells[0].width * ratio, pair[0]);
    near(cells[1].width * ratio, pair[1]);
    near(cells[1].height, 1);
  }
});

test("reversing a triple moves the lead photo from the left to the top", () => {
  const { cells } = layout([tall, 1, wide]);
  near(cells[0].height, 1);
  near(cells[0].width, 0.5);
  near(cells[2].y, 0.64);
  const reversed = layout([wide, 1, tall]);
  near(reversed.cells[0].width, 1);
  near(reversed.cells[0].height, 0.5625);
  near(reversed.cells[2].x, 0.5);
});

test("a panorama changes a quartet from a side column to a full-width lead", () => {
  const portraitFirst = layout([tall, 1, wide, 1]);
  near(portraitFirst.ratio, 0.953);
  near(portraitFirst.cells[0].width, 0.59);
  near(portraitFirst.cells[2].height, 0.22);
  near(layout([1, 1, 1, 1]).cells[0].width, 0.64);
  const panorama = layout([tall, 1, wide, 4]);
  near(panorama.ratio, 0.848);
  near(panorama.cells[0].width, 1);
  near(panorama.cells[1].width, 0.18);
  near(panorama.cells[2].width, 0.32);
  near(panorama.cells[3].width, 0.5);
});

test("larger albums balance the rows in selection order", () => {
  const five = [tall, portrait, 1, wide, 4 / 3];
  assert.deepEqual(rowCounts(five), [2, 3]);
  const { cells, ratio } = layout(five);
  near(cells[0].width, 0.5);
  near(cells[2].width, 0.24);
  near(cells[3].width, 0.43);
  near(ratio, 1.345);
  assert.deepEqual(rowCounts(Array(9).fill(1)), [3, 3, 3]);
  assert.deepEqual(
    rowCounts([tall, 1, wide, 4, portrait, wide, 1, 1, 1, 4 / 3]),
    [2, 2, 3, 3],
  );
});

test("every frame is filled once, even with missing sizes or extreme aspect ratios", () => {
  const samples = [1 / 20, 1, 0, 20, portrait, wide, tall, 1, 4, 4 / 3, NaN];
  for (let n = 1; n <= 10; n++)
    for (let start = 0; start < samples.length; start++) {
      const ratios = Array.from(
        { length: n },
        (_, i) => samples[(start + i) % samples.length],
      );
      const { ratio, cells } = layout(ratios);
      assert.ok(ratio > 0 && Number.isFinite(ratio));
      assert.equal(cells.length, n);
      let area = 0;
      for (const [i, c] of cells.entries()) {
        assert.ok(c.x >= 0 && c.y >= 0 && c.width > 0 && c.height > 0);
        assert.ok(c.x + c.width <= 1.00001 && c.y + c.height <= 1.00001);
        area += c.width * c.height;
        for (const p of cells.slice(0, i))
          assert.ok(
            p.x + p.width <= c.x + 0.00001 || p.y + p.height <= c.y + 0.00001,
          );
      }
      assert.ok(Math.abs(1 - area) < 0.00001);
    }
});
