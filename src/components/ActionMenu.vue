<script lang="ts">
import type { Component } from "vue";

export type ActionMenuItem = {
  id: string;
  label: string;
  icon?: Component;
  disabled?: boolean;
  danger?: boolean;
  select: () => void;
};
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from "vue";

const props = withDefaults(
  defineProps<{
    id?: string;
    items: readonly ActionMenuItem[];
    label: string;
    popover?: "auto" | "manual";
  }>(),
  { popover: "auto" },
);

const emit = defineEmits<{
  dismiss: [];
}>();

const root = ref<HTMLElement>();
const fallbackId = useId();
const menuId = computed(() => props.id ?? fallbackId);
const renderedItems = shallowRef<readonly ActionMenuItem[]>(props.items);
let closing = false;
let closeTimer: number | undefined;
let closeRun = 0;
let stopClose: (() => void) | undefined;

watch(
  () => props.items,
  (items) => {
    if (!closing) renderedItems.value = items;
  },
  { flush: "sync" },
);

function menuButtons() {
  return Array.from(
    root.value?.querySelectorAll<HTMLButtonElement>(
      "[role='menuitem']:not(:disabled)",
    ) ?? [],
  );
}

function clearClose() {
  window.clearTimeout(closeTimer);
  closeTimer = undefined;
  stopClose?.();
  stopClose = undefined;
}

function cancelClose() {
  closeRun++;
  closing = false;
  clearClose();
  root.value?.classList.remove("is-closing");
}

function finishClose(run: number) {
  if (run !== closeRun) return;
  const element = root.value;
  closing = false;
  clearClose();
  element?.classList.remove("is-closing");
  if (element?.matches(":popover-open")) element.hidePopover();
}

function show() {
  const element = root.value;
  if (!element) return;
  if (closing) cancelClose();
  renderedItems.value = props.items;
  if (!element.matches(":popover-open")) element.showPopover();
}

function hide() {
  const element = root.value;
  if (!element || closing || !element.matches(":popover-open")) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    element.hidePopover();
    return;
  }
  closing = true;
  const run = ++closeRun;
  const onEnd = (event: AnimationEvent) => {
    if (event.target !== element || event.animationName !== "chat-content-out")
      return;
    finishClose(run);
  };
  stopClose = () => element.removeEventListener("animationend", onEnd);
  element.addEventListener("animationend", onEnd);
  element.classList.remove("is-closing");
  void element.offsetWidth;
  element.classList.add("is-closing");
  closeTimer = window.setTimeout(() => finishClose(run), 300);
}

function onKeydown(event: KeyboardEvent) {
  if (closing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    hide();
    emit("dismiss");
    return;
  }
  const buttons = menuButtons();
  if (!buttons.length) return;
  const current = buttons.findIndex(
    (button) => button === document.activeElement,
  );
  const last = buttons.length - 1;
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = current < 0 || current === last ? 0 : current + 1;
      break;
    case "ArrowUp":
      next = current <= 0 ? last : current - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    default:
      return;
  }
  event.preventDefault();
  buttons[next]?.focus({ preventScroll: true });
}

onBeforeUnmount(cancelClose);

defineExpose({
  element: root,
  show,
  hide,
  isOpen: () => !closing && (root.value?.matches(":popover-open") ?? false),
  focusFirst: () => menuButtons()[0]?.focus({ preventScroll: true }),
});
</script>

<template>
  <div
    :id="menuId"
    ref="root"
    class="action-menu chat-glass"
    :popover="popover"
    role="menu"
    :aria-label="label"
    @keydown="onKeydown"
  >
    <button
      v-for="item in renderedItems"
      :key="item.id"
      type="button"
      role="menuitem"
      tabindex="-1"
      class="action-menu-item"
      :class="{ 'delete-action': item.danger }"
      :disabled="item.disabled"
      @click="item.select()"
    >
      <component
        :is="item.icon"
        v-if="item.icon"
        :size="18"
        aria-hidden="true"
      />
      {{ item.label }}
    </button>
    <slot />
  </div>
</template>
