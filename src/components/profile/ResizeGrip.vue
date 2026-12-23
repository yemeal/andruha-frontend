<script setup lang="ts">
import { ref } from "vue";

const props = defineProps<{
  right?: boolean;
  width: number;
  min: number;
  max: number;
}>();
const emit = defineEmits<{
  width: [width: number | null];
  dragging: [active: boolean];
}>();
const drag = ref<{ id: number; x: number; width: number }>();
function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch")
    return;
  event.preventDefault();
  const element = event.currentTarget as HTMLElement;
  element.setPointerCapture(event.pointerId);
  drag.value = { id: event.pointerId, x: event.clientX, width: props.width };
  emit("dragging", true);
}
function move(event: PointerEvent) {
  if (drag.value?.id !== event.pointerId) return;
  emit(
    "width",
    drag.value.width + (props.right ? -1 : 1) * (event.clientX - drag.value.x),
  );
}
function finish() {
  if (!drag.value) return;
  drag.value = undefined;
  emit("dragging", false);
}
</script>
<template>
  <div
    role="separator"
    :aria-label="right ? 'ширина профиля собеседника' : 'ширина боковой панели'"
    aria-orientation="vertical"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="width"
    tabindex="0"
    class="resize-grip"
    :class="{ 'peer-grip': right, 'is-dragging': !!drag }"
    @pointerdown="start"
    @pointermove="move"
    @pointerup="finish"
    @pointercancel="finish"
    @lostpointercapture="finish"
    @keydown.left.prevent="emit('width', width - (right ? -24 : 24))"
    @keydown.right.prevent="emit('width', width + (right ? -24 : 24))"
    @keydown.home.prevent="emit('width', min)"
    @keydown.end.prevent="emit('width', max)"
    @dblclick="emit('width', null)"
  />
</template>
