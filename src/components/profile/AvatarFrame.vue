<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Minus, Plus, RotateCcw } from "@lucide/vue";
import SegmentedControl from "../SegmentedControl.vue";
import type { BannerCrop } from "../../messaging/media";
import type { PublicProfile } from "../../api";
import type {
  ProfileAvatarReader,
  ProfileBannerReader,
} from "../../messaging/profileAvatars";
import Masthead from "./Masthead.vue";

const props = defineProps<{
  src: string;
  banner?: boolean;
  profile: PublicProfile;
  readAvatar: ProfileAvatarReader;
  readBanner: ProfileBannerReader;
  initial?: BannerCrop;
}>();
const emit = defineEmits<{
  ready: [file: File, crop: BannerCrop];
  error: [];
}>();
const canvas = ref<HTMLCanvasElement>();
const ready = ref(false);
const zoom = ref(1);
const preview = ref<"crop" | "profile">("crop");
const snapshot = ref("");
const previewCrop = ref<BannerCrop>();
const cropTransform = ref("");
const image = new Image();
const width = computed(() => (props.banner ? 1200 : 896));
const height = computed(() => (props.banner ? 450 : 896));
let x = 0,
  y = 0,
  base = 1;
const pointers = new Map<number, PointerEvent>();
function render() {
  const stage = canvas.value;
  if (!stage || !image.naturalWidth) return;
  const w = image.naturalWidth * base * zoom.value,
    h = image.naturalHeight * base * zoom.value;
  x = Math.max(-(w - width.value) / 2, Math.min((w - width.value) / 2, x));
  y = Math.max(-(h - height.value) / 2, Math.min((h - height.value) / 2, y));
  const ctx = stage.getContext("2d")!;
  ctx.clearRect(0, 0, width.value, height.value);
  ctx.drawImage(
    image,
    (width.value - w) / 2 + x,
    (height.value - h) / 2 + y,
    w,
    h,
  );
  cropTransform.value = `translate(${(100 * x) / width.value}%,${(100 * y) / height.value}%) scale(${zoom.value})`;
}
onMounted(() => {
  image.onload = () => {
    const maxSide = props.banner ? 2048 : 4096;
    if (image.naturalWidth > maxSide || image.naturalHeight > maxSide) {
      emit("error");
      return;
    }
    base = Math.max(
      width.value / image.naturalWidth,
      height.value / image.naturalHeight,
    );
    if (props.initial) {
      const { x: left, y: top, width: cropWidth } = props.initial;
      zoom.value = Math.max(
        1,
        Math.min(4, width.value / (image.naturalWidth * base * cropWidth)),
      );
      const scaledWidth = image.naturalWidth * base * zoom.value;
      const scaledHeight = image.naturalHeight * base * zoom.value;
      x = (scaledWidth - width.value) / 2 - left * scaledWidth;
      y = (scaledHeight - height.value) / 2 - top * scaledHeight;
    }
    render();
    ready.value = true;
  };
  image.onerror = () => emit("error");
  image.src = props.src;
});
onUnmounted(() => {
  image.onload = image.onerror = null;
  pointers.clear();
});
function scale(value: number) {
  const next = Math.max(1, Math.min(4, value));
  x *= next / zoom.value;
  y *= next / zoom.value;
  zoom.value = next;
  render();
}
function show(value: "crop" | "profile") {
  if (value === "profile" && ready.value) {
    snapshot.value = canvas.value?.toDataURL("image/webp", 0.94) ?? "";
    previewCrop.value = currentCrop();
  }
  preview.value = value;
}
function stepZoom(direction: number) {
  scale(Math.round((zoom.value + direction * 0.1) * 100) / 100);
}
let wheelDistance = 0,
  lastWheel = -Infinity;
function wheel(event: WheelEvent) {
  if (!ready.value || !event.deltaY) return;
  if (
    event.timeStamp - lastWheel > 160 ||
    Math.sign(event.deltaY) !== Math.sign(wheelDistance)
  )
    wheelDistance = 0;
  lastWheel = event.timeStamp;
  wheelDistance += event.deltaY * (event.deltaMode === 0 ? 1 : 40);
  if (Math.abs(wheelDistance) >= 40) {
    stepZoom(-Math.sign(wheelDistance));
    wheelDistance = 0;
  }
}
function move(dx: number, dy: number) {
  const ratio =
    width.value / (canvas.value?.getBoundingClientRect().width || width.value);
  x += dx * ratio;
  y += dy * ratio;
  render();
}
function down(event: PointerEvent) {
  if (!ready.value || pointers.size >= 2) return;
  canvas.value?.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, event);
}
function distance() {
  const [a, b] = [...pointers.values()];
  return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
}
function drag(event: PointerEvent) {
  const last = pointers.get(event.pointerId);
  if (!last) return;
  const previous = pointers.size === 2 ? distance() : 0;
  pointers.set(event.pointerId, event);
  if (previous) scale((zoom.value * distance()) / previous);
  move(
    (event.clientX - last.clientX) / pointers.size,
    (event.clientY - last.clientY) / pointers.size,
  );
}
function reset() {
  zoom.value = 1;
  x = y = 0;
  render();
}
function currentCrop(): BannerCrop {
  const scaledWidth = image.naturalWidth * base * zoom.value;
  const scaledHeight = image.naturalHeight * base * zoom.value;
  const cropWidth = Math.min(1, width.value / scaledWidth);
  const cropHeight = Math.min(1, height.value / scaledHeight);
  return {
    x: Math.max(
      0,
      Math.min(
        1 - cropWidth,
        (scaledWidth - width.value) / (2 * scaledWidth) - x / scaledWidth,
      ),
    ),
    y: Math.max(
      0,
      Math.min(
        1 - cropHeight,
        (scaledHeight - height.value) / (2 * scaledHeight) - y / scaledHeight,
      ),
    ),
    width: cropWidth,
    height: cropHeight,
  };
}
function commit() {
  if (!ready.value) return;
  const crop = currentCrop();
  canvas.value?.toBlob(
    (blob) => {
      const extension =
        blob?.type === "image/webp"
          ? "webp"
          : blob?.type === "image/png"
            ? "png"
            : blob?.type === "image/jpeg"
              ? "jpg"
              : undefined;
      if (!blob || !extension) {
        emit("error");
        return;
      }
      emit(
        "ready",
        new File([blob], `${props.banner ? "banner" : "avatar"}.${extension}`, {
          type: blob.type,
        }),
        crop,
      );
    },
    "image/webp",
    0.94,
  );
}
defineExpose({ commit, ready });
</script>
<template>
  <div class="frame-editor" :class="{ 'banner-frame': banner }">
    <div v-if="preview === 'profile'" class="live-frame">
      <Masthead
        :profile="profile"
        :read-avatar="readAvatar"
        :read-banner="readBanner"
        :avatar-preview="banner ? undefined : snapshot"
        :banner-preview="banner ? snapshot : undefined"
        :banner-source="
          banner && previewCrop ? { url: src, crop: previewCrop } : undefined
        "
      />
    </div>
    <div v-show="preview === 'crop'" class="crop-stage">
      <component
        :is="banner ? Masthead : 'div'"
        v-bind="banner ? { profile, readAvatar } : {}"
      >
        <div class="crop-square" :class="{ landscape: banner }">
          <canvas
            ref="canvas"
            :width="width"
            :height="height"
            tabindex="0"
            aria-label="положение изображения, перемещай стрелками"
            @pointerdown="down"
            @pointermove="drag"
            @lostpointercapture="pointers.delete($event.pointerId)"
            @pointerup="pointers.delete($event.pointerId)"
            @pointercancel="pointers.delete($event.pointerId)"
            @wheel.prevent="wheel"
            @keydown.up.prevent="move(0, -6)"
            @keydown.down.prevent="move(0, 6)"
            @keydown.left.prevent="move(-6, 0)"
            @keydown.right.prevent="move(6, 0)"
          />
          <img
            v-if="banner && ready"
            class="moving-banner"
            :style="{ transform: cropTransform }"
            :src="src"
            draggable="false"
            alt=""
          />
          <span v-if="!banner" class="mask" />
        </div>
      </component>
    </div>
    <SegmentedControl
      keyboard
      label="предпросмотр"
      :options="[
        { value: 'crop', label: banner ? 'кадр' : 'в чатах' },
        { value: 'profile', label: 'в профиле' },
      ]"
      :model-value="preview"
      :disabled="!ready"
      @update:model-value="show"
    />
    <div v-if="preview === 'crop'" class="zoom-tools">
      <button
        class="round"
        data-ui-button="icon"
        type="button"
        aria-label="уменьшить"
        :disabled="!ready || zoom <= 1"
        @click="stepZoom(-1)"
      >
        <Minus /></button
      ><output aria-live="polite"
        ><span :key="Math.round(zoom * 100)"
          >{{ Math.round(zoom * 100) }}%</span
        ></output
      ><button
        class="round"
        data-ui-button="icon"
        type="button"
        aria-label="увеличить"
        :disabled="!ready || zoom >= 4"
        @click="stepZoom(1)"
      >
        <Plus /></button
      ><button
        class="round"
        data-ui-button="icon"
        type="button"
        aria-label="сбросить кадр"
        @click="reset"
      >
        <RotateCcw />
      </button>
    </div>
  </div>
</template>
