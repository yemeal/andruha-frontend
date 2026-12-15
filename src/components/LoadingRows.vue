<script setup lang="ts">
defineProps<{ label: string; count?: number }>();
</script>

<template>
  <div role="status" class="loading-rows">
    <span class="sr-only">{{ label }}</span>
    <div
      v-for="i in count ?? 1"
      :key="i"
      class="loading-row"
      aria-hidden="true"
    >
      <span class="ui-skeleton avatar-skeleton" />
      <span class="loading-copy">
        <span class="ui-skeleton name-skeleton" />
        <span class="ui-skeleton preview-skeleton" />
      </span>
    </div>
  </div>
</template>
