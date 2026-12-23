<script setup>
import { computed, onMounted, ref, watch } from "vue";
const props = defineProps({ label: String, modelValue: Number, items: Array });
const emit = defineEmits(["update:modelValue"]);
const track = ref();
const selected = computed(() =>
  Math.max(
    0,
    props.items.findIndex((i) => i.value === props.modelValue),
  ),
);
function step() {
  return track.value.children[0].offsetHeight;
}
function align() {
  if (!track.value) return;
  const delta = track.value.scrollTop / step() - selected.value;
  if (Math.abs(delta) > 0.51) track.value.scrollTop = step() * selected.value;
}
onMounted(align);
watch([selected, () => props.items.length], align, { flush: "post" });
let remainder = 0,
  lastWheel = -Infinity;
function wheel(e) {
  if (!e.deltaY || e.ctrlKey) return;
  const direction = Math.sign(e.deltaY);
  if (e.timeStamp - lastWheel > 160 || Math.sign(remainder) !== direction)
    remainder = 0;
  lastWheel = e.timeStamp;
  remainder += e.deltaY;
  if (e.deltaMode !== 0 || Math.abs(remainder) >= 24) {
    choose(selected.value + direction);
    remainder = 0;
  }
}
function scroll() {
  const item = props.items[Math.round(track.value.scrollTop / step())];
  if (item && item.value !== props.modelValue)
    emit("update:modelValue", item.value);
}
function choose(index) {
  const n = Math.max(0, Math.min(index, props.items.length - 1));
  track.value.scrollTop = n * step();
  emit("update:modelValue", props.items[n].value);
}
let keys = "",
  last = 0;
function type(e) {
  if (!/^\d$/.test(e.key)) return;
  if (Date.now() - last > 1000) keys = "";
  last = Date.now();
  keys = (keys + e.key).slice(-4);
  const index = props.items.findIndex((o) => o.value === Number(keys));
  if (index >= 0) choose(index);
}
</script>
<template>
  <div class="wheel">
    <span class="wheel-label">{{ label }}</span>
    <div
      class="track"
      role="listbox"
      tabindex="0"
      :aria-label="label"
      ref="track"
      :aria-activedescendant="'date-' + label + selected"
      @wheel.prevent.stop="wheel"
      @scroll.passive="scroll"
      @keydown="type"
      @keydown.up.prevent="choose(selected - 1)"
      @keydown.down.prevent="choose(selected + 1)"
      @keydown.page-up.prevent="choose(selected - 10)"
      @keydown.page-down.prevent="choose(selected + 10)"
      @keydown.home.prevent="choose(0)"
      @keydown.end.prevent="choose(items.length - 1)"
    >
      <div
        v-for="(item, i) in items"
        :key="item.value"
        :id="'date-' + label + i"
        role="option"
        :aria-selected="selected === i"
        :aria-label="item.value === 0 ? 'без года' : item.label"
        @click="choose(i)"
      >
        {{ item.label }}
      </div>
    </div>
  </div>
</template>
