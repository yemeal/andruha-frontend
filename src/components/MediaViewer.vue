<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { X } from "@lucide/vue";
import {
  activeViewer,
  animateMedia,
  mediaMotionEnabled,
} from "../ui/mediaTransition";
import VideoPlayer from "./VideoPlayer.vue";

const props = defineProps<{
  kind: "фото" | "видео";
  src?: string;
  label?: string;
  thumbnail?: HTMLElement;
}>();
const emit = defineEmits<{
  closed: [];
  move: [step: -1 | 1];
  error: [];
  frame: [source: HTMLImageElement | HTMLVideoElement];
}>();

const viewer = ref<HTMLDialogElement>();
let motion: ReturnType<typeof animateMedia>;
let waitForFrame: number | undefined;
const preparing = ref(false);
const closing = ref(false);

function resetMotion() {
  window.clearTimeout(waitForFrame);
  motion?.cancel();
  motion = undefined;
  preparing.value = false;
  closing.value = false;
}

function transition(opening: boolean) {
  const dialog = viewer.value;
  const tile = props.thumbnail;
  if (!dialog?.open) return;
  function finish() {
    motion = undefined;
    if (closing.value) dialog?.close();
  }
  if (tile) motion = animateMedia(dialog, tile, opening, finish);
  if (!motion) finish();
}

async function frameReady() {
  await nextTick();
  if (!preparing.value) return;
  window.clearTimeout(waitForFrame);
  preparing.value = false;
  transition(true);
}

function dismiss() {
  if (closing.value) return;
  closing.value = true;
  viewer.value?.querySelector("video")?.pause();
  if (preparing.value || !mediaMotionEnabled()) viewer.value?.close();
  else if (motion) motion.reverse();
  else transition(false);
}

function move(step: -1 | 1) {
  if (!closing.value) emit("move", step);
}

function photoReady(event: Event) {
  emit("frame", event.target as HTMLImageElement);
  void frameReady();
}

let swipeStart: Touch | undefined;
function touchStart(event: TouchEvent) {
  swipeStart =
    !(
      event.target instanceof Element && event.target.closest(".video-controls")
    ) &&
    !document.fullscreenElement &&
    event.touches.length === 1 &&
    (window.visualViewport?.scale ?? 1) === 1
      ? event.touches[0]
      : undefined;
}
function touchMove(event: TouchEvent) {
  if (event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) !== 1)
    swipeStart = undefined;
  if (swipeStart && event.cancelable) event.preventDefault();
}
function touchEnd(event: TouchEvent) {
  const start = swipeStart;
  swipeStart = undefined;
  const end = event.changedTouches[0];
  if (
    !start ||
    event.touches.length ||
    end.identifier !== start.identifier ||
    (window.visualViewport?.scale ?? 1) !== 1
  )
    return;
  const dx = end.clientX - start.clientX;
  const dy = end.clientY - start.clientY;
  if (Math.abs(dx) > Math.max(50, Math.abs(dy) * 1.5)) {
    move(dx < 0 ? 1 : -1);
  } else if (dy > Math.max(90, Math.abs(dx) * 1.5)) {
    dismiss();
  } else return;
  if (event.cancelable) event.preventDefault();
}

watch(
  () => props.src,
  () => {
    if (!closing.value) resetMotion();
  },
);

onMounted(() => {
  const dialog = viewer.value!;
  activeViewer.value = dialog;
  preparing.value = !!props.src && !!props.thumbnail && mediaMotionEnabled();
  // Медленный декодер не должен блокировать закрытие и скачивание.
  if (preparing.value)
    waitForFrame = window.setTimeout(() => (preparing.value = false), 300);
  dialog.showModal();
});

onBeforeUnmount(() => {
  resetMotion();
  if (activeViewer.value === viewer.value) activeViewer.value = undefined;
  if (viewer.value?.open) viewer.value.close();
});
</script>

<template>
  <dialog
    ref="viewer"
    class="photo-viewer"
    :data-preparing="preparing || undefined"
    :data-closing="closing || undefined"
    :aria-label="'просмотр ' + kind"
    @cancel.prevent="dismiss"
    @close="emit('closed')"
    @keydown.stop
    @keydown.left.prevent="move(-1)"
    @keydown.right.prevent="move(1)"
    @contextmenu.stop
    @pointerdown.stop
    @click.self="dismiss"
  >
    <header>
      <slot name="header" />
      <button
        type="button"
        tabindex="-1"
        data-ui-button="icon"
        :aria-label="'закрыть ' + kind"
        autofocus
        @click="dismiss"
      >
        <X :size="24" aria-hidden="true" />
      </button>
    </header>
    <!-- Монтируем плеер после showModal, чтобы он мог получить фокус. -->
    <div
      v-if="viewer"
      class="photo-stage"
      @loadeddata.capture="emit('frame', $event.target as HTMLVideoElement)"
      @click.self="dismiss"
      @touchstart.passive="touchStart"
      @touchmove="touchMove"
      @touchend="touchEnd"
      @touchcancel="swipeStart = undefined"
    >
      <slot v-if="$slots.embed" name="embed" />
      <VideoPlayer
        v-else-if="src && kind === 'видео'"
        :key="src"
        :src="src"
        :label="label || kind"
        @ready="frameReady"
        @error="emit('error')"
      />
      <img
        v-else-if="src"
        :key="src"
        :src="src"
        :alt="label || kind"
        @load="photoReady"
        @error="emit('error')"
      />
      <slot v-else name="fallback">
        <span class="ui-skeleton" role="status">
          <span class="sr-only">загружаем {{ kind }}…</span>
        </span>
      </slot>
    </div>
    <footer v-if="$slots.footer"><slot name="footer" /></footer>
  </dialog>
</template>

<style scoped>
.photo-viewer {
  position: fixed;
  inset: 0;
  width: 100%;
  max-width: none;
  height: 100dvh;
  max-height: none;
  padding: max(10px, env(safe-area-inset-top)) 12px
    max(10px, env(safe-area-inset-bottom));
  border: 0;
  background: rgb(0 0 0 / 88%);
  color: #fff;
  overflow: hidden;
  overscroll-behavior: contain;
}
.photo-viewer[open] {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 8px;
}
.photo-viewer::backdrop {
  background: transparent;
}
.photo-viewer[data-preparing] {
  opacity: 0;
}
.photo-viewer[data-closing] > * {
  pointer-events: none;
}
.photo-viewer header,
.photo-viewer footer {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: center;
}
.photo-viewer header {
  justify-content: flex-end;
}
.photo-stage .ui-skeleton {
  inline-size: min(80vw, 65dvh);
  block-size: auto;
  aspect-ratio: 1;
  background-color: color-mix(in srgb, currentColor 14%, transparent);
}

.photo-stage {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  touch-action: pinch-zoom;
}
.photo-stage img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
.photo-stage:has(.video-player, iframe) {
  container-type: size;
}
@media (prefers-reduced-motion: no-preference) {
  .photo-stage .video-player,
  .photo-stage img {
    animation: reveal-photo 150ms ease-out;
  }
  @keyframes reveal-photo {
    from {
      opacity: 0;
    }
  }
}
</style>
