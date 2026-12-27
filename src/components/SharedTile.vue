<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Image, Play } from "@lucide/vue";
import type { SharedItem } from "../messaging/http";
import type { createMessagingSession } from "../messaging/session";
import { microPreviewUrl } from "../messaging/media";

const props = defineProps<{
  dialogId: string;
  item: SharedItem;
  messaging: ReturnType<typeof createMessagingSession>;
  peer?: boolean;
  keyboard?: boolean;
}>();
const emit = defineEmits<{
  open: [thumbnail: HTMLButtonElement];
  ready: [thumbnail: HTMLButtonElement];
}>();
const button = ref<HTMLButtonElement>();
const image = ref("");
const imageReady = ref(false);
const pending = ref(true);
const microPreview = computed(() =>
  microPreviewUrl(props.item.attachment ?? undefined),
);
const video = computed(() =>
  props.item.attachment?.mediaType.startsWith("video/"),
);
let observer: IntersectionObserver | undefined;
const controller = new AbortController();
async function refresh() {
  if (image.value) return;
  try {
    const blob = await props.messaging.thumbnail(
      props.dialogId,
      props.item,
      controller.signal,
    );
    if (!controller.signal.aborted && blob && !image.value)
      image.value = URL.createObjectURL(blob);
  } catch {
    /* Без миниатюры по-прежнему можно открыть оригинал. */
  } finally {
    if (!image.value) pending.value = false;
  }
}
onMounted(() => {
  observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      observer?.disconnect();
      void refresh();
    },
    { root: button.value?.closest(".info-scroll"), rootMargin: "140px 0px" },
  );
  if (button.value) observer.observe(button.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  controller.abort();
  if (image.value) URL.revokeObjectURL(image.value);
});
function open() {
  if (props.item.attachment && button.value) emit("open", button.value);
}
function loadedThumbnail() {
  imageReady.value = true;
  if (button.value) emit("ready", button.value);
}
function failedThumbnail() {
  pending.value = false;
  if (image.value) URL.revokeObjectURL(image.value);
  image.value = "";
  imageReady.value = false;
}
</script>
<template>
  <button
    ref="button"
    type="button"
    class="photo-tile"
    data-ui-button="icon"
    :tabindex="keyboard ? 0 : -1"
    :data-shared-item="item.messageId + '/' + item.ordinal"
    :aria-label="
      (video ? 'открыть видео ' : 'открыть фото ') +
      (item.attachment?.fileName ?? '')
    "
    :title="item.attachment?.fileName"
    @click="open"
  >
    <img
      v-if="image"
      :src="image"
      alt=""
      decoding="async"
      draggable="false"
      @load="loadedThumbnail"
      @error="failedThumbnail"
    />
    <img
      v-if="microPreview && !imageReady"
      :src="microPreview"
      class="micro-preview"
      alt=""
      decoding="async"
      draggable="false"
    />
    <span
      v-if="peer && pending && !imageReady && !microPreview"
      class="tile-pending ui-pending"
      aria-hidden="true"
      ><span class="ui-skeleton"
    /></span>
    <span v-if="video" class="play"
      ><Play :size="15" fill="currentColor" aria-hidden="true"
    /></span>
    <Image
      v-else-if="!image && !microPreview && (!peer || !pending)"
      :size="22"
      aria-hidden="true"
    />
  </button>
</template>
<style scoped>
.photo-tile {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 0;
  min-width: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  overflow: hidden;
  border-radius: 0;
  background: var(--chat-soft);
  color: var(--muted);
  cursor: zoom-in;
}
.tile-pending {
  position: absolute;
  inset: 0;
}
.tile-pending .ui-skeleton {
  display: block;
  width: 100%;
  height: 100%;
}
.photo-tile img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.photo-tile:hover img {
  filter: brightness(0.91);
}
.photo-tile img.micro-preview {
  filter: blur(2px);
  transform: scale(1.05);
}
.play {
  position: absolute;
  display: grid;
  place-items: center;
  bottom: 7px;
  left: 7px;
  width: 26px;
  height: 26px;
  background: #13162988;
  border-radius: 50%;
  color: white;
}
</style>
