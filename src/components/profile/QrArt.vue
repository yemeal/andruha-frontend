<script setup>
import { ref, computed, watchEffect, onMounted } from "vue";
import QRCode from "../../vendor/qr/index.js";
import level from "../../vendor/qr/QRErrorCorrectLevel.js";
const icon = "/art/fox-icon.png";
import { cornerStops } from "./background.js";
const props = defineProps({ link: String, nick: String, settings: Object });
const matrix = computed(() => {
  const qr = new QRCode(0, level.H);
  qr.addData(props.link);
  qr.make();
  return qr;
});
// Ширина белого поля и цветной рамки одинакова независимо от числа модулей.
const inset = 124;
const geometry = computed(() => {
  const n = matrix.value.getModuleCount();
  const cell = Math.floor(670 / n);
  const side = n * cell;
  const size = side + 4 * inset;
  return { n, cell, side, size, height: size + 140 };
});
const canvas = ref();
const fox = new Image();
fox.src = icon;
const ready = ref(false);
onMounted(async () => {
  await Promise.all([fox.decode().catch(() => {}), document.fonts.ready]);
  ready.value = true;
});
function paintBackground(c, s, size) {
  if (s.mode === "color") {
    c.fillStyle = s.color;
  } else if (s.format === "corners") {
    c.fillStyle = s.stops.at(-1);
    c.fillRect(0, 0, size, size);
    const points = [
      [0, 0],
      [size, 0],
      [size, size],
      [0, size],
    ];
    c.save();
    c.scale(1.04, 1.16);
    for (const { color, position } of cornerStops(s.stops, s.angle).reverse()) {
      const [x, y] = points[position];
      const grad = c.createRadialGradient(
        x / 1.04,
        y / 1.16,
        0,
        x / 1.04,
        y / 1.16,
        size,
      );
      grad.addColorStop(0.02, color);
      grad.addColorStop(0.88, color + "00");
      c.fillStyle = grad;
      c.fillRect(0, 0, size, size);
    }
    c.restore();
    return;
  } else {
    const a = (s.angle * Math.PI) / 180,
      dx = Math.sin(a),
      dy = -Math.cos(a);
    const middle = size / 2,
      r = middle * (Math.abs(dx) + Math.abs(dy));
    const grad =
      s.format === "radial"
        ? c.createRadialGradient(
            middle,
            middle,
            0,
            middle,
            middle,
            middle * Math.SQRT2,
          )
        : c.createLinearGradient(
            middle - dx * r,
            middle - dy * r,
            middle + dx * r,
            middle + dy * r,
          );
    s.stops.forEach((v, i) => grad.addColorStop(i / (s.stops.length - 1), v));
    c.fillStyle = grad;
  }
  c.fillRect(0, 0, size, size);
}
function round(c, x, y, w, h, r, fill) {
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
watchEffect(
  () => {
    if (!canvas.value) return;
    const { size, height, n, cell, side } = geometry.value;
    const c = canvas.value.getContext("2d"),
      qr = matrix.value,
      s = props.settings;
    c.save();
    c.scale(1, height / size);
    paintBackground(c, s, size);
    c.restore();
    const base = s.mode === "color" ? s.color : s.stops[0];
    const ink =
      "rgb(" +
      [1, 3, 5]
        .map((i) => Math.round(10 + parseInt(base.slice(i, i + 2), 16) * 0.36))
        .join(",") +
      ")";
    const x = 2 * inset,
      y = x;
    round(c, inset, inset, size - 2 * inset, height - 2 * inset, 80, "white");
    // Не затрагиваем служебные узоры. Оставляем минимум четыре светлых модуля у края.
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        if (!qr.isDark(j, i)) continue;
        if ((i < 7 && j < 7) || (i >= n - 7 && j < 7) || (i < 7 && j >= n - 7))
          continue;
        const top = j > 0 && qr.isDark(j - 1, i),
          left = i > 0 && qr.isDark(j, i - 1),
          right = i < n - 1 && qr.isDark(j, i + 1),
          bottom = j < n - 1 && qr.isDark(j + 1, i);
        const r = cell * 0.32;
        round(
          c,
          x + i * cell,
          y + j * cell,
          cell,
          cell,
          [
            top || left ? 0 : r,
            top || right ? 0 : r,
            bottom || right ? 0 : r,
            bottom || left ? 0 : r,
          ],
          ink,
        );
      }
    for (const [a, b] of [
      [x, y],
      [x + side - 7 * cell, y],
      [x, y + side - 7 * cell],
    ]) {
      for (let i = 0; i <= 2; i++)
        round(
          c,
          a + i * cell,
          b + i * cell,
          (7 - 2 * i) * cell,
          (7 - 2 * i) * cell,
          cell * (1.6 - 0.42 * i),
          i === 1 ? "white" : ink,
        );
    }
    if (ready.value && fox.naturalWidth) {
      const mid = y + side / 2;
      round(
        c,
        size / 2 - 3 * cell,
        mid - 3 * cell,
        6 * cell,
        6 * cell,
        3 * cell,
        "white",
      );
      round(
        c,
        size / 2 - 2.55 * cell,
        mid - 2.55 * cell,
        5.1 * cell,
        5.1 * cell,
        2.55 * cell,
        ink,
      );
      c.drawImage(
        fox,
        size / 2 - 2.1 * cell,
        mid - 2.06 * cell,
        4.2 * cell,
        4.2 * cell,
      );
    }
    c.fillStyle = ink;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const tag = "@" + props.nick;
    let font = 74;
    do {
      c.font = "700 " + font-- + "px Onest, Arial, sans-serif";
    } while (c.measureText(tag).width > 752 && font > 24);
    c.fillText(tag, size / 2, (y + side + height - inset) / 2, 752);
  },
  { flush: "post" },
);
function png() {
  return new Promise((resolve, reject) =>
    canvas.value.toBlob(
      (b) => (b ? resolve(b) : reject(Error("png"))),
      "image/png",
    ),
  );
}
defineExpose({ png });
</script>
<template>
  <canvas
    ref="canvas"
    class="qr-art"
    :width="geometry.size"
    :height="geometry.height"
    role="img"
    :aria-label="'qr-код для чата с @' + nick"
  />
</template>
