<script setup lang="ts" generic="Value extends string">
import { computed, ref, useId } from "vue";

const props = defineProps<{
  modelValue: Value;
  options: readonly { value: Value; label: string }[];
  label: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: Value, control: HTMLInputElement];
}>();
const name = useId();
const pointerFocus = ref(false);
const activeIndex = computed(() =>
  props.options.findIndex((option) => option.value === props.modelValue),
);

function select(value: Value, event: Event) {
  if (event.currentTarget instanceof HTMLInputElement)
    emit("update:modelValue", value, event.currentTarget);
}
function clearPointerFocus(event: FocusEvent) {
  const control = event.currentTarget as HTMLElement;
  if (
    !(event.relatedTarget instanceof Node) ||
    !control.contains(event.relatedTarget)
  )
    pointerFocus.value = false;
}
</script>

<template>
  <div
    class="segmented-control"
    role="radiogroup"
    :aria-label="label"
    :data-pointer-focus="pointerFocus ? '' : undefined"
    :style="{
      '--segment-count': options.length,
      '--segment-index': activeIndex,
    }"
    @pointerdown="pointerFocus = true"
    @keydown="pointerFocus = false"
    @focusout="clearPointerFocus"
  >
    <span
      v-if="activeIndex >= 0"
      class="segmented-selection chat-glass"
      aria-hidden="true"
    />
    <label
      v-for="option in options"
      :key="option.value"
      class="segmented-option"
    >
      <input
        type="radio"
        :name="name"
        :value="option.value"
        :checked="modelValue === option.value"
        :disabled="disabled"
        @change="select(option.value, $event)"
      />
      <span>{{ option.label }}</span>
    </label>
  </div>
</template>

<style scoped>
.segmented-control {
  --segment-inset: 4px;
  --segment-radius: var(--chat-island-radius);
  position: relative;
  isolation: isolate;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  padding: var(--segment-inset);
  border-radius: calc(var(--segment-radius) + var(--segment-inset));
  background: var(--chat-field);
}
.segmented-selection {
  position: absolute;
  z-index: -1;
  inset-block: var(--segment-inset);
  inset-inline-start: var(--segment-inset);
  inline-size: calc((100% - 2 * var(--segment-inset)) / var(--segment-count));
  border-radius: var(--segment-radius);
  transform: translateX(calc(var(--segment-index) * 100%));
  transition: transform var(--chat-motion-control) var(--chat-motion-spring);
  pointer-events: none;
}
.segmented-control:dir(rtl) .segmented-selection {
  transform: translateX(calc(var(--segment-index) * -100%));
}
.segmented-option {
  position: relative;
  display: grid;
  place-items: center;
  min-block-size: var(--segment-hit-size, 44px);
  min-inline-size: 0;
  padding: 4px;
  border-radius: var(--segment-radius);
  color: var(--muted);
  font-size: var(--segment-font-size, 14px);
  font-weight: 600;
  text-align: center;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: color var(--chat-motion-fast) ease-out;
}
.segmented-option:has(input:checked) {
  color: var(--ink);
}
.segmented-option:has(input:disabled) {
  cursor: not-allowed;
  opacity: 0.6;
}
.segmented-control:not([data-pointer-focus])
  .segmented-option:has(input:focus-visible) {
  outline: 2px solid var(--violet-dark);
  outline-offset: -2px;
}
.segmented-option input {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  margin: 0;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
  opacity: 0;
  cursor: inherit;
}
@media (hover: hover) and (pointer: fine) {
  .segmented-option:hover {
    color: var(--ink);
  }
}
@media (pointer: coarse) {
  .segmented-selection {
    background: var(--chat-surface);
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
</style>
