<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { keepFieldCaret } from "./ui/field-tab";

onMounted(() => document.addEventListener("keydown", keepFieldCaret, true));
onUnmounted(() =>
  document.removeEventListener("keydown", keepFieldCaret, true),
);
</script>

<template>
  <div v-if="!$route.matched.length" role="status" class="opening-app">
    открываем…
  </div>
  <RouterView v-else />
</template>

<style scoped>
.opening-app {
  display: grid;
  min-height: 100dvh;
  place-items: center;
  font:
    16px system-ui,
    sans-serif;
  color: var(--muted);
}
</style>
