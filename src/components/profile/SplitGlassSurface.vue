<script setup lang="ts">
import { ref, useId, watch } from "vue";

const surface = ref<SVGSVGElement>();
const shape = ref<SVGPathElement>();
const sheen = ref<SVGPathElement>();
const sheenId = useId();
const rimId = useId();

function circle(x: number, y: number, radius: number) {
  return `M ${x} ${y - radius} a ${radius} ${radius} 0 1 1 0 ${2 * radius} a ${radius} ${radius} 0 1 1 0 ${-2 * radius} Z`;
}

function contour(width: number, height: number) {
  const radius = (height - 1) / 2;
  const y = height / 2;
  const left = y;
  const right = Math.max(left, width - y);
  const distance = right - left;
  if (distance < 0.05) return circle(right, y, radius);
  if (distance >= 2 * radius)
    return `${circle(left, y, radius)} ${circle(right, y, radius)}`;

  // Сначала растягиваем исходный круг в капсулу с ровными сторонами.
  // Лишь после этого формируем перешеек, который стягивается в точку.
  const capsuleDistance = 1.65 * radius;
  if (distance <= capsuleDistance) {
    const top = y - radius;
    const bottom = y + radius;
    return `M ${left} ${top} H ${right} A ${radius} ${radius} 0 0 1 ${right} ${bottom} H ${left} A ${radius} ${radius} 0 0 1 ${left} ${top} Z`;
  }
  const pinch = (distance - capsuleDistance) / (2 * radius - capsuleDistance);
  const shoulder = (distance / 2) * Math.sqrt(pinch);
  const neck = Math.sqrt(radius ** 2 - shoulder ** 2);
  const x1 = left + shoulder;
  const x2 = right - shoulder;
  const handle = (x2 - x1) / 3;
  const bend = Math.min(neck, (handle * shoulder) / neck);
  const top = y - neck;
  const bottom = y + neck;

  return [
    `M ${x1} ${top}`,
    `C ${x1 + handle} ${top + bend}, ${x2 - handle} ${top + bend}, ${x2} ${top}`,
    `A ${radius} ${radius} 0 1 1 ${x2} ${bottom}`,
    `C ${x2 - handle} ${bottom - bend}, ${x1 + handle} ${bottom - bend}, ${x1} ${bottom}`,
    `A ${radius} ${radius} 0 1 1 ${x1} ${top} Z`,
  ].join(" ");
}

const initialOutline = contour(44, 44);
watch(
  [surface, shape, sheen],
  ([element, path, highlight], _, cleanup) => {
    if (!element || !path || !highlight) return;
    const update = (width: number, height: number) => {
      if (width <= 0 || height <= 1) return;
      const outline = contour(width, height);
      path.setAttribute("d", outline);
      highlight.setAttribute("d", outline);
    };
    update(element.clientWidth, element.clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      update(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    cleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
</script>

<template>
  <svg ref="surface" class="split-surface" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient
        :id="sheenId"
        gradientUnits="userSpaceOnUse"
        x1="0"
        y1="0"
        x2="0"
        y2="44"
      >
        <stop class="split-highlight" stop-opacity=".25" />
        <stop class="split-highlight" offset=".58" stop-opacity="0" />
        <stop class="split-highlight" offset="1" stop-opacity=".11" />
      </linearGradient>
      <linearGradient
        :id="rimId"
        gradientUnits="userSpaceOnUse"
        x1="0"
        y1="0"
        x2="0"
        y2="44"
      >
        <stop class="split-highlight" />
        <stop class="split-highlight" offset=".42" stop-opacity=".35" />
        <stop class="split-reflection" offset="1" />
      </linearGradient>
    </defs>
    <path ref="shape" class="split-outline" :d="initialOutline" />
    <path
      ref="sheen"
      :d="initialOutline"
      :fill="`url(#${sheenId})`"
      :stroke="`url(#${rimId})`"
      stroke-width="1"
    />
  </svg>
</template>

<style scoped>
.split-surface {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
.split-outline {
  fill: var(--chat-field);
}
.split-highlight {
  stop-color: var(--chat-glass-highlight);
}
.split-reflection {
  stop-color: var(--chat-glass-reflection);
}
</style>
