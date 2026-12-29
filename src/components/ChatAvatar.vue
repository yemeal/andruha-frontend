<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Bookmark } from "@lucide/vue";
import { avatarTone, avatarToneColors } from "../messaging/presentation";
import type { ProfileAvatarReader } from "../messaging/profileAvatars";

const props = defineProps<{
  name: string;
  identity: string;
  src?: string;
  kind?: "group" | "saved";
  online?: boolean;
  avatarObjectId?: string | null;
  readGroupAvatar?: (id: string, signal: AbortSignal) => Promise<Blob>;
  profileAvatarKey?: string | null;
  profileUserId?: string;
  readProfileAvatar?: ProfileAvatarReader;
}>();
const surface = ref<HTMLElement>();
const avatarUrl = ref("");
const source = computed(() => props.src || avatarUrl.value);
const photo = ref<HTMLImageElement>();
const photoReady = ref(false);
const photoFailed = ref(false);
const hasRemotePhoto = computed(
  () =>
    !!(
      (props.avatarObjectId && props.readGroupAvatar) ||
      (props.profileAvatarKey && props.readProfileAvatar)
    ),
);
const loadingPhoto = computed(
  () =>
    props.kind !== "saved" &&
    !!(source.value || hasRemotePhoto.value) &&
    !photoReady.value &&
    !photoFailed.value,
);
watch(source, (url) => {
  photoReady.value = false;
  if (url) photoFailed.value = false;
});
watch(
  [
    surface,
    () => props.avatarObjectId,
    () => props.identity,
    () => props.profileAvatarKey,
    () => props.profileUserId,
    () => props.src,
    () => props.readProfileAvatar,
    () => props.readGroupAvatar,
  ],
  ([element, objectId, id, key, userId, preview], _, cleanup) => {
    const groupLoader = props.readGroupAvatar;
    const profileLoader = props.readProfileAvatar;
    photoFailed.value = false;
    if (
      !element ||
      preview ||
      (!(objectId && groupLoader) && !(key && profileLoader))
    )
      return;
    const controller = new AbortController();
    let displayed: Blob | undefined;
    function show(blob?: Blob) {
      if (controller.signal.aborted || (blob && blob === displayed)) return;
      if (avatarUrl.value) URL.revokeObjectURL(avatarUrl.value);
      displayed = blob;
      avatarUrl.value = blob ? URL.createObjectURL(blob) : "";
      photoFailed.value = !blob;
    }
    const observer = new IntersectionObserver(async (entries) => {
      // При выезде панели браузер может прислать оба состояния за один кадр.
      if (!entries.at(-1)?.isIntersecting) return;
      observer.disconnect();
      try {
        const blob =
          objectId && groupLoader
            ? await groupLoader(id, controller.signal)
            : await profileLoader!(userId || id, key!, controller.signal, show);
        show(blob);
      } catch {
        show();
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
async function updatePhotoReady(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (image !== photo.value) return;
  let ready = event.type === "load";
  if (ready) {
    try {
      await image.decode();
    } catch {
      // Не прячем уже загруженное фото из-за прерванного decode.
      ready = image.complete && image.naturalWidth > 0;
    }
  }
  if (image !== photo.value) return;
  photoReady.value = ready;
  photoFailed.value = !ready;
}
const tone = computed(() => avatarTone(props.identity));
const toneColors = computed(() => avatarToneColors[tone.value]);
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
    :class="[
      'chat-avatar',
      'tone-' + tone,
      kind,
      { 'photo-loading': loadingPhoto },
    ]"
    :style="{
      '--avatar-tone-ink': toneColors.ink,
      '--avatar-tone-fill': toneColors.fill,
    }"
    aria-hidden="true"
  >
    <Bookmark v-if="kind === 'saved'" :size="20" />
    <span v-else-if="!loadingPhoto">{{ initials }}</span>
    <span v-if="loadingPhoto" class="ui-skeleton avatar-photo-skeleton" />
    <img
      v-if="source"
      :key="source"
      ref="photo"
      :src="source"
      :class="{ 'photo-ready': photoReady }"
      decoding="async"
      alt=""
      @load="updatePhotoReady"
      @error="updatePhotoReady"
    />
    <span v-if="online" class="avatar-online-dot"></span>
  </span>
</template>

<style scoped>
.chat-avatar {
  color: var(--avatar-tone-ink);
  background: var(--avatar-tone-fill);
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
.chat-avatar.photo-loading {
  background: var(--chat-soft, #8882);
}
.chat-avatar .avatar-photo-skeleton {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  border-radius: inherit;
}
@media (prefers-reduced-motion: no-preference) {
  .chat-avatar img {
    transition: opacity var(--chat-motion-fast, 180ms) ease;
  }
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
