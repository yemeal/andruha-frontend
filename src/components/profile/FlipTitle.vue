<script setup>
import { ref, watch } from "vue";
const props = defineProps({
  page: String,
  labels: Object,
  direction: String,
  visible: Boolean,
});

const turn = ref(null);
let serial = 0;
watch(
  [() => props.page, () => props.visible],
  ([page, visible], [old, wasVisible]) => {
    if (
      !visible ||
      !wasVisible ||
      props.labels[old] === props.labels[page] ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      turn.value = null;
      return;
    }
    // При возврате проигрываем тот же поворот с конца.
    const reverse = props.direction === "back";
    turn.value = {
      id: ++serial,
      reverse,
      from: reverse ? page : old,
      to: reverse ? old : page,
    };
  },
);
function finish(event) {
  if (Number(event.target.parentElement?.dataset.turn) === turn.value?.id)
    turn.value = null;
}
</script>

<template>
  <h1 class="flip-title" :data-caption-page="page" tabindex="-1">
    <span :class="{ 'title-replaced': turn }">{{ labels[page] }}</span>
    <span
      v-if="turn"
      :key="turn.id"
      :data-turn="turn.id"
      class="title-turn"
      :class="{
        reversed: turn.reverse,
        'entry-turn': turn.from === 'chats' || turn.to === 'chats',
      }"
      aria-hidden="true"
    >
      <span
        class="leaf reveal-top"
        :data-caption-page="turn.to"
        :data-caption="labels[turn.to]"
      ></span>
      <span
        class="leaf cover-bottom"
        :data-caption-page="turn.from"
        :data-caption="labels[turn.from]"
      ></span>
      <span
        class="rotor"
        @animationend.self="finish"
        @animationcancel.self="finish"
      >
        <span
          class="leaf fold-top"
          :data-caption-page="turn.from"
          :data-caption="labels[turn.from]"
        ></span>
        <span
          class="leaf unfold-bottom"
          :data-caption-page="turn.to"
          :data-caption="labels[turn.to]"
        ></span>
      </span>
    </span>
  </h1>
</template>

<style scoped>
.flip-title {
  position: relative;
  height: 44px;
  display: flex;
  align-items: center;
  isolation: isolate;
}
.flip-title:focus {
  outline: none;
}
.flip-title,
.leaf {
  font-size: min(32px, calc((100cqw - var(--title-controls, 54px)) / 8.2));
}
[data-caption-page="sessions"] {
  font-size: min(32px, calc((100cqw - var(--title-controls, 54px)) / 9.9));
}
[data-caption-page="home"] {
  font-size: min(32px, calc((100cqw - 108px) / 4.45));
}
.title-replaced {
  opacity: 0;
}
/* У заголовка нет подложки. Половинки букв сходятся на одной оси.
   Дальняя половина отстаёт от передней, как у перекидных часов. */
.title-turn {
  --turn-direction: normal;
  position: absolute;
  left: -7px;
  top: 0;
  display: grid;
  width: max-content;
  height: 44px;
  grid-template-rows: 22px 22px;
  pointer-events: none;
  --distance: 154px;
}
.title-turn.reversed {
  --turn-direction: reverse;
}
.leaf {
  position: relative;
  height: 22px;
  padding-inline: 7px;
  overflow: hidden;
  line-height: 44px;
}
.leaf::before {
  content: attr(data-caption);
  display: block;
}
.cover-bottom::before,
.unfold-bottom::before {
  transform: translateY(-22px);
}
.rotor {
  position: absolute;
  inset: 0 0 50%;
  transform-origin: 32% 100%;
  transform-style: flat;
  animation-name: hinge;
}
.rotor .leaf {
  position: absolute;
  inset: 0;
}
.rotor .unfold-bottom {
  transform: scaleY(-1);
}
@container (max-width: 345px) {
  .title-turn {
    --distance: 213px;
  }
}
.title-turn.entry-turn {
  --distance: 240px;
  --title-time: 365ms;
}
.entry-turn :is(.rotor, .leaf) {
  animation-delay: 65ms;
}
.fold-top {
  animation-name: source-face;
}
.cover-bottom {
  animation-name: lower-base;
}
.unfold-bottom {
  animation-name: target-face;
}
.reveal-top {
  animation-name: upper-base;
}
.rotor,
.leaf {
  animation-duration: var(--title-time, 460ms);
  animation-direction: var(--turn-direction);
  animation-fill-mode: both;
  animation-timing-function: linear;
}
@keyframes hinge {
  0%,
  7% {
    transform: perspective(var(--distance)) rotateX(0deg);
    animation-timing-function: cubic-bezier(0.36, 0.03, 0.77, 0.6);
  }
  50% {
    transform: perspective(var(--distance)) rotateX(-90deg);
    animation-timing-function: cubic-bezier(0.23, 0.4, 0.52, 1);
  }
  93%,
  100% {
    transform: perspective(var(--distance)) rotateX(-180deg);
  }
}
.reveal-top {
  transform-origin: 32% 100%;
}
.cover-bottom {
  transform-origin: 32% 0%;
}
@keyframes upper-base {
  0%,
  46% {
    transform: perspective(var(--distance)) rotateX(90deg);
    visibility: hidden;
    animation-timing-function: cubic-bezier(0.15, 0.43, 0.43, 1);
  }
  82%,
  100% {
    transform: perspective(var(--distance)) rotateX(0deg);
    visibility: visible;
  }
}
@keyframes lower-base {
  0%,
  18% {
    transform: perspective(var(--distance)) rotateX(0deg);
    visibility: visible;
    animation-timing-function: cubic-bezier(0.57, 0, 0.85, 0.57);
  }
  54%,
  100% {
    transform: perspective(var(--distance)) rotateX(-90deg);
    visibility: hidden;
  }
}
/* Не даём браузеру нарисовать обратную сторону букв при пересечении оси. */
@keyframes source-face {
  0%,
  49.99% {
    visibility: visible;
  }
  50%,
  100% {
    visibility: hidden;
  }
}
@keyframes target-face {
  0%,
  50% {
    visibility: hidden;
  }
  50.01%,
  100% {
    visibility: visible;
  }
}
@media (prefers-reduced-motion: reduce) {
  .title-replaced {
    opacity: 1;
  }
  .title-turn {
    display: none;
  }
}
</style>
