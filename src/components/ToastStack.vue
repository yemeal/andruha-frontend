<script setup lang="ts">
import { CircleAlert, Info } from "@lucide/vue";
import type { Toast } from "../ui/toasts";

defineProps<{ items: readonly Toast[] }>();
const emit = defineEmits<{ dismiss: [id: number] }>();
let drag:
  | {
      id: number;
      pointer: number;
      element: HTMLElement;
      startX: number;
      startY: number;
      x: number;
      y: number;
    }
  | undefined;

function begin(event: PointerEvent, id: number) {
  if (!event.isPrimary || event.button !== 0 || drag) return;
  const element = event.currentTarget as HTMLElement;
  element.classList.add("toast-interacted");
  drag = {
    id,
    pointer: event.pointerId,
    element,
    startX: event.clientX,
    startY: event.clientY,
    x: 0,
    y: 0,
  };
  element.setPointerCapture(event.pointerId);
}
function move(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  drag.x = Math.abs(dx) >= Math.abs(dy) ? dx : 0;
  drag.y = drag.x ? 0 : Math.min(0, dy);
  const distance = Math.max(Math.abs(drag.x), -drag.y);
  const { element } = drag;
  element.classList.add("toast-dragging");
  element.style.setProperty("--toast-drag-x", `${drag.x}px`);
  element.style.setProperty("--toast-drag-y", `${drag.y}px`);
  element.style.setProperty(
    "--toast-drag-opacity",
    String(Math.max(0.35, 1 - distance / 180)),
  );
}
function end(event: PointerEvent, cancelled = false) {
  if (!drag || drag.pointer !== event.pointerId) return;
  const { id, x, y, element } = drag;
  drag = undefined;
  element.classList.remove("toast-dragging");
  if (
    !cancelled &&
    (Math.abs(x) >= Math.min(84, element.offsetWidth * 0.25) || y <= -42)
  ) {
    element.classList.add("toast-swipe-dismiss");
    element.style.setProperty(
      "--toast-dismiss-x",
      `${x ? Math.sign(x) * element.offsetWidth : 0}px`,
    );
    element.style.setProperty(
      "--toast-dismiss-y",
      `${y ? -element.offsetHeight * 1.5 : 0}px`,
    );
    emit("dismiss", id);
    return;
  }
  element.style.removeProperty("--toast-drag-x");
  element.style.removeProperty("--toast-drag-y");
  element.style.removeProperty("--toast-drag-opacity");
}
</script>

<template>
  <TransitionGroup tag="div" name="notice-stack" class="toast-stack">
    <p
      v-for="item in items"
      :key="item.id"
      class="chat-notice chat-glass"
      :class="{ 'toast-error': item.kind === 'error' }"
      :role="item.kind === 'error' ? 'alert' : 'status'"
      aria-atomic="true"
      @pointerdown="begin($event, item.id)"
      @pointermove="move"
      @pointerup="end($event)"
      @pointercancel="end($event, true)"
      @lostpointercapture="end($event, true)"
      @touchstart.stop.passive
      @touchmove.stop.passive
      @touchend.stop.passive
      @touchcancel.stop.passive
    >
      <component
        :is="item.kind === 'error' ? CircleAlert : Info"
        aria-hidden="true"
      />
      <span>{{ item.message }}</span>
    </p>
  </TransitionGroup>
</template>
