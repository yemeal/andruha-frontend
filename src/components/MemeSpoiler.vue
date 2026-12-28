<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";

defineProps<{ src: string; alt: string; label: string }>();

type Dot = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  opacity: number;
};

const card = ref<HTMLButtonElement | null>(null);
const dust = ref<HTMLCanvasElement | null>(null);
const revealed = ref(false);
const ready = ref(false);
let dots: Dot[] = [];
let width = 0;
let height = 0;
let frame = 0;
let lastTime = 0;
let visible = false;
let motionQuery: MediaQueryList | null = null;
let resizeObserver: ResizeObserver | null = null;
let intersectionObserver: IntersectionObserver | null = null;

function paint() {
  const context = dust.value?.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#fff";
  for (const dot of dots) {
    context.globalAlpha = dot.opacity;
    context.fillRect(dot.x, dot.y, dot.size, dot.size);
  }
  context.globalAlpha = 1;
}

function stop() {
  cancelAnimationFrame(frame);
  frame = 0;
  lastTime = 0;
}

function animate(time: number) {
  frame = 0;
  if (revealed.value || !visible || motionQuery?.matches || document.hidden)
    return;
  const elapsed = Math.min(time - (lastTime || time - 16), 40);
  lastTime = time;
  for (const dot of dots) {
    dot.x += dot.vx * elapsed;
    dot.y += dot.vy * elapsed;
    if (dot.x < -2) dot.x += width + 4;
    if (dot.x > width + 2) dot.x -= width + 4;
    if (dot.y < -2) dot.y += height + 4;
    if (dot.y > height + 2) dot.y -= height + 4;
  }
  paint();
  frame = requestAnimationFrame(animate);
}

function start() {
  if (
    !frame &&
    !revealed.value &&
    visible &&
    !motionQuery?.matches &&
    !document.hidden
  ) {
    lastTime = 0;
    frame = requestAnimationFrame(animate);
  }
}

function resize() {
  if (!visible || revealed.value) return;
  const canvas = dust.value;
  const button = card.value;
  if (!canvas || !button) return;
  const nextWidth = Math.round(button.clientWidth);
  const nextHeight = Math.round(button.clientHeight);
  if (
    !nextWidth ||
    !nextHeight ||
    (nextWidth === width && nextHeight === height)
  )
    return;
  width = nextWidth;
  height = nextHeight;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  canvas.getContext("2d")?.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  dots = Array.from(
    { length: Math.min(3200, Math.round((width * height) / 65)) },
    () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.055,
      vy: (Math.random() - 0.5) * 0.055,
      size: 0.6 + Math.random() * 1.2,
      opacity: 0.35 + Math.random() * 0.65,
    }),
  );
  paint();
}

function updateMotion() {
  if (motionQuery?.matches) {
    stop();
  } else {
    start();
  }
}

function updateVisibility() {
  if (document.hidden) {
    stop();
  } else {
    start();
  }
}

function reveal() {
  if (revealed.value) return;
  revealed.value = true;
  stop();
}

onMounted(() => {
  motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  motionQuery.addEventListener("change", updateMotion);
  document.addEventListener("visibilitychange", updateVisibility);
  resizeObserver = new ResizeObserver(resize);
  if (card.value) resizeObserver.observe(card.value);
  resize();
  intersectionObserver = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    if (visible) {
      ready.value = true;
      resize();
      start();
    } else stop();
  });
  if (card.value) intersectionObserver.observe(card.value);
});

onUnmounted(() => {
  stop();
  resizeObserver?.disconnect();
  intersectionObserver?.disconnect();
  motionQuery?.removeEventListener("change", updateMotion);
  document.removeEventListener("visibilitychange", updateVisibility);
});
</script>

<template>
  <button
    tabindex="-1"
    ref="card"
    type="button"
    class="meme-card"
    :class="{ 'is-revealed': revealed }"
    :aria-label="revealed ? alt : `Открыть ${label} под спойлером`"
    @click="reveal"
  >
    <img
      :src="ready || revealed ? src : undefined"
      fetchpriority="low"
      class="meme-backdrop"
      alt=""
      aria-hidden="true"
      loading="lazy"
    />
    <img
      :src="ready || revealed ? src : undefined"
      fetchpriority="low"
      class="meme-image"
      :alt="revealed ? alt : ''"
      :aria-hidden="!revealed"
      loading="lazy"
    />
    <canvas ref="dust" class="meme-dust" aria-hidden="true" />
  </button>
</template>
