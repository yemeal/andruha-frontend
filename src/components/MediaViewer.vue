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
  MEDIA_ZOOM_IDENTITY,
  clampMediaZoom,
  mediaZoomStyle,
  panMediaZoom,
  pinchMediaZoom,
  wheelMediaZoom,
  zoomToMediaScale,
  type MediaZoom,
  type MediaZoomBox,
  type MediaZoomPoint,
} from "../ui/mediaZoom";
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
    if (url && decoded.value === url) return;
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
const stage = ref<HTMLElement>();
const openingPlaceholder = ref(false);
const animatedPoster = ref<{ url?: string }>();
let startFrame: number | undefined;
let motion: ReturnType<typeof animateMedia>;
let waitForFrame: number | undefined;
const preparing = ref(false);
const closing = ref(false);
const saving = ref(false);
const panning = ref(false);
const zoom = ref<MediaZoom>({ ...MEDIA_ZOOM_IDENTITY });
const zoomed = computed(() => zoom.value.scale > 1);
const zoomStyle = computed(() => mediaZoomStyle(zoom.value));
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
    poster: animatedPoster.value ? animatedPoster.value.url : props.poster,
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
  animatedPoster.value = undefined;
  motion?.cancel();
  motion = undefined;
  preparing.value = false;
  closing.value = false;
}

function transition(opening: boolean, morph = true) {
  const dialog = viewer.value;
  const tile = morph ? props.thumbnail : undefined;
  if (!dialog?.open) return;
  if (opening && openingPlaceholder.value)
    animatedPoster.value = { url: visibleFrame.value.poster };
  function finish() {
    motion = undefined;
    openingPlaceholder.value = false;
    animatedPoster.value = undefined;
    if (closing.value) dialog?.close();
  }
  motion = animateMedia(dialog, tile, opening, finish);
  if (!motion) finish();
}

async function frameReady() {
  await nextTick();
  if (!preparing.value) {
    handleResize();
    return;
  }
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
  const wasZoomed = zoomed.value;
  if (wasZoomed) resetZoom();
  saving.value = false;
  closing.value = true;
  viewer.value?.querySelector("video")?.pause();
  if (preparing.value || !mediaMotionEnabled()) viewer.value?.close();
  else if (motion) motion.reverse();
  else transition(false, !wasZoomed);
}

function move(step: -1 | 1) {
  if (!closing.value) emit("move", step);
}

async function photoReady(event: Event) {
  const image = event.target as HTMLImageElement;
  if (props.poster) fitPhoto(image);
  handleResize();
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
  handleResize();
  void frameReady();
}

function canZoomNow() {
  return (
    !preparing.value &&
    !closing.value &&
    !motion &&
    !document.fullscreenElement &&
    (window.visualViewport?.scale ?? 1) === 1
  );
}

function zoomBox(): MediaZoomBox | undefined {
  const area = stage.value;
  if (!area) return;
  const video = area.querySelector<HTMLElement>(".video-player");
  const image = video
    ? undefined
    : area.querySelector<HTMLElement>(":scope > img");
  const frame = video ?? image;
  const areaRect = area.getBoundingClientRect();
  if (!frame || !areaRect.width || !areaRect.height) return;
  const width = frame.offsetWidth;
  const height = frame.offsetHeight;
  if (!width || !height) return;
  if (video) {
    const viewport =
      video.querySelector<HTMLElement>(".video-viewport") ?? video;
    return {
      width,
      height,
      viewportWidth: viewport.clientWidth || width,
      viewportHeight: viewport.clientHeight || height,
    };
  }
  return {
    width,
    height,
    viewportWidth: areaRect.width,
    viewportHeight: areaRect.height,
  };
}

function zoomFocal(
  clientX: number,
  clientY: number,
): MediaZoomPoint | undefined {
  const area = stage.value;
  if (!area) return;
  const rect = area.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const halfWidth = rect.width / 2;
  const halfHeight = rect.height / 2;
  const clamp = (value: number, limit: number) =>
    Math.min(limit, Math.max(-limit, value));
  return {
    x: clamp(clientX - (rect.left + halfWidth), halfWidth),
    y: clamp(clientY - (rect.top + halfHeight), halfHeight),
  };
}

function applyZoom(next: MediaZoom) {
  zoom.value = next;
}

const CLICK_SUPPRESSION = 350;

function resetZoom() {
  zoom.value = { ...MEDIA_ZOOM_IDENTITY };
  panPointer = undefined;
  panning.value = false;
  touchGesture = undefined;
  safariGesture = undefined;
}

function backdropClick() {
  if (zoomed.value) {
    resetZoom();
    return;
  }
  dismiss();
}

function mediaError() {
  resetZoom();
  emit("error");
}

function posterError() {
  resetZoom();
  openingPlaceholder.value = false;
}

type TouchGesture =
  | {
      mode: "swipe";
      id: number;
      startX: number;
      startY: number;
    }
  | {
      mode: "pan";
      id: number;
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      moved: boolean;
    }
  | {
      mode: "pinch";
      ids: [number, number];
      startState: MediaZoom;
      startFocal: MediaZoomPoint;
      startDistance: number;
    };

let touchGesture: TouchGesture | undefined;
let ignoreTouch = false;
let suppressClickUntil = 0;
let safariGesture: { state: MediaZoom; focal: MediaZoomPoint } | undefined;
let panPointer:
  | {
      id: number;
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      moved: boolean;
    }
  | undefined;

function findTouch(touches: TouchList, id: number): Touch | undefined {
  for (let index = 0; index < touches.length; index++) {
    if (touches[index].identifier === id) return touches[index];
  }
}

function startPinch(event: TouchEvent) {
  touchGesture = undefined;
  if (!canZoomNow() || safariGesture) return;
  const box = zoomBox();
  const first = event.touches[0];
  const second = event.touches[1];
  if (!box || !first || !second) return;
  const focal = zoomFocal(
    (first.clientX + second.clientX) / 2,
    (first.clientY + second.clientY) / 2,
  );
  const distance = Math.hypot(
    first.clientX - second.clientX,
    first.clientY - second.clientY,
  );
  if (!focal || !Number.isFinite(distance) || distance <= 0) return;
  touchGesture = {
    mode: "pinch",
    ids: [first.identifier, second.identifier],
    startState: clampMediaZoom(zoom.value, box),
    startFocal: focal,
    startDistance: distance,
  };
  suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
}

function updatePinch(event: TouchEvent) {
  const gesture = touchGesture;
  if (!gesture || gesture.mode !== "pinch") return;
  const first = findTouch(event.touches, gesture.ids[0]);
  const second = findTouch(event.touches, gesture.ids[1]);
  if (!first || !second) return;
  const box = zoomBox();
  const focal = zoomFocal(
    (first.clientX + second.clientX) / 2,
    (first.clientY + second.clientY) / 2,
  );
  const distance = Math.hypot(
    first.clientX - second.clientX,
    first.clientY - second.clientY,
  );
  if (!box || !focal) return;
  const next = pinchMediaZoom(
    gesture.startState,
    { focal: gesture.startFocal, distance: gesture.startDistance },
    { focal, distance },
    box,
  );
  suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
  applyZoom(next);
}

function touchStart(event: TouchEvent) {
  if (document.fullscreenElement || (window.visualViewport?.scale ?? 1) !== 1) {
    touchGesture = undefined;
    return;
  }
  if (
    event.target instanceof Element &&
    event.target.closest(".video-controls")
  ) {
    ignoreTouch = true;
    touchGesture = undefined;
    return;
  }
  if (ignoreTouch) return;
  if (event.touches.length >= 2) {
    if (event.cancelable) event.preventDefault();
    startPinch(event);
    return;
  }
  if (event.touches.length !== 1) return;
  const touch = event.touches[0];
  if (zoomed.value) {
    touchGesture = {
      mode: "pan",
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      moved: false,
    };
  } else {
    touchGesture = {
      mode: "swipe",
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
    };
  }
}

function touchMove(event: TouchEvent) {
  if (ignoreTouch) return;
  if (
    event.target instanceof Element &&
    event.target.closest(".video-controls")
  )
    return;
  if ((window.visualViewport?.scale ?? 1) !== 1) {
    touchGesture = undefined;
    return;
  }
  if (event.touches.length >= 2) {
    if (event.cancelable) event.preventDefault();
    if (safariGesture || !canZoomNow()) {
      touchGesture = undefined;
      return;
    }
    if (!touchGesture || touchGesture.mode !== "pinch") {
      startPinch(event);
      if (!touchGesture) return;
    }
    updatePinch(event);
    return;
  }
  const gesture = touchGesture;
  if (!gesture) return;
  if (gesture.mode === "pinch") {
    touchGesture = undefined;
    return;
  }
  const touch = findTouch(event.touches, gesture.id);
  if (!touch) {
    touchGesture = undefined;
    return;
  }
  if (gesture.mode === "pan") {
    const dx = touch.clientX - gesture.lastX;
    const dy = touch.clientY - gesture.lastY;
    if (!dx && !dy) return;
    if (event.cancelable) event.preventDefault();
    const box = zoomBox();
    if (!box) {
      resetZoom();
      return;
    }
    if (
      Math.hypot(
        touch.clientX - gesture.startX,
        touch.clientY - gesture.startY,
      ) > 4
    )
      gesture.moved = true;
    gesture.lastX = touch.clientX;
    gesture.lastY = touch.clientY;
    applyZoom(panMediaZoom(zoom.value, dx, dy, box));
    return;
  }
  if (event.touches.length !== 1) {
    touchGesture = undefined;
    return;
  }
  if (event.cancelable) event.preventDefault();
}

function touchEnd(event: TouchEvent) {
  if (ignoreTouch) {
    if (!event.touches.length) ignoreTouch = false;
    return;
  }
  const gesture = touchGesture;
  if (!gesture) return;
  const remaining = event.touches.length;
  if (gesture.mode === "pinch") {
    suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
    if (event.cancelable) event.preventDefault();
    if (remaining >= 2) {
      startPinch(event);
      return;
    }
    if (remaining === 1 && zoom.value.scale > 1) {
      const touch = event.touches[0];
      touchGesture = {
        mode: "pan",
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        moved: true,
      };
    } else {
      touchGesture = undefined;
    }
    return;
  }
  if (gesture.mode === "pan") {
    if (!remaining) {
      const moved = gesture.moved;
      touchGesture = undefined;
      panning.value = false;
      if (moved) {
        suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
        if (event.cancelable) event.preventDefault();
      }
      return;
    }
    const touch = findTouch(event.touches, gesture.id);
    if (touch) {
      gesture.lastX = touch.clientX;
      gesture.lastY = touch.clientY;
    } else {
      touchGesture = undefined;
      panning.value = false;
    }
    return;
  }
  if (remaining) {
    touchGesture = undefined;
    return;
  }
  touchGesture = undefined;
  const end = event.changedTouches[0];
  if (
    !end ||
    end.identifier !== gesture.id ||
    (window.visualViewport?.scale ?? 1) !== 1 ||
    zoomed.value
  )
    return;
  const dx = end.clientX - gesture.startX;
  const dy = end.clientY - gesture.startY;
  if (Math.abs(dx) > Math.max(50, Math.abs(dy) * 1.5)) {
    move(dx < 0 ? 1 : -1);
  } else if (dy > Math.max(90, Math.abs(dx) * 1.5)) {
    dismiss();
  } else return;
  if (event.cancelable) event.preventDefault();
}

function touchCancel(event: TouchEvent) {
  if (touchGesture?.mode === "pan" && touchGesture.moved)
    suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
  if (touchGesture?.mode === "pinch")
    suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
  touchGesture = undefined;
  panning.value = false;
  if (!event.touches.length) ignoreTouch = false;
}

function viewerClickCapture(event: MouseEvent) {
  if (performance.now() >= suppressClickUntil) return;
  if (
    event.target instanceof Element &&
    event.target.closest(".video-controls, header, footer")
  )
    return;
  suppressClickUntil = 0;
  event.preventDefault();
  event.stopPropagation();
}

function panStart(event: PointerEvent) {
  if (
    event.pointerType !== "mouse" ||
    event.button !== 0 ||
    !zoomed.value ||
    !canZoomNow()
  )
    return;
  if (
    event.target instanceof Element &&
    event.target.closest(".video-controls")
  )
    return;
  const box = zoomBox();
  if (!box) return;
  panPointer = {
    id: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    moved: false,
  };
  panning.value = true;
}

function panMove(event: PointerEvent) {
  const pointer = panPointer;
  if (!pointer || pointer.id !== event.pointerId) return;
  const dx = event.clientX - pointer.lastX;
  const dy = event.clientY - pointer.lastY;
  if (!dx && !dy) return;
  if (event.cancelable) event.preventDefault();
  const box = zoomBox();
  if (!box) {
    resetZoom();
    return;
  }
  if (
    Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) >
    4
  )
    pointer.moved = true;
  pointer.lastX = event.clientX;
  pointer.lastY = event.clientY;
  applyZoom(panMediaZoom(zoom.value, dx, dy, box));
}

function panEnd(event: PointerEvent) {
  const pointer = panPointer;
  if (!pointer || pointer.id !== event.pointerId) return;
  panPointer = undefined;
  panning.value = false;
  if (pointer.moved) {
    suppressClickUntil = performance.now() + CLICK_SUPPRESSION;
    if (event.cancelable) event.preventDefault();
  }
}

function handleWheel(event: WheelEvent) {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  if (!canZoomNow() || safariGesture) return;
  const box = zoomBox();
  const focal = zoomFocal(event.clientX, event.clientY);
  if (!box || !focal) return;
  const rect = stage.value!.getBoundingClientRect();
  const unit =
    event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
  applyZoom(wheelMediaZoom(zoom.value, event.deltaY * unit, focal, box));
}

type SafariGestureEvent = Event & {
  scale?: number;
  clientX?: number;
  clientY?: number;
};

function gestureFocal(event: SafariGestureEvent): MediaZoomPoint | undefined {
  const area = stage.value;
  if (!area) return;
  const rect = area.getBoundingClientRect();
  const hasPoint =
    typeof event.clientX === "number" &&
    typeof event.clientY === "number" &&
    (event.clientX !== 0 || event.clientY !== 0);
  return zoomFocal(
    hasPoint ? event.clientX! : rect.left + rect.width / 2,
    hasPoint ? event.clientY! : rect.top + rect.height / 2,
  );
}

function handleGestureStart(event: Event) {
  const gesture = event as SafariGestureEvent;
  if (gesture.cancelable) gesture.preventDefault();
  if (!canZoomNow()) return;
  const box = zoomBox();
  const focal = gestureFocal(gesture);
  if (!box || !focal) return;
  touchGesture = undefined;
  safariGesture = { state: clampMediaZoom(zoom.value, box), focal };
}

function handleGestureChange(event: Event) {
  const gesture = event as SafariGestureEvent;
  if (gesture.cancelable) gesture.preventDefault();
  if (!safariGesture || !canZoomNow()) return;
  const box = zoomBox();
  if (!box) return;
  const relative = Number(gesture.scale);
  if (!Number.isFinite(relative) || relative <= 0) return;
  const focal = gestureFocal(gesture) ?? safariGesture.focal;
  applyZoom(
    zoomToMediaScale(
      safariGesture.state,
      safariGesture.state.scale * relative,
      focal,
      box,
    ),
  );
}

function handleGestureEnd(event: Event) {
  const gesture = event as SafariGestureEvent;
  if (gesture.cancelable) gesture.preventDefault();
  safariGesture = undefined;
}

function handleFullscreen() {
  resetZoom();
}

function handleResize() {
  if (!zoomed.value) return;
  const box = zoomBox();
  if (!box) {
    resetZoom();
    return;
  }
  applyZoom(clampMediaZoom(zoom.value, box));
}

watch(
  () => props.attachment?.item.objectId ?? props.src,
  (_, previous) => {
    if (previous && !closing.value) resetMotion();
    resetZoom();
  },
);
watch(
  () => props.attachment?.error,
  (error) => {
    if (error) resetZoom();
  },
);

onMounted(() => {
  const dialog = viewer.value!;
  activeViewer.value = dialog;
  dialog.addEventListener("wheel", handleWheel, { passive: false });
  dialog.addEventListener("gesturestart", handleGestureStart, {
    passive: false,
  });
  dialog.addEventListener("gesturechange", handleGestureChange, {
    passive: false,
  });
  dialog.addEventListener("gestureend", handleGestureEnd, {
    passive: false,
  });
  dialog.addEventListener("webkitbeginfullscreen", handleFullscreen, true);
  document.addEventListener("fullscreenchange", handleFullscreen);
  document.addEventListener("webkitfullscreenchange", handleFullscreen);
  window.addEventListener("resize", handleResize);
  window.addEventListener("orientationchange", handleResize);
  window.addEventListener("pointermove", panMove);
  window.addEventListener("pointerup", panEnd);
  window.addEventListener("pointercancel", panEnd);
  window.visualViewport?.addEventListener("resize", handleResize);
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
  const dialog = viewer.value;
  dialog?.removeEventListener("wheel", handleWheel);
  dialog?.removeEventListener("gesturestart", handleGestureStart);
  dialog?.removeEventListener("gesturechange", handleGestureChange);
  dialog?.removeEventListener("gestureend", handleGestureEnd);
  dialog?.removeEventListener("webkitbeginfullscreen", handleFullscreen, true);
  document.removeEventListener("fullscreenchange", handleFullscreen);
  document.removeEventListener("webkitfullscreenchange", handleFullscreen);
  window.removeEventListener("resize", handleResize);
  window.removeEventListener("orientationchange", handleResize);
  window.removeEventListener("pointermove", panMove);
  window.removeEventListener("pointerup", panEnd);
  window.removeEventListener("pointercancel", panEnd);
  window.visualViewport?.removeEventListener("resize", handleResize);
  resetMotion();
  resetZoom();
  if (activeViewer.value === viewer.value) activeViewer.value = undefined;
  if (dialog?.open) dialog.close();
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
    @click.capture="viewerClickCapture"
    @click.self="backdropClick"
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
      ref="stage"
      class="photo-stage"
      :data-zoomed="zoomed || undefined"
      :data-panning="panning || undefined"
      :style="zoomStyle"
      @loadeddata.capture="emit('frame', $event.target as HTMLVideoElement)"
      @click.self="backdropClick"
      @dragstart.prevent
      @touchstart="touchStart"
      @touchmove="touchMove"
      @touchend="touchEnd"
      @touchcancel="touchCancel"
      @pointerdown="panStart"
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
        @error="mediaError"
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
        @error="mediaError"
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
        @error="posterError"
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
  touch-action: pan-x pan-y;
}
.photo-stage[data-zoomed] {
  overflow: hidden;
}
.photo-stage img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
.photo-stage > img {
  touch-action: none;
}
.photo-stage[data-zoomed] > img {
  transform-origin: center;
  transform: translate3d(var(--media-zoom-x, 0px), var(--media-zoom-y, 0px), 0)
    scale(var(--media-zoom-scale, 1));
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
}
.photo-stage[data-zoomed] :deep(.video-player video) {
  cursor: grab;
}
.photo-stage[data-panning] > img,
.photo-stage[data-panning] :deep(.video-player video) {
  cursor: grabbing;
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
