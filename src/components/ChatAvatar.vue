<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Bookmark } from "@lucide/vue";
import { avatarTone } from "../messaging/presentation";

const props = defineProps<{
  name: string;
  identity: string;
  src?: string;
  kind?: "group" | "saved";
  online?: boolean;
  avatarObjectId?: string | null;
  readGroupAvatar?: (id: string, signal: AbortSignal) => Promise<Blob>;
}>();
const surface = ref<HTMLElement>();
const avatarUrl = ref("");
const source = computed(() => avatarUrl.value || props.src);
const photo = ref<HTMLImageElement>();
const photoReady = ref(false);
watch(source, () => {
  photoReady.value = false;
});
watch(
  [surface, () => props.avatarObjectId, () => props.identity],
  ([element, objectId, id], _, cleanup) => {
    const load = props.readGroupAvatar;
    if (!element || !objectId || !load) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      try {
        const blob = await load(id, controller.signal);
        if (!controller.signal.aborted)
          avatarUrl.value = URL.createObjectURL(blob);
      } catch {
        // Initials stay visible while the group photo is unavailable.
      }
    });
    observer.observe(element);
    cleanup(() => {
      observer.disconnect();
      controller.abort();
      if (avatarUrl.value) URL.revokeObjectURL(avatarUrl.value);
      avatarUrl.value = "";
    });
  },
  { flush: "post" },
);
function updatePhotoReady(event: Event) {
  if (event.currentTarget === photo.value)
    photoReady.value = event.type === "load";
}
const tone = computed(() => avatarTone(props.identity));
const initials = computed(() => {
  const words = props.name.replace(/^@/, "").trim().split(/\s+/u);
  return (
    (Array.from(words[0])[0] ?? "?") +
    (words.length > 1 ? (Array.from(words.at(-1)!)[0] ?? "") : "")
  );
});
</script>

<template>
  <span
    ref="surface"
    :class="['chat-avatar', 'tone-' + tone, kind]"
    aria-hidden="true"
  >
    <Bookmark v-if="kind === 'saved'" :size="20" />
    <span v-else>{{ initials }}</span>
    <img
      v-if="source"
      :key="source"
      ref="photo"
      :src="source"
      :class="{ 'photo-ready': photoReady }"
      alt=""
      @load="updatePhotoReady"
      @error="updatePhotoReady"
    />
    <span v-if="online" class="avatar-online-dot"></span>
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
  position: relative;
  place-items: center;
  font-weight: 600;
  text-transform: lowercase;
  line-height: 1;
  letter-spacing: -0.045em;
  -webkit-user-select: none;
  user-select: none;
}
.chat-avatar img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
  background-color: inherit;
  opacity: 0;
}
.chat-avatar img.photo-ready {
  opacity: 1;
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
  background: hsl(var(--group-hue, 250) 38% 36%);
}
</style>
