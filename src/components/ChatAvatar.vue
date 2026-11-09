<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Bookmark } from "@lucide/vue";

const props = defineProps<{
  name: string;
  identity: string;
  src?: string;
  kind?: "group" | "saved";
}>();
const failed = ref(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
const colors = ["iris", "mint", "apricot", "rose", "sky", "lilac"] as const;
const tone = computed(() => {
  let hash = 0;
  for (const char of props.identity)
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return colors[hash % colors.length];
});
const initials = computed(() => {
  const words = props.name.replace(/^@/, "").trim().split(/\s+/u);
  return (
    (Array.from(words[0])[0] ?? "?") +
    (words.length > 1 ? (Array.from(words.at(-1)!)[0] ?? "") : "")
  );
});
</script>

<template>
  <span :class="['chat-avatar', 'tone-' + tone, kind]" aria-hidden="true">
    <img v-if="src && !failed" :src="src" alt="" @error="failed = true" />
    <Bookmark v-else-if="kind === 'saved'" :size="20" />
    <span v-else>{{ initials }}</span>
  </span>
</template>

<style scoped>
.chat-avatar {
  --avatar-size: 44px;
  width: var(--avatar-size);
  height: var(--avatar-size);
  font-size: calc(var(--avatar-size) * 0.37);
  border-radius: 50%;
  flex: none;
  display: inline-grid;
  place-items: center;
  overflow: hidden;
  font-weight: 600;
  text-transform: lowercase;
  line-height: 1;
  letter-spacing: -0.045em;
}
.chat-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.tone-iris {
  color: #45479a;
  background: #e2e1ff;
}
.tone-mint {
  color: #286650;
  background: #d6eee1;
}
.tone-apricot {
  color: #914b2d;
  background: #f9deca;
}
.tone-rose {
  color: #873e60;
  background: #f5dce6;
}
.tone-sky {
  color: #355e86;
  background: #d9e9f7;
}
.tone-lilac {
  color: #714489;
  background: #eadcf3;
}
.group,
.saved {
  background: var(--violet-surface);
  color: white;
}
.group {
  border-radius: 31%;
}
</style>
