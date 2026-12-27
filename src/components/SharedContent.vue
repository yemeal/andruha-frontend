<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Files,
  Images,
  Link2,
} from "@lucide/vue";
import { ApiError } from "../api";
import type {
  SharedItem,
  SharedKind,
  MessageSnapshot,
} from "../messaging/http";
import type { createMessagingSession } from "../messaging/session";
import { messageItems, webAddress } from "../messaging/links";
import { microPreviewUrl } from "../messaging/media";
import {
  failedFrame,
  loadFrame,
  mediaFrame,
  releaseFrame,
  type MediaFrame,
} from "../messaging/mediaFrame";
import SharedTile from "./SharedTile.vue";
import ContentSkeleton from "./ContentSkeleton.vue";
import MessageAttachment from "./MessageAttachment.vue";
import SegmentedControl from "./SegmentedControl.vue";
import { MediaViewer } from "../ui/deferredDialogs";

const props = defineProps<{
  dialogId: string;
  messaging: ReturnType<typeof createMessagingSession>;
  viewport?: HTMLElement;
  peer?: boolean;
  people?: boolean;
}>();
const tabs = [
  {
    value: "media",
    label: "медиа",
    icon: Images,
    empty: "здесь появятся фото и видео",
  },
  { value: "file", label: "файлы", icon: Files, empty: "здесь появятся файлы" },
  {
    value: "link",
    label: "ссылки",
    icon: Link2,
    empty: "здесь появятся ссылки",
  },
] as const;
type Tab = SharedKind | "people";
const options = computed(() =>
  props.people ? [{ value: "people" as const, label: "люди" }, ...tabs] : tabs,
);
const selected = ref<Tab>(props.people ? "people" : "media");
const positions = new Map<Tab, number>();
const direction = ref<"forward" | "back">("forward");
function select(value: Tab) {
  if (value === selected.value) return;
  closeMedia(false);
  if (props.people && props.viewport)
    positions.set(selected.value, props.viewport.scrollTop);
  const index = (kind: Tab) =>
    options.value.findIndex((tab) => tab.value === kind);
  direction.value = index(value) > index(selected.value) ? "forward" : "back";
  selected.value = value;
}
let touchOrigin: { x: number; y: number } | undefined;
function rememberSwipe(event: TouchEvent) {
  const touch = event.touches[0];
  touchOrigin =
    props.peer &&
    !viewing.value &&
    event.touches.length === 1 &&
    touch.clientX >= 36
      ? { x: touch.clientX, y: touch.clientY }
      : undefined;
}
function swipeTab(event: TouchEvent) {
  const origin = touchOrigin;
  touchOrigin = undefined;
  if (!origin || viewing.value || event.changedTouches.length !== 1) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - origin.x;
  if (
    Math.abs(dx) < 54 ||
    Math.abs(dx) < 1.6 * Math.abs(touch.clientY - origin.y)
  )
    return;
  const index = options.value.findIndex((tab) => tab.value === selected.value);
  const next = options.value[index + (dx < 0 ? 1 : -1)];
  if (next) select(next.value);
}
const tab = computed(() => tabs.find((item) => item.value === selected.value)!);
function collection() {
  return {
    items: [] as SharedItem[],
    seen: new Set<string>(),
    cursor: null as string | null,
    loaded: false,
    error: "",
    busy: false,
  };
}
const pages = reactive({
  media: collection(),
  file: collection(),
  link: collection(),
});
const current = computed(
  () => pages[selected.value === "people" ? "media" : selected.value],
);
const boundary = ref<HTMLElement>();
const settled = ref(false);
let frame = 0;
onMounted(() => {
  // Сеть работает параллельно с раскрытием, тяжёлые узлы монтируем после движения.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(async () => {
      const column = menu.value?.closest(".chat-info-column");
      const sheet = menu.value?.closest(".chat-info-sheet");
      const animations = [
        ...(column?.getAnimations() ?? []),
        ...(sheet?.getAnimations() ?? []),
      ];
      if (animations.length)
        await Promise.allSettled(animations.map((motion) => motion.finished));
      settled.value = true;
    });
  });
});
watch(
  [boundary, () => props.viewport],
  ([marker, root], _, cleanup) => {
    if (!marker || !root) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (
          entry.isIntersecting &&
          marker === boundary.value &&
          !current.value.error &&
          !current.value.busy
        )
          void fetchPage();
      },
      { root, rootMargin: "0px 0px 240px" },
    );
    observer.observe(marker);
    cleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
const changes = new Map<string, MessageSnapshot>();
const date = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const identity = (item: SharedItem) => item.messageId + "/" + item.ordinal;
let request: AbortController | undefined;

function applyChange(message: MessageSnapshot) {
  if (message.dialogId !== props.dialogId) return;
  if (request) changes.set(message.messageId, message);
  const items = message.isDeleted ? [] : messageItems(message);
  for (const { value } of tabs) {
    const page = pages[value];
    if (!page.loaded) continue;
    const existing = page.items.find(
      (item) => item.messageId === message.messageId,
    );
    if (existing && existing.version >= message.version) continue;
    if (
      !existing &&
      page.cursor &&
      message.position < (page.items.at(-1)?.position ?? Infinity)
    )
      continue;
    const incoming = items.filter((item) => item.kind === value);
    if (!existing && !incoming.length) continue;
    const remaining = page.items.filter(
      (item) => item.messageId !== message.messageId,
    );
    if (existing)
      for (const item of page.items)
        if (item.messageId === message.messageId)
          page.seen.delete(identity(item));
    for (const item of incoming) page.seen.add(identity(item));
    const index = remaining.findIndex(
      (item) => item.position < message.position,
    );
    remaining.splice(index < 0 ? remaining.length : index, 0, ...incoming);
    page.items = remaining;
  }
}
const unsubscribe = props.messaging.onSharedChange(applyChange);
function cancel() {
  request?.abort();
  for (const { value } of tabs) pages[value].busy = false;
  request = undefined;
  changes.clear();
}
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  closeMedia(false);
  cancel();
  unsubscribe();
});

async function fetchPage() {
  const page = current.value;
  const dialogId = props.dialogId;
  const kind = selected.value;
  if (kind === "people") return;
  if (page.busy || (page.loaded && !page.cursor)) return;
  const controller = new AbortController();
  request = controller;
  page.busy = true;
  page.error = "";
  try {
    const result = await props.messaging.sharedPage(
      dialogId,
      kind,
      page.cursor,
      controller.signal,
    );
    if (
      controller.signal.aborted ||
      dialogId !== props.dialogId ||
      kind !== selected.value
    )
      return;
    if (result.nextCursor && result.nextCursor === page.cursor)
      throw new Error("Repeated page");
    for (const item of result.items) {
      const key = identity(item);
      if (page.seen.has(key) || (item.url && !webAddress(item.url))) continue;
      page.seen.add(key);
      page.items.push(item);
    }
    page.cursor = result.nextCursor;
    page.loaded = true;
    for (const message of changes.values()) applyChange(message);
  } catch (cause) {
    if (
      controller.signal.aborted ||
      dialogId !== props.dialogId ||
      kind !== selected.value
    )
      return;
    if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
      for (const { value } of tabs) Object.assign(pages[value], collection());
      page.error = "материалы чата недоступны";
    } else page.error = "не удалось загрузить материалы";
  } finally {
    if (request === controller) {
      page.busy = false;
      request = undefined;
      changes.clear();
    }
  }
}
const menu = ref<HTMLElement>();
const grid = ref<HTMLElement>();
const margin = ref(0);
const width = ref(300);
const tabsPinned = ref(false);
watch(
  [menu, () => props.viewport],
  ([element, viewport], _, cleanup) => {
    if (!props.peer || !element || !viewport) return;
    function sync() {
      tabsPinned.value =
        viewport!.scrollTop > 0 &&
        element!.getBoundingClientRect().top <=
          viewport!.getBoundingClientRect().top + 1;
    }
    viewport.addEventListener("scroll", sync, { passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(viewport);
    observer.observe(element);
    sync();
    cleanup(() => {
      viewport.removeEventListener("scroll", sync);
      observer.disconnect();
    });
  },
  { flush: "post" },
);
watch(
  [() => props.dialogId, selected],
  ([dialogId], previous) => {
    cancel();
    if (previous?.[0] && previous[0] !== dialogId) {
      closeMedia(false);
      positions.clear();
      for (const { value } of tabs) Object.assign(pages[value], collection());
    }
    if (props.viewport && menu.value) {
      const top =
        menu.value.parentElement!.getBoundingClientRect().top -
        props.viewport.getBoundingClientRect().top;
      if (top < 0) props.viewport.scrollTop += top;
    }
    const offset = positions.get(selected.value);
    if (offset !== undefined)
      void nextTick(() => {
        if (props.viewport) props.viewport.scrollTop = offset;
      });
    if (selected.value !== "people" && !current.value.loaded) void fetchPage();
  },
  { immediate: true },
);
watch(
  [grid, () => props.viewport],
  ([element, viewport], _, cleanup) => {
    if (!element || !viewport) return;
    function measure() {
      if (!element || !viewport) return;
      width.value = element.clientWidth;
      margin.value =
        element.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top +
        viewport.scrollTop;
    }
    const resize = new ResizeObserver(measure);
    for (const child of viewport.children) resize.observe(child);
    resize.observe(element);
    measure();
    cleanup(() => resize.disconnect());
  },
  { flush: "post" },
);
const columns = computed(() => (selected.value === "media" ? 3 : 1));
const peerList = computed(() => props.peer && selected.value !== "media");
const placeholderCount = computed(() => {
  const appending = settled.value && current.value.items.length > 0;
  return columns.value * (appending ? 1 : 3);
});
const listInset = computed(() =>
  peerList.value && current.value.items.length ? 5 : 0,
);
const pitch = computed(() =>
  columns.value === 3
    ? (width.value + (props.peer ? 4 : 3)) / 3
    : peerList.value
      ? 61
      : selected.value === "file"
        ? 70
        : 78,
);
const virtualizer = useVirtualizer(
  computed(() => ({
    count:
      settled.value && selected.value !== "people"
        ? Math.ceil(current.value.items.length / columns.value)
        : 0,
    getScrollElement: () => props.viewport ?? null,
    estimateSize: () => pitch.value,
    scrollMargin: margin.value,
    paddingStart: listInset.value,
    paddingEnd: listInset.value,
    overscan: 1,
  })),
);
watch(pitch, () => nextTick(() => virtualizer.value.measure()));
const rows = computed(() =>
  virtualizer.value.getVirtualItems().map((row) => ({
    index: row.index,
    top: row.start - margin.value,
    items: current.value.items.slice(
      row.index * columns.value,
      (row.index + 1) * columns.value,
    ),
  })),
);

const viewing = ref<SharedItem>();
const original = ref<MediaFrame>();
const thumbnail = ref<HTMLElement>();
const poster = ref<string>();
let reader: AbortController | undefined;
const moving = ref(false);
const mediaItems = computed(() =>
  pages.media.items.filter((item) => item.attachment),
);
const mediaIndex = computed(() =>
  mediaItems.value.findIndex(
    (item) => viewing.value && identity(item) === identity(viewing.value),
  ),
);
const complete = computed(() => pages.media.loaded && !pages.media.cursor);
const hasGallery = computed(
  () => props.peer && (mediaItems.value.length > 1 || !!pages.media.cursor),
);
function neighborIndex(step: -1 | 1) {
  const next = mediaIndex.value + step;
  const count = mediaItems.value.length;
  if (next >= 0 && next < count) return next;
  // В завершённом списке можно листать по кругу, как в макете.
  if (complete.value && count > 1) return (next + count) % count;
  return -1;
}
function canMove(step: -1 | 1) {
  return (
    hasGallery.value &&
    !moving.value &&
    mediaIndex.value >= 0 &&
    (neighborIndex(step) >= 0 ||
      (step === 1 && !!pages.media.cursor && !pages.media.busy))
  );
}
function galleryLabel(step: -1 | 1) {
  const video =
    mediaItems.value[neighborIndex(step)]?.attachment?.mediaType.startsWith(
      "video/",
    );
  return (step < 0 ? "предыдущее " : "следующее ") + (video ? "видео" : "фото");
}
function findThumbnail(item: SharedItem) {
  return Array.from(
    grid.value?.querySelectorAll<HTMLButtonElement>("[data-shared-item]") ?? [],
  ).find((element) => element.dataset.sharedItem === identity(item));
}
function syncOrigin(
  element: HTMLElement | undefined = viewing.value &&
    findThumbnail(viewing.value),
) {
  if (!viewing.value) return;
  thumbnail.value = element;
  const image = element?.querySelector<HTMLImageElement>(
    "img:not(.micro-preview)",
  );
  poster.value =
    image?.complete && image.naturalWidth
      ? image.src
      : microPreviewUrl(viewing.value.attachment ?? undefined) ||
        image?.src ||
        undefined;
}
function refreshPoster(element: HTMLButtonElement) {
  if (element === thumbnail.value) syncOrigin(element);
}
watch(rows, () => syncOrigin(), { flush: "post" });
watch(mediaItems, (items) => {
  const item = viewing.value;
  if (
    item &&
    !items.some(
      (entry) =>
        identity(entry) === identity(item) &&
        entry.version === item.version &&
        entry.objectId === item.objectId,
    )
  )
    closeMedia(false);
});
function releaseOriginal() {
  reader?.abort();
  reader = undefined;
  if (original.value) releaseFrame(original.value);
  original.value = undefined;
}
function loadOriginal() {
  if (!viewing.value || !original.value || !reader) return;
  void loadFrame(
    original.value,
    props.messaging.sharedReader(viewing.value),
    props.dialogId,
    viewing.value.messageId,
    reader.signal,
  );
}
function openMedia(item: SharedItem, element?: HTMLElement) {
  if (!item.attachment) return;
  releaseOriginal();
  viewing.value = item;
  original.value = mediaFrame(item.attachment);
  reader = new AbortController();
  syncOrigin(element);
  loadOriginal();
}
async function move(step: -1 | 1) {
  if (!canMove(step)) return;
  const currentItem = viewing.value;
  let index = neighborIndex(step);
  if (index < 0 && step === 1 && pages.media.cursor) {
    moving.value = true;
    try {
      await fetchPage();
    } finally {
      moving.value = false;
    }
    if (!currentItem || viewing.value !== currentItem) return;
    index = neighborIndex(step);
  }
  const item = mediaItems.value[index];
  if (!item) return;
  const target = findThumbnail(item);
  if (target) target.scrollIntoView({ block: "nearest" });
  else {
    const rowIndex = pages.media.items.findIndex(
      (entry) => identity(entry) === identity(item),
    );
    if (rowIndex >= 0)
      virtualizer.value.scrollToIndex(Math.floor(rowIndex / columns.value), {
        align: "auto",
      });
  }
  openMedia(item, target);
  await nextTick();
  if (viewing.value === item) syncOrigin();
}
function closeMedia(restoreFocus = true) {
  const item = viewing.value;
  releaseOriginal();
  viewing.value = undefined;
  thumbnail.value = undefined;
  poster.value = undefined;
  if (restoreFocus && item)
    void nextTick(() => {
      (
        findThumbnail(item) ??
        menu.value?.querySelector<HTMLElement>("input:checked")
      )?.focus({ preventScroll: true });
    });
}
</script>
<template>
  <section
    class="shared-content"
    :class="{ 'peer-materials': peer, 'tabs-pinned': tabsPinned }"
    aria-label="материалы чата"
    @touchstart.passive="rememberSwipe"
    @touchend.passive="swipeTab"
    @touchcancel="touchOrigin = undefined"
  >
    <div ref="menu" class="shared-menu">
      <SegmentedControl
        :model-value="selected"
        :keyboard="peer"
        :options="options"
        :label="people ? 'участники и материалы группы' : 'материалы чата'"
        @update:model-value="select"
      />
    </div>
    <div :class="{ 'shared-pages': peer }">
      <Transition
        :name="'peer-' + direction"
        :css="!!peer"
        @before-leave="(el) => ((el as HTMLElement).inert = true)"
      >
        <div v-if="selected === 'people'" key="people" class="shared-page">
          <slot name="people" />
        </div>
        <div v-else :key="peer ? selected : 'shared'" class="shared-page">
          <div
            ref="grid"
            :class="[
              'shared-grid',
              selected,
              { 'peer-list pane-section': listInset },
            ]"
            :style="{ height: virtualizer.getTotalSize() + 'px' }"
          >
            <div
              v-for="row in rows"
              :key="row.index"
              class="shared-row"
              :style="{ top: row.top + 'px', height: pitch + 'px' }"
            >
              <template
                v-for="item in row.items"
                :key="identity(item) + '/' + item.version"
              >
                <SharedTile
                  v-if="item.kind === 'media' && item.attachment"
                  :dialog-id="dialogId"
                  :item="item"
                  :messaging="messaging"
                  :peer="peer"
                  :keyboard="peer"
                  @open="openMedia(item, $event)"
                  @ready="refreshPoster"
                />
                <MessageAttachment
                  v-else-if="item.objectId"
                  :dialog-id="dialogId"
                  :message-id="item.messageId"
                  :attachment="item.attachment ?? undefined"
                  :object-id="item.objectId"
                  :read="messaging.sharedReader(item)"
                  :keyboard="peer"
                  :peer="peer"
                />
                <a
                  v-else-if="item.url"
                  class="shared-link"
                  :href="item.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  :tabindex="peer ? 0 : -1"
                  :title="peer ? item.url : undefined"
                >
                  <span class="link-mark"
                    ><Link2 :size="21" aria-hidden="true"
                  /></span>
                  <span class="link-info"
                    ><strong>{{ webAddress(item.url)?.hostname }}</strong
                    ><span dir="ltr">{{ item.url }}</span
                    ><time v-if="!peer" :datetime="item.sentAt">{{
                      date.format(new Date(item.sentAt))
                    }}</time></span
                  >
                  <ArrowUpRight :size="16" aria-hidden="true" />
                </a>
              </template>
            </div>
          </div>
          <ContentSkeleton
            v-if="peer && (current.busy || !settled)"
            :kind="selected"
            :count="placeholderCount"
            :class="{ 'pane-section': peerList }"
            :style="{ '--material-row-height': pitch + 'px' }"
            :label="'загружаем ' + tab.label"
          />
          <div
            v-else-if="current.busy || !settled"
            class="shared-status"
            role="status"
          >
            <span class="ui-skeleton" aria-hidden="true" /><span class="sr-only"
              >загружаем материалы…</span
            >
          </div>
          <div v-else-if="current.error" class="shared-status" role="status">
            {{ current.error }}
            <button
              type="button"
              class="chat-action"
              data-ui-button="secondary"
              :tabindex="peer ? 0 : -1"
              @click="fetchPage"
            >
              повторить
            </button>
          </div>
          <div
            v-else-if="current.cursor"
            ref="boundary"
            class="shared-boundary"
            aria-hidden="true"
          />
          <div
            v-else-if="!current.items.length"
            class="shared-status shared-empty"
            role="status"
          >
            <component :is="tab.icon" :size="26" aria-hidden="true" />{{
              tab.empty
            }}
          </div>
        </div>
      </Transition>
    </div>
    <MediaViewer
      v-if="original && viewing"
      :kind="original.kind"
      :attachment="original"
      :thumbnail="thumbnail"
      :poster="poster"
      @error="failedFrame(original)"
      @retry="loadOriginal"
      @closed="closeMedia()"
      @move="move"
    >
      <template v-if="hasGallery" #footer>
        <div class="peer-view-nav chat-glass">
          <button
            type="button"
            data-ui-button="icon"
            :aria-label="galleryLabel(-1)"
            :disabled="!canMove(-1)"
            @click="move(-1)"
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <span aria-live="polite"
            >{{ mediaIndex + 1 }} / {{ mediaItems.length
            }}{{ complete ? "" : "+" }}</span
          >
          <button
            type="button"
            data-ui-button="icon"
            :aria-label="galleryLabel(1)"
            :disabled="!canMove(1)"
            @click="move(1)"
          >
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </template>
    </MediaViewer>
  </section>
</template>
<style scoped>
.shared-content {
  margin: 0 14px 18px;
  position: relative;
}
.shared-menu {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 12px 0;
  border-radius: 32px;
  background: color-mix(in srgb, var(--chat-surface) 86%, transparent);
  background-clip: content-box;
  --segment-font-size: 14px;
}
.peer-materials .shared-menu {
  border-radius: 0;
  background: none;
  isolation: isolate;
}
.peer-materials .shared-menu::before {
  content: "";
  position: absolute;
  inset: 0 calc(-1 * var(--gutter));
  z-index: -1;
  background: linear-gradient(
    to bottom,
    var(--chat-surface) 0%,
    var(--chat-surface) 65%,
    transparent
  );
  pointer-events: none;
  opacity: 0;
}
.peer-materials.tabs-pinned .shared-menu::before {
  opacity: 1;
}
.shared-grid {
  position: relative;
  overflow: hidden;
  border-radius: 17px;
}
.shared-row {
  position: absolute;
  inset-inline: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  padding-bottom: 6px;
}
.media .shared-row {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  padding-bottom: 3px;
}
.peer-materials .shared-grid {
  border-radius: 20px;
}
.peer-materials .media .shared-row {
  gap: 4px;
  padding-bottom: 4px;
}
.peer-materials .media .shared-row :deep(.photo-tile) {
  border-radius: 6px;
}
.peer-materials .media .shared-row :deep(.photo-tile img) {
  transition: filter 160ms ease;
}
.peer-materials .media .shared-row :deep(.photo-tile:hover img),
.peer-materials .media .shared-row :deep(.photo-tile:active img) {
  filter: brightness(0.88);
}
.peer-view-nav {
  display: flex;
  align-items: center;
  gap: 10px;
  border-radius: 32px;
  padding: 2px;
  color: var(--ink);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.peer-view-nav button {
  display: grid;
  place-items: center;
  background: transparent;
  color: inherit;
  border: 0;
  width: 44px;
  height: 44px;
  border-radius: 50%;
}
.peer-view-nav button:hover {
  background: var(--chat-hover);
}
.peer-view-nav svg {
  width: 20px;
  height: 20px;
}
.peer-view-nav span {
  min-width: 46px;
  text-align: center;
}
.shared-row :deep(.message-attachment) {
  width: 100%;
  border: 0;
  background: var(--chat-soft);
  padding: 6px;
  border-radius: 17px;
  font-size: 14px;
}
.shared-row :deep(.message-attachment-bar) {
  gap: 11px;
}
.shared-row :deep(.message-attachment-info) {
  gap: 3px;
}
.shared-row :deep(.message-attachment-info small) {
  font-size: 12px;
  color: var(--muted);
}
.shared-row :deep(.message-attachment-bar > svg) {
  color: var(--violet-dark);
}
.shared-row :deep(.attachment-name) {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.peer-materials .shared-grid.peer-list {
  border-radius: 24px;
}
.peer-list .shared-row {
  inset-inline: 5px;
  padding-bottom: 0;
}
.peer-list .shared-row :deep(.peer-file) {
  height: 100%;
  min-width: 0;
  padding: 0;
  border-radius: 20px;
  background: transparent;
}
.peer-list .shared-row :deep(.peer-file .message-attachment-bar) {
  gap: 14px;
  padding: 0 10px;
}
.peer-list .shared-row :deep(.peer-file .message-attachment-info small) {
  font-size: 13px;
  opacity: 1;
}
.shared-link {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 8px;
  color: var(--ink);
  text-decoration: none;
  border-radius: 15px;
}
.shared-link:hover {
  background: var(--chat-hover);
}
.link-mark {
  display: grid;
  place-items: center;
  flex: none;
  width: 43px;
  aspect-ratio: 1;
  border-radius: 14px;
  color: var(--violet-dark);
  background: var(--chat-soft);
}
.link-info {
  display: grid;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.link-info > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.link-info strong {
  font-size: 14px;
}
.link-info span {
  font-size: 13px;
  color: var(--violet-dark);
}
.link-info time {
  font-size: 11px;
  color: var(--muted);
}
.peer-list .shared-link {
  height: 100%;
  gap: 14px;
  padding: 0 12px 0 10px;
  border-radius: 20px;
}
.peer-list .link-mark {
  width: 20px;
  aspect-ratio: auto;
  background: none;
}
.peer-list .link-mark svg {
  width: 18px;
  height: 18px;
}
.peer-list .link-info span,
.peer-list .shared-link > svg {
  color: var(--muted);
}
.shared-status {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 28px 8px;
  color: var(--muted);
  font-size: 14px;
  text-align: center;
}
.shared-status .ui-skeleton {
  width: 80%;
  height: 14px;
}
.shared-boundary {
  height: 1px;
}
.shared-pages {
  position: relative;
  overflow: hidden;
  border-radius: 20px;
  touch-action: pan-y;
}
.shared-pages .shared-empty {
  padding: 34px 12px;
  gap: 12px;
  border-radius: 24px;
  background:
    var(--chat-glass-sheen),
    color-mix(in srgb, var(--chat-surface) 70%, var(--chat-field));
  box-shadow:
    inset 0 0 0 1px var(--line),
    inset 0 1px 0 #ffffff35,
    0 6px 16px #12143708;
}
@media (prefers-reduced-motion: no-preference) {
  .peer-forward-enter-active,
  .peer-forward-leave-active,
  .peer-back-enter-active,
  .peer-back-leave-active {
    transition:
      transform 300ms cubic-bezier(0.27, 0.73, 0.19, 1),
      opacity 220ms ease;
  }
  .peer-forward-leave-active,
  .peer-back-leave-active {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .peer-forward-enter-from,
  .peer-back-leave-to {
    transform: translateX(26%);
    opacity: 0;
  }
  .peer-forward-leave-to,
  .peer-back-enter-from {
    transform: translateX(-26%);
    opacity: 0;
  }
}
</style>
