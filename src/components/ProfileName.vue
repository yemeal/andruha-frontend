<script setup lang="ts">
import { BadgeCheck } from "@lucide/vue";
defineProps<{ name: string; verified?: boolean }>();
</script>
<template>
  <span class="profile-name"
    ><span>{{ name }}</span
    ><BadgeCheck
      v-if="verified"
      class="verified"
      :size="17"
      role="img"
      aria-label="подтверждённый профиль"
      ><title>подтверждённый профиль</title></BadgeCheck
    ></span
  >
</template>
<style scoped>
.profile-name {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}
.profile-name > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.verified {
  flex: none;
  color: white;
  fill: var(--violet-surface);
  stroke-width: 2;
}
</style>
