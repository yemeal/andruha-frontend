<script setup lang="ts">
import { computed } from "vue";
import type { PresenceActivity } from "../messaging/presence";
import { presenceText, presenceTitle } from "../ui/presence";

const props = defineProps<{
  activity?: PresenceActivity;
  now: number;
  pending?: boolean;
}>();
const label = computed(() => presenceText(props.activity, props.now));
</script>

<template>
  <span class="presence-slot">
    <Transition name="presence-change">
      <span
        v-if="label"
        :key="label"
        class="presence-label"
        :data-online="activity?.online ? '' : undefined"
        :title="presenceTitle(activity)"
        >{{ label }}</span
      >
      <span
        v-else-if="pending"
        class="ui-skeleton presence-skeleton"
        aria-hidden="true"
      />
    </Transition>
  </span>
</template>

<style scoped>
.presence-slot {
  display: inline-grid;
  max-inline-size: 100%;
  vertical-align: middle;
}
.presence-slot > span {
  grid-area: 1 / 1;
  align-self: center;
  min-width: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .presence-change-enter-active,
  .presence-change-leave-active {
    transition: opacity var(--chat-motion-history) ease-in-out;
  }
  .presence-change-enter-from,
  .presence-change-leave-to {
    opacity: 0;
  }
}
</style>
