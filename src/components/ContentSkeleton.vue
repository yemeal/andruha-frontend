<script setup lang="ts">
defineProps<{
  kind: "media" | "file" | "link" | "search" | "mention" | "readers";
  label: string;
  count: number;
}>();
</script>

<template>
  <div
    class="content-skeleton ui-pending"
    :data-kind="kind"
    role="status"
    :aria-label="label"
  >
    <template v-if="kind === 'media'">
      <span
        v-for="i in count"
        :key="i"
        class="ui-skeleton skeleton-tile"
        aria-hidden="true"
      />
    </template>
    <template v-else>
      <div v-for="i in count" :key="i" class="skeleton-item" aria-hidden="true">
        <span
          v-if="kind !== 'search'"
          class="ui-skeleton"
          :class="
            kind === 'readers' || kind === 'mention'
              ? 'avatar-skeleton'
              : 'skeleton-mark'
          "
        />
        <div class="loading-copy">
          <span class="ui-skeleton name-skeleton" />
          <span
            v-if="kind !== 'readers'"
            class="ui-skeleton preview-skeleton"
          />
        </div>
        <span
          v-if="kind === 'file' || kind === 'link'"
          class="ui-skeleton skeleton-action"
        />
      </div>
      <div v-if="kind === 'mention'" class="skeleton-bio" aria-hidden="true">
        <span class="ui-skeleton" />
        <span class="ui-skeleton preview-skeleton" />
      </div>
    </template>
  </div>
</template>
