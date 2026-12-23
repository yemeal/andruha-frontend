import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let palette;
before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  palette = await vite.ssrLoadModule(
    "/src/components/profile/gradientPalette.ts",
  );
});
after(() => vite?.close());

function validGradient(gradient) {
  assert.equal(gradient.kind, "gradient");
  assert.ok(["linear", "radial", "corners"].includes(gradient.format));
  assert.ok(
    Number.isInteger(gradient.angle) &&
      gradient.angle >= 0 &&
      gradient.angle < 360,
  );
  assert.ok(gradient.colors.length >= 2 && gradient.colors.length <= 4);
  for (const color of gradient.colors) assert.match(color, /^#[\da-f]{6}$/i);
  assert.ok(new Set(gradient.colors).size > 1);
}

test("однотонный фон получает сочетающийся второй оттенок", () => {
  for (const color of ["#ffffff", "#000000", "#eeacc3", "#656bd1"]) {
    const gradient = palette.gradientFromColor(color, 135);
    validGradient(gradient);
    assert.equal(gradient.colors[0], color);
    assert.equal(gradient.angle, 135);
  }
});

test("добавление и удаление промежуточного цвета сохраняет крайние оттенки", () => {
  const initial = {
    kind: "gradient",
    format: "linear",
    angle: 90,
    colors: ["#000000", "#ffffff"],
  };
  const third = palette.addGradientColor(initial);
  assert.deepEqual(third, ["#000000", "#808080", "#ffffff"]);
  const fourth = palette.addGradientColor({ ...initial, colors: third });
  assert.equal(fourth.length, 4);
  assert.deepEqual(
    palette.removeGradientColor({ ...initial, colors: fourth }),
    third,
  );
  assert.deepEqual(
    palette.removeGradientColor({ ...initial, colors: third }),
    initial.colors,
  );
  assert.equal(
    palette.addGradientColor({ ...initial, colors: fourth }).length,
    4,
  );
  assert.equal(palette.removeGradientColor(initial).length, 2);
  const identical = palette.addGradientColor({
    ...initial,
    colors: ["#eeacc3", "#eeacc3"],
  });
  assert.notEqual(identical[1], identical[0]);
});

test("случайные градиенты соответствуют действующему контракту", () => {
  for (let i = 0; i < 100; i++) validGradient(palette.randomGradient());
});

test("для профиля без фото подбирается палитра по действительному цвету инициалов", async () => {
  const { avatarTone, avatarToneColors } = await vite.ssrLoadModule(
    "/src/messaging/presentation.ts",
  );
  const userId = "01941000-0000-7000-8000-000000000001";
  const tone = avatarToneColors[avatarTone(userId)];
  const suggestions = palette.initialsGradients(userId);
  assert.equal(suggestions.length, 6);
  assert.deepEqual(suggestions[0].value.colors, [tone.fill, tone.ink]);
  for (const option of suggestions) validGradient(option.value);
});

test("палитра аватарки игнорирует прозрачные и одиночные пиксели", () => {
  const pixels = new Uint8ClampedArray([
    ...Array.from({ length: 60 }, () => [130, 64, 42, 255]).flat(),
    ...Array.from({ length: 30 }, () => [238, 219, 170, 255]).flat(),
    ...Array.from({ length: 100 }, () => [0, 0, 255, 0]).flat(),
    0,
    255,
    0,
    255,
  ]);
  const suggestions = palette.avatarGradients(pixels);
  assert.equal(suggestions.length, 6);
  assert.deepEqual(suggestions[0].value.colors, ["#82402a", "#eedbaa"]);
  for (const option of suggestions) validGradient(option.value);
  assert.deepEqual(
    palette.avatarGradients(new Uint8ClampedArray([0, 0, 255, 0])),
    [],
  );
});
