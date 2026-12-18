<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { Download, X } from "@lucide/vue";
import { fileSize, saveAttachment } from "../messaging/media";
import type { MediaFrame } from "../messaging/mediaFrame";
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
  attachment?: MediaFrame;
  poster?: string;
}>();
const emit = defineEmits<{
  closed: [];
  move: [step: -1 | 1];
  error: [];
  retry: [];
  frame: [source: HTMLImageElement | HTMLVideoElement];
}>();

const src = computed(() => props.attachment?.url ?? props.src);
const decoded = ref<string>();
const preferOriginal = computed(
  () =>
    props.kind === "фото" &&
    (props.attachment?.source === "checking" ||
      props.attachment?.source === "cache"),
);
const showPoster = computed(
  () =>
    !!props.poster &&
    props.kind === "фото" &&
    !!src.value &&
    !preferOriginal.value &&
    decoded.value !== src.value,
);
watch(
  [src, () => props.poster, () => props.kind, preferOriginal],
  async ([url, poster], _, cleanup) => {
    decoded.value = undefined;
    if (!url || !poster || props.kind !== "фото" || preferOriginal.value)
      return;
    const image = new Image();
    let active = true;
    cleanup(() => {
      active = false;
      image.removeAttribute("src");
    });
    image.src = url;
    try {
      await image.decode();
      if (active) decoded.value = url;
    } catch {
      if (active) emit("error");
    }
  },
  { immediate: true },
);
const label = computed(
  () => props.attachment?.item.fileName || props.label || props.kind,
);
const viewer = ref<HTMLDialogElement>();
const openingPlaceholder = ref(false);
let startFrame: number | undefined;
let motion: ReturnType<typeof animateMedia>;
let waitForFrame: number | undefined;
const preparing = ref(false);
const closing = ref(false);
const saving = ref(false);
const visibleFrame = computed<{
  src?: string;
  poster?: string;
  error?: string;
  showPoster: boolean;
  allowPoster: boolean;
  placeholder: boolean;
}>((previous) => {
  // Загрузка оригинала не должна заменять кадр, который сейчас сворачивается.
  if (closing.value && previous) return previous;
  return {
    src: src.value,
    poster: props.poster,
    error: props.attachment?.error,
    showPoster: showPoster.value,
    allowPoster: !preferOriginal.value,
    placeholder: openingPlaceholder.value,
  };
});

function download() {
  const frame = props.attachment;
  if (!frame || closing.value) return;
  if (frame.blob) saveAttachment(frame.blob, frame.item);
  else if (frame.loading) saving.value = true;
}

watch(
  () => props.attachment,
  () => {
    saving.value = false;
  },
);
watch(
  () => props.attachment?.loading,
  (loading) => {
    if (loading || !saving.value) return;
    saving.value = false;
    if (props.attachment?.blob) download();
  },
);

function resetMotion() {
  window.clearTimeout(waitForFrame);
  if (startFrame !== undefined) cancelAnimationFrame(startFrame);
  openingPlaceholder.value = false;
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
    openingPlaceholder.value = false;
    if (closing.value) dialog?.close();
  }
  motion = animateMedia(dialog, tile, opening, finish);
  if (!motion) finish();
}

async function frameReady() {
  await nextTick();
  if (!preparing.value) return;
  window.clearTimeout(waitForFrame);
  preparing.value = false;
  transition(true);
}

function preparePlaceholder() {
  const dialog = viewer.value;
  if (
    !preparing.value ||
    closing.value ||
    src.value ||
    preferOriginal.value ||
    !dialog?.open
  )
    return;
  if (props.poster) {
    openingPlaceholder.value = true;
    return;
  }
  // Сохраняем заглушку до конца перехода, даже если оригинал уже пришёл.
  startFrame = requestAnimationFrame(() => {
    if (!preparing.value || closing.value || src.value || !dialog.open) return;
    openingPlaceholder.value = true;
    void frameReady();
  });
}

watch(
  () => props.attachment?.source,
  (source) => {
    if (source === "network") preparePlaceholder();
  },
);

function dismiss() {
  if (closing.value) return;
  saving.value = false;
  closing.value = true;
  viewer.value?.querySelector("video")?.pause();
  if (preparing.value || !mediaMotionEnabled()) viewer.value?.close();
  else if (motion) motion.reverse();
  else transition(false);
}

function move(step: -1 | 1) {
  if (!closing.value) emit("move", step);
}

async function photoReady(event: Event) {
  const image = event.target as HTMLImageElement;
  if (props.poster) fitPhoto(image);
  emit("frame", image);
  if (preferOriginal.value && preparing.value) {
    // Кэшированный оригинал раскрываем после декодирования самого кадра.
    try {
      await image.decode();
    } catch {
      if (image.isConnected && !closing.value) emit("error");
      return;
    }
  }
  if (!image.isConnected || closing.value) return;
  void frameReady();
}

function fitPhoto(image: HTMLImageElement) {
  const { naturalWidth: width, naturalHeight: height } = image;
  // Одни границы для временного кадра и оригинала, в том числе при повороте экрана.
  if (width && height) {
    image.style.width = `min(100cqw, ${(100 * width) / height}cqh)`;
  }
}

function posterReady(event: Event) {
  fitPhoto(event.target as HTMLImageElement);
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
  () => props.attachment?.item.objectId ?? props.src,
  (_, previous) => {
    if (previous && !closing.value) resetMotion();
  },
);

onMounted(() => {
  const dialog = viewer.value!;
  activeViewer.value = dialog;
  preparing.value = !!props.thumbnail && mediaMotionEnabled();
  // Медленный декодер не должен блокировать закрытие и скачивание.
  if (preparing.value)
    waitForFrame = window.setTimeout(() => {
      preparing.value = false;
      openingPlaceholder.value = false;
    }, 300);
  dialog.showModal();
  preparePlaceholder();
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
      <template v-if="attachment">
        <div class="photo-info" aria-live="polite">
          <strong class="attachment-name" dir="auto">{{ label }}</strong>
          <span>{{ fileSize(attachment.item.sizeBytes) }}</span>
        </div>
        <button
          type="button"
          tabindex="-1"
          data-ui-button="icon"
          :aria-label="'скачать: ' + label"
          :disabled="saving || (!attachment.blob && !attachment.loading)"
          :aria-busy="saving"
          @click="download"
        >
          <Download :size="21" aria-hidden="true" />
        </button>
      </template>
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
        v-else-if="
          !visibleFrame.placeholder && visibleFrame.src && kind === 'видео'
        "
        :key="visibleFrame.src"
        :src="visibleFrame.src"
        :label="label"
        @ready="frameReady"
        @error="emit('error')"
      />
      <img
        v-else-if="
          !visibleFrame.placeholder &&
          !visibleFrame.showPoster &&
          visibleFrame.src
        "
        :key="visibleFrame.src"
        :class="{ 'full-photo': !!visibleFrame.poster }"
        :src="visibleFrame.src"
        :alt="label"
        @load="photoReady"
        @error="emit('error')"
      />
      <template
        v-else-if="
          !visibleFrame.placeholder && visibleFrame.error && attachment
        "
      >
        <button
          type="button"
          tabindex="-1"
          data-ui-button="secondary"
          @click="
            attachment.blob
              ? saveAttachment(attachment.blob, attachment.item)
              : emit('retry')
          "
        >
          {{ visibleFrame.error }}
        </button>
      </template>
      <img
        v-else-if="visibleFrame.poster && visibleFrame.allowPoster"
        :key="visibleFrame.poster"
        :src="visibleFrame.poster"
        :alt="label"
        class="pending-poster"
        @load="posterReady"
        @error="openingPlaceholder = false"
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
.photo-info {
  flex: 1;
  min-width: 0;
  padding-left: 8px;
}
.photo-info span {
  font-size: 12px;
  opacity: 0.8;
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
.photo-stage:has(.video-player, iframe, .pending-poster, .full-photo) {
  container-type: size;
}
@media (prefers-reduced-motion: no-preference) {
  .photo-stage .video-player,
  .photo-stage img:not(.full-photo) {
    animation: reveal-photo 150ms ease-out;
  }
  @keyframes reveal-photo {
    from {
      opacity: 0;
    }
  }
}
</style>
