<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/vue-virtual";
import type { Chat } from "../messaging/chatList";
import type { ProfileAvatarReader } from "../messaging/profileAvatars";
import ChatListItem from "./ChatListItem.vue";

const props = defineProps<{
  viewport?: HTMLElement;
  chats: readonly Chat[];
  activeId?: string | null;
  isMobile?: boolean;
  search: string;
  trackPresence?: boolean;
  online?: ReadonlySet<string>;
  typing?: ReadonlyMap<string, readonly string[]>;
  readProfileAvatar?: ProfileAvatarReader;
  readGroupAvatar?: (id: string, signal: AbortSignal) => Promise<Blob>;
}>();
const emit = defineEmits<{
  visible: [ids: string[]];
  select: [id: string, event: MouseEvent];
  hold: [event: PointerEvent, chat: Chat];
  move: [event: PointerEvent];
  cancel: [];
  menu: [event: MouseEvent, chat: Chat];
}>();
const virtual = computed(() => props.chats.length > 60);
const rowSize = ref(74);
const focused = ref<string>();
const requested = ref<string>();
const body = ref<HTMLElement>();
watch(
  [() => props.viewport, virtual],
  ([viewport, enabled], _, cleanup) => {
    if (!viewport || !enabled) return;
    const measure = () => {
      const css = getComputedStyle(viewport);
      rowSize.value =
        (parseFloat(css.getPropertyValue("--chat-row-height")) || 74) +
        (parseFloat(css.getPropertyValue("--chat-row-gap")) || 0);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(viewport);
    const wide = matchMedia("(min-width: 1100px)");
    wide.addEventListener("change", measure);
    cleanup(() => {
      resize.disconnect();
      wide.removeEventListener("change", measure);
    });
  },
  { immediate: true, flush: "post" },
);
const itemKey = computed(() => {
  const chats = props.chats;
  return (index: number) => chats[index].id;
});
const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(
  computed(() => {
    const chats = props.chats;
    const viewport = props.viewport;
    const size = rowSize.value;
    const pinned = [focused.value, requested.value].flatMap((id) => {
      if (!id) return [];
      const index = chats.findIndex((c) => c.id === id);
      return index < 0 ? [] : [index];
    });
    return {
      enabled: virtual.value && !!viewport,
      count: chats.length,
      getScrollElement: () => viewport ?? null,
      getItemKey: itemKey.value,
      estimateSize: () => size,
      overscan: 6,
      rangeExtractor: (range: Parameters<typeof defaultRangeExtractor>[0]) => {
        const visible = defaultRangeExtractor(range);
        return pinned.length
          ? [...new Set([...visible, ...pinned])].sort((a, b) => a - b)
          : visible;
      },
    };
  }),
);
watch(rowSize, () => virtualizer.value.measure());
const rows = computed(() =>
  virtual.value
    ? virtualizer.value.getVirtualItems().map(({ index, start }) => ({
        chat: props.chats[index],
        top: start + "px",
      }))
    : props.chats.map((chat) => ({ chat, top: undefined })),
);
const height = computed(() =>
  virtual.value ? virtualizer.value.getTotalSize() + "px" : undefined,
);

function trackFocus(event: FocusEvent) {
  const target = event.type === "focusout" ? event.relatedTarget : event.target;
  focused.value =
    target instanceof HTMLElement && body.value?.contains(target)
      ? target.dataset.dialogId
      : undefined;
}
async function focusAt(index: number) {
  const chat = props.chats[index];
  if (!chat) return;
  requested.value = chat.id;
  await nextTick();
  body.value
    ?.querySelector<HTMLButtonElement>(
      `[data-dialog-id="${CSS.escape(chat.id)}"]`,
    )
    ?.focus();
  requested.value = undefined;
}
function onKey(event: KeyboardEvent) {
  const row = event.target;
  if (
    !(row instanceof HTMLButtonElement) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const rows = props.chats;
  const index = rows.findIndex((chat) => chat.id === row.dataset.dialogId);
  if (index < 0) return;
  const next = {
    ArrowDown: Math.min(index + 1, rows.length - 1),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: rows.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  void focusAt(next);
}

// Подписка живёт столько же, сколько видимый список. При прокрутке меняем
// только наблюдаемые элементы, не сбрасывая присутствие оставшихся в окне.
const tracking = computed(
  () => props.trackPresence && !(props.isMobile && props.activeId),
);
watch(
  [() => props.viewport, tracking],
  ([root, enabled], _, cleanup) => {
    if (!root || !enabled) return;
    const observed = new Set<HTMLElement>();
    const visible = new Set<string>();
    const report = () => emit("visible", [...visible]);
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const id = el.dataset.dialogId;
          if (
            !id ||
            !observed.has(el) ||
            visible.has(id) === entry.isIntersecting
          )
            continue;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
          changed = true;
        }
        if (changed) report();
      },
      { root },
    );
    const stop = watch(
      [rows, body],
      () => {
        const direct = new Set(
          rows.value
            .filter(({ chat }) => chat.personId)
            .map(({ chat }) => chat.id),
        );
        let changed = false;
        for (const el of observed) {
          const id = el.dataset.dialogId!;
          if (body.value?.contains(el) && direct.has(id)) continue;
          observer.unobserve(el);
          observed.delete(el);
          if (visible.delete(id)) changed = true;
        }
        if (direct.size)
          for (const el of body.value?.querySelectorAll<HTMLElement>(
            "[data-dialog-id]",
          ) ?? []) {
            if (!observed.has(el) && direct.has(el.dataset.dialogId!)) {
              observed.add(el);
              observer.observe(el);
            }
          }
        if (changed) report();
      },
      { immediate: true, flush: "post" },
    );
    cleanup(() => {
      stop();
      observer.disconnect();
      observed.clear();
      emit("visible", []);
    });
  },
  { immediate: true, flush: "post" },
);
</script>

<template>
  <div
    ref="body"
    :class="{ 'chat-window': virtual }"
    :style="{ height }"
    @keydown="onKey"
    @focusin="trackFocus"
    @focusout="trackFocus"
  >
    <TransitionGroup
      :move-class="
        !search.trim() && (!isMobile || !activeId)
          ? 'chat-item-move'
          : undefined
      "
    >
      <ChatListItem
        v-for="{ chat, top } in rows"
        :key="chat.id"
        :chat="chat"
        :style="top ? 'top:' + top : undefined"
        :active="chat.id === activeId"
        :mobile="isMobile"
        :online="!!chat.personId && online?.has(chat.personId)"
        :typing="chat.kind === 'DIRECT' && typing?.has(chat.id)"
        :read-profile-avatar="readProfileAvatar"
        :read-group-avatar="readGroupAvatar"
        @select="(id, event) => emit('select', id, event)"
        @hold="(event, item) => emit('hold', event, item)"
        @move="emit('move', $event)"
        @cancel="emit('cancel')"
        @menu="(event, item) => emit('menu', event, item)"
      />
    </TransitionGroup>
  </div>
</template>

<style scoped>
.chat-window {
  position: relative;
  overflow-anchor: none;
}
.chat-window > .chat-item {
  position: absolute;
  inset-inline-start: 0;
  margin-block-start: 0;
}
</style>
