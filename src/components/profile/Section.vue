<script setup lang="ts">
import { onBeforeUnmount, onBeforeUpdate, onUpdated, ref } from "vue";
import { animateContentHeight } from "../../ui/motion";

const props = withDefaults(
  defineProps<{ animateHeight?: boolean; surface?: boolean }>(),
  { surface: true },
);
const section = ref<HTMLElement>();
let previousHeight = 0;
let resize: Animation | undefined;

onBeforeUpdate(() => {
  if (!props.animateHeight || !section.value) return;
  previousHeight = section.value.offsetHeight;
  resize?.cancel();
  if (!props.surface) section.value.style.removeProperty("overflow");
});

onUpdated(() => {
  const element = section.value;
  if (props.animateHeight && element) {
    resize = animateContentHeight(element, previousHeight);
    if (resize && !props.surface) {
      const motion = resize;
      element.style.overflow = "clip";
      motion.onfinish = () => {
        if (resize === motion) element.style.removeProperty("overflow");
      };
    }
  }
  previousHeight = 0;
});

onBeforeUnmount(() => resize?.cancel());
</script>

<template>
  <section ref="section" :class="{ 'pane-section': surface }"><slot /></section>
</template>
