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
  <span
    v-if="label"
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
</template>
