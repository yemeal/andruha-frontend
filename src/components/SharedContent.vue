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
import { ArrowUpRight, Files, Images, Link2 } from "@lucide/vue";
import { ApiError } from "../api";
import type {
  SharedItem,
  SharedKind,
  MessageSnapshot,
} from "../messaging/http";
import type { createMessagingSession } from "../messaging/session";
import { messageItems, webAddress } from "../messaging/links";
import SharedTile from "./SharedTile.vue";
import MessageAttachment from "./MessageAttachment.vue";
import SegmentedControl from "./SegmentedControl.vue";

const props = defineProps<{
  dialogId: string;
  messaging: ReturnType<typeof createMessagingSession>;
  viewport?: HTMLElement;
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
const selected = ref<SharedKind>("media");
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
const current = computed(() => pages[selected.value]);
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
  cancel();
  unsubscribe();
});

async function fetchPage() {
  const page = current.value;
  if (page.busy || (page.loaded && !page.cursor)) return;
  const controller = new AbortController();
  request = controller;
  page.busy = true;
  page.error = "";
  try {
    const result = await props.messaging.sharedPage(
      props.dialogId,
      selected.value,
      page.cursor,
      controller.signal,
    );
    if (controller.signal.aborted) return;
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
    if (controller.signal.aborted) return;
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
watch(
  selected,
  () => {
    cancel();
    if (props.viewport && menu.value) {
      const top =
        menu.value.parentElement!.getBoundingClientRect().top -
        props.viewport.getBoundingClientRect().top;
      if (top < 0) props.viewport.scrollTop += top;
    }
    if (!current.value.loaded) void fetchPage();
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
const pitch = computed(() =>
  columns.value === 3
    ? (width.value + 3) / 3
    : selected.value === "file"
      ? 70
      : 78,
);
const virtualizer = useVirtualizer(
  computed(() => ({
    count: settled.value
      ? Math.ceil(current.value.items.length / columns.value)
      : 0,
    getScrollElement: () => props.viewport ?? null,
    estimateSize: () => pitch.value,
    scrollMargin: margin.value,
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
</script>
<template>
  <section class="shared-content" aria-label="материалы чата">
    <div ref="menu" class="shared-menu">
      <SegmentedControl
        v-model="selected"
        :options="tabs"
        label="материалы чата"
      />
    </div>
    <div
      ref="grid"
      :class="['shared-grid', selected]"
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
          />
          <MessageAttachment
            v-else-if="item.objectId"
            :dialog-id="dialogId"
            :message-id="item.messageId"
            :attachment="item.attachment ?? undefined"
            :object-id="item.objectId"
            :read="messaging.sharedReader(item)"
          />
          <a
            v-else-if="item.url"
            class="shared-link"
            :href="item.url"
            target="_blank"
            rel="noopener noreferrer"
            tabindex="-1"
          >
            <span class="link-mark"
              ><Link2 :size="21" aria-hidden="true"
            /></span>
            <span class="link-info"
              ><strong>{{ webAddress(item.url)?.hostname }}</strong
              ><span dir="ltr">{{ item.url }}</span
              ><time :datetime="item.sentAt">{{
                date.format(new Date(item.sentAt))
              }}</time></span
            >
            <ArrowUpRight :size="16" aria-hidden="true" />
          </a>
        </template>
      </div>
    </div>
    <div v-if="current.busy || !settled" class="shared-status" role="status">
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
        tabindex="-1"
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
    <div v-else-if="!current.items.length" class="shared-status" role="status">
      <component :is="tab.icon" :size="26" aria-hidden="true" />{{ tab.empty }}
    </div>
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
</style>
