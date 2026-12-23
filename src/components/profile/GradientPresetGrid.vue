<script setup lang="ts">
import { Check } from "@lucide/vue";
import type { GradientBackground } from "../../api";
import { backgroundCss } from "./background.ts";
import { sameGradient } from "./gradientPalette";

defineProps<{
  options: readonly { name: string; value: GradientBackground }[];
  modelValue: GradientBackground;
  label: string;
  loading?: boolean;
}>();
const emit = defineEmits<{ select: [value: GradientBackground] }>();
</script>

<template>
  <div
    class="gradient-presets"
    role="group"
    :aria-label="label"
    :aria-busy="loading"
  >
    <template v-if="loading">
      <span
        v-for="index in 6"
        :key="index"
        class="ui-skeleton gradient-preset-skeleton"
        aria-hidden="true"
      />
    </template>
    <template v-else>
      <button
        v-for="preset in options"
        :key="preset.name"
        class="gradient-preset"
        type="button"
        :aria-label="preset.name"
        :title="preset.name"
        :aria-pressed="sameGradient(modelValue, preset.value)"
        @click="emit('select', preset.value)"
      >
        <span
          class="gradient-tile"
          :style="{ background: backgroundCss(preset.value) }"
        />
        <span
          v-if="sameGradient(modelValue, preset.value)"
          class="choice-check gradient-mark"
          ><Check
        /></span>
      </button>
    </template>
  </div>
</template>
