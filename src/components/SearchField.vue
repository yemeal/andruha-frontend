<script setup lang="ts">
import { ref } from "vue";
import { Search } from "@lucide/vue";

// У поля с внешним label атрибут id попадает на input вместе с остальными
// нативными атрибутами и обработчиками. Встроенный label задаётся через label.
defineOptions({ inheritAttrs: false });
defineProps<{ label?: string; fieldClass?: string }>();
const query = defineModel<string>({ required: true });
const input = ref<HTMLInputElement>();
defineExpose({
  focus: (options?: FocusOptions) => input.value?.focus(options),
});
</script>
<template>
  <component
    :is="label ? 'label' : 'div'"
    :class="fieldClass"
    data-ui-field="search"
  >
    <slot name="prefix"><Search :size="18" aria-hidden="true" /></slot>
    <span v-if="label" class="sr-only">{{ label }}</span>
    <input ref="input" v-bind="$attrs" v-model="query" />
    <slot />
  </component>
</template>
