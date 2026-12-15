<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Image,
  Play,
  RotateCw,
} from "@lucide/vue";
import {
  failedFrame,
  loadFrame,
  mediaFrame,
  releaseFrame,
  type MediaFrame,
} from "../messaging/mediaFrame";
import { photoLayout } from "../messaging/photoLayout";
import { activeViewer } from "../ui/mediaTransition";
import VideoPreview from "./VideoPreview.vue";
import MediaViewer from "./MediaViewer.vue";
import {
  saveAttachment,
  type Attachment,
  type AttachmentReader,
} from "../messaging/media";

const props = defineProps<{
  dialogId: string;
  messageId: string;
  photos: readonly Attachment[];
  read: AttachmentReader;
  capture?: (
    id: string,
    messageId: string,
    objectId: string,
    source: HTMLVideoElement | HTMLImageElement,
  ) => void;
}>();
type Tile = MediaFrame & {
  index: number;
  ratio: number;
  naturalWidth?: number;
};

const surface = ref<HTMLElement>();
const viewing = ref(false);
const saveData = (
  navigator as Navigator & { connection?: { saveData?: boolean } }
).connection?.saveData;
const tiles = ref<Tile[]>(
  props.photos.map((item, index) => ({ ...mediaFrame(item), index, ratio: 0 })),
);
const hasVideo = tiles.value.some((tile) => tile.kind === "видео");
const single = computed(() => tiles.value.length === 1);
// Одна перестройка после декодирования всей группы. Кнопки сохраняют
// свои индексы и DOM-узлы при смене рядов или колонок.
const layout = computed(() => {
  const ready = tiles.value.every((tile) => tile.ratio);
  const { ratio, cells } = photoLayout(
    tiles.value.map((tile) => {
      if (ready) return tile.ratio;
      return single.value && hasVideo ? 16 / 9 : 1;
    }),
  );
  const edge = (fraction: number) =>
    fraction < 1e-6 ? "0" : `calc(${fraction * 100}% + 1px)`;
  return {
    ratio,
    insets: cells.map(({ x, y, width, height }) =>
      [y, 1 - x - width, 1 - y - height, x].map(edge).join(" "),
    ),
  };
});
const selected = ref(0);
const current = computed(() => tiles.value[selected.value]);
let observer: IntersectionObserver | undefined;
let controller: AbortController | undefined;
let visible = false;
const thumbnail = computed(
  () =>
    surface.value?.querySelectorAll<HTMLElement>(".photo-tile")[selected.value],
);

function release() {
  controller?.abort();
  controller = undefined;
  for (const tile of tiles.value) releaseFrame(tile);
}

async function load(tile: Tile) {
  if (!controller) return;
  await loadFrame(
    tile,
    props.read,
    props.dialogId,
    props.messageId,
    controller.signal,
  );
  if (tile.error) tile.ratio ||= 1;
}

function showVisible() {
  if (controller) return;
  controller = new AbortController();
  const { signal } = controller;
  const queue = tiles.value.filter(
    (tile) => !tile.error && !(saveData && tile.kind === "видео"),
  );
  async function next() {
    while (!signal.aborted && queue.length) {
      const tile = queue.shift();
      if (tile) await load(tile);
    }
  }
  for (let i = 0; i < 3; i++) void next();
}

function dimensions(tile: Tile, width: number, height: number) {
  // Соседние кадры могут сначала уменьшить, а затем увеличить высоту
  // ленты. Применяем размеры перед отрисовкой, после событий прокрутки.
  requestAnimationFrame(() => {
    tile.naturalWidth = width;
    tile.ratio = width / height || 1;
  });
}

function photoLoaded(event: Event, tile: Tile) {
  const img = event.target as HTMLImageElement;
  dimensions(tile, img.naturalWidth, img.naturalHeight);
  props.capture?.(props.dialogId, props.messageId, tile.item.objectId, img);
}

function failed(tile: Tile) {
  failedFrame(tile);
  tile.ratio ||= 1;
}

function open(tile: Tile) {
  if (!tile.url) {
    if (tile.blob) return saveAttachment(tile.blob, tile.item);
    if (!controller) showVisible();
    void load(tile);
    if (tile.kind !== "видео") return;
  }
  selected.value = tile.index;
  viewing.value = true;
}

function move(step: number) {
  const index = selected.value + step;
  if (!tiles.value[index]) return;
  selected.value = index;
  if (!current.value.error) void load(current.value);
}
function close() {
  viewing.value = false;
  if (!visible) release();
}

onMounted(() => {
  observer = new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting;
      if (visible) showVisible();
      else if (!viewing.value) release();
    },
    { rootMargin: hasVideo ? "0px" : "160px" },
  );
  if (surface.value) observer.observe(surface.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  release();
});
</script>

<template>
  <div
    ref="surface"
    class="photo-album"
    :class="{ single, 'single-video': single && hasVideo }"
    :style="{
      '--album-ratio': layout.ratio,
      '--photo-width':
        single && tiles[0].naturalWidth
          ? tiles[0].naturalWidth + 'px'
          : undefined,
    }"
  >
    <button
      v-for="tile in tiles"
      :key="tile.item.objectId"
      class="photo-tile"
      type="button"
      tabindex="-1"
      data-ui-button="icon"
      :style="{ inset: layout.insets[tile.index] }"
      :aria-label="
        (tile.error || 'открыть ' + tile.kind) +
        ' ' +
        (tile.item.fileName || tile.index + 1)
      "
      :aria-busy="tile.loading"
      :disabled="!tile.url && !tile.error && tile.kind !== 'видео'"
      @click.stop="open(tile)"
    >
      <VideoPreview
        v-if="tile.url && tile.kind === 'видео'"
        :src="tile.url"
        :single="single"
        :suspended="!!activeViewer"
        @frame="capture?.(dialogId, messageId, tile.item.objectId, $event)"
        @dimensions="(width, height) => dimensions(tile, width, height)"
        @error="failed(tile)"
      />
      <img
        v-else-if="tile.url"
        :src="tile.url"
        :alt="tile.item.fileName || 'фото'"
        draggable="false"
        @load="photoLoaded($event, tile)"
        @error="failed(tile)"
      />
      <span v-else-if="tile.error" class="photo-error">
        <Download v-if="tile.blob" :size="18" aria-hidden="true" />
        <RotateCw v-else :size="18" aria-hidden="true" />{{ tile.error }}
      </span>
      <span v-else-if="tile.loading" class="ui-skeleton" aria-hidden="true" />
      <Play v-else-if="tile.kind === 'видео'" :size="26" aria-hidden="true" />
      <Image v-else :size="24" aria-hidden="true" />
    </button>

    <MediaViewer
      v-if="viewing"
      :kind="current.kind"
      :attachment="current"
      @retry="open(current)"
      :thumbnail="thumbnail"
      @closed="close"
      @move="move"
      @error="failed(current)"
      @frame="capture?.(dialogId, messageId, current.item.objectId, $event)"
    >
      <template v-if="!single" #footer>
        <button
          type="button"
          tabindex="-1"
          data-ui-button="icon"
          :aria-label="
            'предыдущее ' + (tiles[selected - 1]?.kind || current.kind)
          "
          :disabled="selected === 0"
          @click="move(-1)"
        >
          <ChevronLeft :size="24" aria-hidden="true" />
        </button>
        <span class="photo-count"
          >{{ selected + 1 }} из {{ tiles.length }}</span
        >
        <button
          type="button"
          tabindex="-1"
          data-ui-button="icon"
          :aria-label="
            'следующее ' + (tiles[selected + 1]?.kind || current.kind)
          "
          :disabled="selected === tiles.length - 1"
          @click="move(1)"
        >
          <ChevronRight :size="24" aria-hidden="true" />
        </button>
      </template>
    </MediaViewer>
  </div>
</template>

<style scoped>
.photo-album {
  position: relative;
  width: min(700px, calc(max(520px, 100dvh) * var(--album-ratio)));
  max-width: 100%;
  aspect-ratio: var(--album-ratio);
  overflow: hidden;
  border-radius: var(--chat-media-radius);
}
.photo-album.single {
  --photo-height: clamp(228px, 65dvh, 432px);
  width: clamp(
    128px,
    min(
      var(--photo-width, 700px),
      calc(var(--photo-height) * var(--album-ratio))
    ),
    var(--media-max-width, 700px)
  );
  min-height: 44px;
  max-height: var(--photo-height);
}
.photo-album.single-video {
  --media-max-width: 480px;
}
.single-video .photo-tile {
  cursor: pointer;
  background-color: #080910;
  color: #fff;
}
.photo-tile {
  position: absolute;
  display: grid;
  place-items: center;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
  padding: 0;
  border-radius: 0;
  color: inherit;
  background: color-mix(in srgb, currentColor 9%, transparent);
  cursor: zoom-in;
}
.photo-tile:disabled {
  cursor: default;
  opacity: 1;
}
.photo-tile .ui-skeleton {
  inline-size: 100%;
  block-size: 100%;
  background-color: color-mix(in srgb, currentColor 14%, transparent);
}
.photo-tile img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.single .photo-tile img {
  object-fit: contain;
}
.photo-error {
  display: grid;
  justify-items: center;
  gap: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.photo-count {
  min-width: 64px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
</style>
