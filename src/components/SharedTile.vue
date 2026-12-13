<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Image, Play } from "@lucide/vue";
import type { SharedItem } from "../messaging/http";
import type { createMessagingSession } from "../messaging/session";
import PhotoAlbum from "./PhotoAlbum.vue";

const props = defineProps<{
  dialogId: string;
  item: SharedItem;
  messaging: ReturnType<typeof createMessagingSession>;
}>();
const viewing = ref(false);
const image = ref("");
const video = computed(() =>
  props.item.attachment?.mediaType.startsWith("video/"),
);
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
  }
}
onMounted(refresh);
onBeforeUnmount(() => {
  controller.abort();
  if (image.value) URL.revokeObjectURL(image.value);
});
function capture(
  id: string,
  messageId: string,
  objectId: string,
  source: HTMLImageElement | HTMLVideoElement,
) {
  props.messaging.captureThumbnail(id, messageId, objectId, source, props.item);
  void refresh();
}
</script>
<template>
  <button
    type="button"
    class="photo-tile"
    data-ui-button="icon"
    tabindex="-1"
    :aria-label="
      (video ? 'открыть видео ' : 'открыть фото ') +
      (item.attachment?.fileName ?? '')
    "
    :title="item.attachment?.fileName"
    @click="viewing = true"
  >
    <img v-if="image" :src="image" alt="" decoding="async" draggable="false" />
    <span v-if="video" class="play"
      ><Play :size="15" fill="currentColor" aria-hidden="true"
    /></span>
    <Image v-else-if="!image" :size="22" aria-hidden="true" />
  </button>
  <PhotoAlbum
    v-if="viewing && item.attachment"
    :dialog-id="dialogId"
    :message-id="item.messageId"
    :photos="[item.attachment]"
    :read="messaging.sharedReader(item)"
    :capture="capture"
    auto-open
    @closed="viewing = false"
  />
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
