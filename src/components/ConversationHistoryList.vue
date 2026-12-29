<script setup lang="ts">
import {
  defaultRangeExtractor,
  elementScroll,
  measureElement,
  useVirtualizer,
} from "@tanstack/vue-virtual";
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  TransitionGroup,
  watch,
  type ObjectDirective,
} from "vue";
import type { HistoryMessage } from "../messaging/presentation";

const OVERSCAN = 4;
const MESSAGE_GROUP_INTERVAL = 5 * 60 * 1000;
const dateFormat = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
});

const props = defineProps<{
  messages: readonly HistoryMessage[];
  viewport: HTMLElement | null;
  virtual: boolean;
  group: boolean;
  contextId?: string;
  menuMessageId?: string;
}>();
const emit = defineEmits<{ rendered: [] }>();
defineSlots<{
  default(props: {
    message: HistoryMessage;
    time: string | undefined;
    startsRun: boolean;
    endsRun: boolean;
  }): unknown;
}>();

const list = ref<HTMLElement>();
const listStart = ref(0);
// При раскрытии профиля ширина меняется каждый кадр. Параметры виртуального
// списка зависят только от числа символов, помещающихся в строке.
const estimatedLineLength = ref(0);
function lineLength(width: number) {
  return Math.max(16, Math.floor((Math.min(450, width * 0.83) - 30) / 7));
}
const focused = ref<string>();
const requested = ref<string>();
let releaseFrame: number | undefined;
const dates = new Map<
  string,
  { day: string; time: string; timestamp: number }
>();

const indexes = computed(
  () => new Map(props.messages.map((message, index) => [message.key, index])),
);
const itemKey = computed(() => {
  const messages = props.messages;
  return (index: number) => messages[index].key;
});
const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(
  computed(() => {
    const messages = props.messages;
    const charactersPerLine =
      estimatedLineLength.value ||
      lineLength(props.viewport?.clientWidth ?? 320);
    const keys = [
      focused.value,
      requested.value,
      props.menuMessageId
        ? messages.find((message) => message.id === props.menuMessageId)?.key
        : undefined,
    ];
    const pinned = keys.flatMap((key) => {
      const index = key === undefined ? undefined : indexes.value.get(key);
      return index === undefined ? [] : [index];
    });
    return {
      enabled: props.virtual,
      count: messages.length,
      getScrollElement: () => props.viewport,
      initialOffset: () => props.viewport?.scrollTop ?? 0,
      getItemKey: itemKey.value,
      estimateSize: (index: number) => {
        const { message, day, startsRun, endsRun } = renderEntry(index);
        // До первого замера учитываем время и отметки в последней строке текста.
        const edited = message.confirmed?.isEdited;
        const timeChars = endsRun || message.mine || edited ? 6 : 0;
        const metaChars = timeChars + (message.mine ? 3 : 0) + (edited ? 9 : 0);
        const paragraphs = message.text.split("\n");
        const lines = paragraphs.reduce((total, text, i) => {
          const length =
            text.length + (i === paragraphs.length - 1 ? metaChars : 0);
          return total + Math.max(1, Math.ceil(length / charactersPerLine));
        }, 0);
        const authorHeight = props.group && !message.mine && startsRun ? 21 : 0;
        const dateHeight = day ? 36 : 0;
        const gap = index === messages.length - 1 ? 0 : endsRun ? 11 : 4;
        return 20 + 21 * lines + authorHeight + dateHeight + gap;
      },
      measureElement: (element, entry, instance) =>
        entry?.borderBoxSize?.[0]?.blockSize ??
        measureElement(element, entry, instance),
      scrollMargin: listStart.value,
      scrollToFn: (offset, options, instance) => {
        // Поправка скролла может прийти до обновления высоты списка во Vue.
        // Новый предел прокрутки нужен браузеру уже в момент записи.
        const viewport = instance.scrollElement;
        if (
          list.value &&
          viewport &&
          offset + (options.adjustments ?? 0) >
            viewport.scrollHeight - viewport.clientHeight
        ) {
          list.value.style.blockSize = instance.getTotalSize() + "px";
        }
        elementScroll(offset, options, instance);
      },
      overscan: OVERSCAN,
      useScrollendEvent: true,
      anchorTo: "end" as const,
      followOnAppend: !props.contextId,
      scrollEndThreshold: 2,
      rangeExtractor: (range: Parameters<typeof defaultRangeExtractor>[0]) => {
        const visible = defaultRangeExtractor(range);
        if (!pinned.length) return visible;
        return [...new Set([...visible, ...pinned])].sort((a, b) => a - b);
      },
    };
  }),
);

function displayDate(sentAt?: string) {
  if (!sentAt) return undefined;
  let date = dates.get(sentAt);
  if (!date) {
    const timestamp = new Date(sentAt);
    date = {
      day: dateFormat.format(timestamp),
      time: timeFormat.format(timestamp),
      timestamp: timestamp.getTime(),
    };
    dates.set(sentAt, date);
  }
  return date;
}

function sameRun(first?: HistoryMessage, second?: HistoryMessage) {
  if (!first?.senderId || first.senderId !== second?.senderId) return false;
  if (first.pending?.problem || second.pending?.problem) return false;
  const firstDate = displayDate(first.sentAt);
  const secondDate = displayDate(second.sentAt);
  return (
    !!firstDate &&
    !!secondDate &&
    firstDate.day === secondDate.day &&
    Math.abs(firstDate.timestamp - secondDate.timestamp) <=
      MESSAGE_GROUP_INTERVAL
  );
}

function renderEntry(index: number, offset?: number) {
  const message = props.messages[index];
  const date = displayDate(message.sentAt);
  const previous = props.messages[index - 1];
  return {
    index,
    message,
    offset,
    day:
      date?.day === displayDate(previous?.sentAt)?.day ? undefined : date?.day,
    time: date?.time,
    startsRun: !sameRun(previous, message),
    endsRun: !sameRun(message, props.messages[index + 1]),
  };
}

const virtualItems = computed(() => virtualizer.value.getVirtualItems());
const virtualSize = computed(() => virtualizer.value.getTotalSize());
const entries = computed(() =>
  props.virtual
    ? virtualItems.value.map((item) =>
        renderEntry(item.index, item.start - listStart.value),
      )
    : props.messages.map((_, index) => renderEntry(index)),
);

// Директива подключает ResizeObserver после вставки всей порции в DOM.
// Переиспользованные строки уже наблюдаются и не требуют повторного замера.
let cleanupQueued = false;
const vMeasureRow: ObjectDirective<HTMLElement> = {
  mounted(element) {
    if (props.virtual) virtualizer.value.measureElement(element);
  },
  unmounted() {
    if (!props.virtual || cleanupQueued) return;
    cleanupQueued = true;
    queueMicrotask(() => {
      cleanupQueued = false;
      virtualizer.value.measureElement(null);
    });
  },
};

function updateGeometry() {
  if (!props.virtual || !list.value || !props.viewport) return;
  const viewport = props.viewport;
  listStart.value = Math.max(
    0,
    list.value.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      viewport.scrollTop,
  );
  estimatedLineLength.value = lineLength(list.value.clientWidth);
}

const resize = new ResizeObserver(updateGeometry);
watch(
  [list, () => props.viewport, () => props.virtual],
  ([element, viewport, enabled]) => {
    resize.disconnect();
    if (enabled && element && viewport) {
      resize.observe(element);
      if (element.previousElementSibling)
        resize.observe(element.previousElementSibling);
      resize.observe(viewport);
      updateGeometry();
    }
  },
  { flush: "post" },
);
watch([() => props.contextId, () => props.messages.length], updateGeometry, {
  flush: "post",
});
watch(entries, () => emit("rendered"), { flush: "post" });

function trackFocus(event: FocusEvent) {
  const target = event.type === "focusout" ? event.relatedTarget : event.target;
  focused.value =
    target instanceof Element && list.value?.contains(target)
      ? target.closest<HTMLElement>("[data-history-entry]")?.dataset
          .historyEntry
      : undefined;
}

async function mountMessage(messageId: string) {
  if (!props.virtual) return;
  const message = props.messages.find((item) => item.id === messageId);
  if (!message) return;
  requested.value = message.key;
  await nextTick();
  if (releaseFrame !== undefined) window.cancelAnimationFrame(releaseFrame);
  releaseFrame = window.requestAnimationFrame(() => {
    releaseFrame = undefined;
    requested.value = undefined;
  });
}

function scrollToEnd(smooth: boolean) {
  if (!props.viewport || virtualizer.value.scrollElement !== props.viewport)
    return false;
  virtualizer.value.scrollToEnd({ behavior: smooth ? "smooth" : "instant" });
  return true;
}

defineExpose({ list, mountMessage, scrollToEnd });

onUnmounted(() => {
  resize.disconnect();
  if (releaseFrame !== undefined) window.cancelAnimationFrame(releaseFrame);
});
</script>

<template>
  <div
    v-if="messages.length"
    ref="list"
    class="history-list"
    :class="{ 'history-list-virtual': virtual }"
    :style="virtual ? { blockSize: virtualSize + 'px' } : undefined"
    @focusin="trackFocus"
    @focusout="trackFocus"
  >
    <component
      :is="virtual ? 'div' : TransitionGroup"
      :key="contextId"
      v-bind="virtual ? {} : { name: 'message-remove' }"
    >
      <div
        v-for="entry in entries"
        :key="entry.message.key"
        v-measure-row
        class="history-entry"
        :class="{
          'history-entry-continues': !entry.endsRun,
          'history-entry-last': entry.index === messages.length - 1,
        }"
        :data-index="entry.index"
        :data-confirmed="entry.message.confirmed ? '' : undefined"
        :data-history-entry="entry.message.key"
        :style="
          entry.offset === undefined
            ? undefined
            : { transform: 'translateY(' + entry.offset + 'px)' }
        "
      >
        <time
          v-if="entry.day"
          class="history-date"
          :datetime="entry.message.sentAt"
          >{{ entry.day }}</time
        >
        <slot
          :message="entry.message"
          :time="entry.time"
          :starts-run="entry.startsRun"
          :ends-run="entry.endsRun"
        />
      </div>
    </component>
  </div>
</template>
