<script setup>
import { computed, ref } from "vue";
const props = defineProps({ value: String, label: String });
const emit = defineEmits(["preview", "accept"]);
const hue = ref(0),
  sat = ref(0),
  brightness = ref(0),
  raw = ref(props.value),
  plane = ref();
const valid = computed(() => /^#?[\dA-Fa-f]{6}$/.test(raw.value));
defineExpose({ valid });
function decode(hex) {
  const [r, g, b] = hex
    .replace("#", "")
    .match(/../g)
    .map((c) => parseInt(c, 16) / 255);
  const max = Math.max(r, g, b),
    delta = max - Math.min(r, g, b);
  brightness.value = max * 100;
  sat.value = max === 0 ? 0 : (100 * delta) / max;
  if (delta)
    hue.value =
      (360 +
        60 *
          (max === r
            ? (g - b) / delta
            : max === g
              ? 2 + (b - r) / delta
              : 4 + (r - g) / delta)) %
      360;
}
decode(props.value);
function publish() {
  function channel(n) {
    const shift = (n + hue.value / 60) % 6;
    const value =
      (brightness.value / 100) *
      (1 - (sat.value / 100) * Math.max(0, Math.min(shift, 4 - shift, 1)));
    return Math.round(255 * value)
      .toString(16)
      .padStart(2, "0");
  }
  raw.value = "#" + [5, 3, 1].map(channel).join("");
  emit("preview", raw.value);
}
function input() {
  if (!valid.value) return;
  decode(raw.value);
  emit("preview", "#" + raw.value.replace("#", "").toLowerCase());
}
const clip = (x) => Math.max(0, Math.min(100, x));
function point(event) {
  const el = plane.value;
  if (event.type === "pointerdown") {
    if (!event.isPrimary || event.button !== 0) return;
    el.focus({ preventScroll: true });
    el.setPointerCapture(event.pointerId);
  }
  if (!el.hasPointerCapture(event.pointerId)) return;
  const r = el.getBoundingClientRect();
  sat.value = clip(((event.clientX - r.left) * 100) / r.width);
  brightness.value = clip(100 - ((event.clientY - r.top) * 100) / r.height);
  publish();
}
function key(event) {
  const shift = event.shiftKey ? 10 : 1;
  const directions = {
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
    ArrowRight: [1, 0],
    ArrowLeft: [-1, 0],
  };
  if (!Object.hasOwn(directions, event.key)) return;
  event.preventDefault();
  const [x, y] = directions[event.key];
  sat.value = clip(sat.value + shift * x);
  brightness.value = clip(brightness.value + shift * y);
  publish();
}
</script>
<template>
  <div
    class="color-editor"
    :style="{ '--tint-hue': 'hsl(' + hue + ' 100% 50%)', '--picked': value }"
  >
    <h2 tabindex="-1">{{ label }}</h2>
    <div
      class="color-plane"
      tabindex="0"
      role="group"
      aria-label="насыщенность и яркость"
      aria-describedby="color-help"
      ref="plane"
      @pointerdown="point"
      @pointermove="point"
      @keydown="key"
    >
      <span
        class="color-cursor"
        :style="{ left: sat + '%', top: 100 - brightness + '%' }"
      ></span>
    </div>
    <span id="color-help" class="sr-only"
      >насыщенность {{ Math.round(sat) }}%, яркость
      {{ Math.round(brightness) }}%. изменяй стрелками по горизонтали и
      вертикали.</span
    >
    <input
      class="spectrum"
      type="range"
      min="0"
      max="360"
      step="1"
      :value="Math.round(hue)"
      aria-label="оттенок"
      @input="
        hue = Number($event.target.value);
        publish();
      "
    />
    <div class="hex-value">
      <label for="color-code"><span class="sample-dot"></span>код цвета</label>
      <input
        id="color-code"
        data-ui-field="text"
        autocomplete="off"
        spellcheck="false"
        maxlength="7"
        autocapitalize="off"
        v-model.trim="raw"
        @input="input"
        @keydown.enter.prevent="valid && emit('accept')"
        :aria-invalid="!valid"
        :aria-describedby="!valid ? 'color-error' : undefined"
      />
    </div>
    <p class="ui-field-error" id="color-error" role="alert" v-if="!valid">
      введи шесть знаков, например #656bd1
    </p>
  </div>
</template>
