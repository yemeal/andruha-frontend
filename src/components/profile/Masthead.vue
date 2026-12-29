<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { Camera, Crop, Image as Landscape } from "@lucide/vue";
import type { PublicProfile } from "../../api";
import type { BannerCrop } from "../../messaging/media";
import type {
  ProfileAvatarReader,
  ProfileBannerReader,
} from "../../messaging/profileAvatars";
import ChatAvatar from "../ChatAvatar.vue";
import ProfileName from "../ProfileName.vue";
import { MediaViewer } from "../../ui/deferredDialogs";
import { useProfilePhotoViewer } from "../../ui/profilePhotoViewer";
import { backgroundCss, BANNERS } from "./background.ts";

const props = defineProps<{
  profile: PublicProfile;
  readAvatar: ProfileAvatarReader;
  readBanner: ProfileBannerReader;
  home?: boolean;
  edit?: boolean;
  avatarPreview?: string;
  bannerPreview?: string;
  bannerSource?: { url: string; crop: BannerCrop };
  allowMediaViewer?: boolean;
  bannerAction?: "edit" | "crop" | "choose";
}>();
const emit = defineEmits<{
  visit: [page: "photo" | "banner"];
  crop: [];
  choose: [];
}>();
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const reduce = ref(reduced.matches);
function motionChanged(event: MediaQueryListEvent) {
  reduce.value = event.matches;
}
onMounted(() => reduced.addEventListener("change", motionChanged));
onUnmounted(() => reduced.removeEventListener("change", motionChanged));
const bannerImage = ref("");
const requestFailed = ref(false);
const poster = computed(() => {
  const banner = props.profile.banner;
  return banner?.kind === "file" && !!(reduce.value && banner.poster_id);
});
const bannerId = computed(() => {
  const banner = props.profile.banner;
  if (
    banner?.kind !== "file" ||
    props.bannerPreview ||
    (props.bannerSource && !reduce.value)
  )
    return undefined;
  return poster.value ? banner.poster_id! : banner.object_id;
});
watch(
  [() => props.profile.user_id, bannerId, poster],
  async ([id, objectId, still], _, cleanup) => {
    requestFailed.value = false;
    if (!objectId) return;
    const controller = new AbortController();
    let displayed: Blob | undefined;
    function show(blob?: Blob) {
      if (controller.signal.aborted || (blob && blob === displayed)) return;
      if (bannerImage.value) URL.revokeObjectURL(bannerImage.value);
      displayed = blob;
      bannerImage.value = blob ? URL.createObjectURL(blob) : "";
      requestFailed.value = !blob;
    }
    cleanup(() => {
      controller.abort();
      if (bannerImage.value) URL.revokeObjectURL(bannerImage.value);
      bannerImage.value = "";
    });
    try {
      const blob = await props.readBanner(
        id,
        objectId,
        still,
        controller.signal,
        show,
      );
      show(blob);
    } catch {
      show();
    }
  },
  { immediate: true },
);
const {
  photoViewer: viewer,
  openPhoto: showPhoto,
  closePhoto,
} = useProfilePhotoViewer();
watch(
  [
    () => props.profile.user_id,
    () => props.profile.avatar_key,
    () => props.avatarPreview,
    () => props.allowMediaViewer,
  ],
  () => {
    viewer.value = undefined;
  },
);
const photo = computed(
  () => !!(props.avatarPreview || props.profile.avatar_key),
);
const cover = computed(() => !!(props.bannerPreview || props.profile.banner));
const action = computed(
  () => props.bannerAction ?? (props.edit ? "edit" : undefined),
);
const actionLabel = computed(() => {
  if (action.value === "crop") return "изменить кадр";
  if (action.value === "choose") return "выбрать изображение";
  return cover.value ? "изменить баннер" : "добавить баннер";
});
const expandedLabel = computed(() =>
  action.value === "choose"
    ? "выбрать изображение"
    : cover.value
      ? "изменить баннер"
      : "добавить баннер",
);
function activateBannerAction() {
  if (action.value === "crop") emit("crop");
  else if (action.value === "choose") emit("choose");
  else emit("visit", "banner");
}
const collectionUrl = computed(() => {
  const banner = props.profile.banner;
  return banner?.kind === "collection" &&
    BANNERS.some((item) => item.key === banner.key)
    ? `/profile-banners/${banner.key}.svg`
    : undefined;
});
const bannerSrc = computed(
  () => props.bannerPreview || bannerImage.value || collectionUrl.value,
);
const displayedSrc = computed(() =>
  props.bannerSource && !reduce.value
    ? props.bannerSource.url
    : bannerSrc.value,
);
const readySrc = ref<string>();
const failedSrc = ref<string>();
watch(displayedSrc, () => {
  readySrc.value = undefined;
  failedSrc.value = undefined;
});
const bannerLoading = computed(
  () =>
    !!(displayedSrc.value || bannerId.value) &&
    !requestFailed.value &&
    (!displayedSrc.value ||
      (readySrc.value !== displayedSrc.value &&
        failedSrc.value !== displayedSrc.value)),
);
async function updateBannerReady(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  const src = image.getAttribute("src") ?? undefined;
  if (src !== displayedSrc.value) return;
  let ready = event.type === "load";
  if (ready) {
    try {
      await image.decode();
    } catch {
      // Как у аватара: прерванный decode в WebKit не отменяет успешный load.
      ready = image.complete && image.naturalWidth > 0;
    }
  }
  if (src !== displayedSrc.value || !image.isConnected) return;
  if (ready) readySrc.value = src;
  else failedSrc.value = src;
}
const bannerBackground = computed(() =>
  bannerSrc.value || props.bannerSource
    ? undefined
    : backgroundCss(props.profile.banner),
);
const sourceStyle = computed(() => {
  const crop = props.bannerSource?.crop;
  if (!crop) return undefined;
  return {
    width: `${100 / crop.width}%`,
    height: `${100 / crop.height}%`,
    left: `${(-100 * crop.x) / crop.width}%`,
    top: `${(-100 * crop.y) / crop.height}%`,
    objectFit: "fill" as const,
  };
});
function openPhoto(event: MouseEvent) {
  if (!props.allowMediaViewer || !photo.value) return;
  showPhoto(event.currentTarget as HTMLElement);
}
</script>
<template>
  <div
    class="portrait"
    :class="{
      'no-banner': !cover && !$slots.default,
      'home-head': home,
      'edit-head': edit,
    }"
  >
    <div
      v-if="cover || home || edit || $slots.default"
      class="banner-picture"
      :style="{ background: bannerBackground }"
    >
      <slot>
        <span
          v-if="bannerLoading"
          class="ui-skeleton banner-photo-skeleton"
          aria-hidden="true"
        />
        <Transition name="collection-reveal" :css="cover">
          <img
            v-if="bannerSource && !reduce"
            :key="bannerSource.url"
            :src="bannerSource.url"
            :style="sourceStyle"
            :class="{ 'banner-ready': readySrc === bannerSource.url }"
            decoding="async"
            alt=""
            draggable="false"
            @load="updateBannerReady"
            @error="updateBannerReady"
          />
          <img
            v-else-if="bannerSrc"
            :key="bannerSrc"
            :src="bannerSrc"
            :class="{ 'banner-ready': readySrc === bannerSrc }"
            decoding="async"
            alt=""
            draggable="false"
            @load="updateBannerReady"
            @error="updateBannerReady"
          />
        </Transition>
      </slot>
      <slot name="art-control" />
      <Transition name="portrait-banner-action">
        <button
          v-if="action"
          class="picture-control change-banner morph-banner-action"
          :class="{ 'is-compact': action === 'crop' }"
          type="button"
          :aria-label="actionLabel"
          :title="actionLabel"
          @click="activateBannerAction"
          :data-profile-focus="
            action === 'crop'
              ? 'recrop-banner'
              : action === 'choose'
                ? 'choose-banner'
                : 'banner'
          "
        >
          <span class="banner-action-label" aria-hidden="true"
            ><Landscape />{{ expandedLabel }}</span
          >
          <Crop class="banner-action-icon" aria-hidden="true" />
        </button>
      </Transition>
    </div>
    <div class="portrait-actions">
      <component
        :is="photo && allowMediaViewer ? 'button' : 'div'"
        class="portrait-photo"
        type="button"
        :aria-label="
          photo && allowMediaViewer ? 'открыть фото профиля' : undefined
        "
        @click="openPhoto"
      >
        <ChatAvatar
          :name="profile.display_name"
          :identity="profile.user_id"
          :src="avatarPreview"
          :profile-avatar-key="avatarPreview ? undefined : profile.avatar_key"
          :read-profile-avatar="readAvatar"
        />
      </component>
      <Transition name="portrait-edit-action">
        <button
          v-if="edit"
          class="edit-trigger"
          data-ui-button="icon"
          type="button"
          :aria-label="photo ? 'изменить фото' : 'добавить фото'"
          :title="photo ? 'изменить фото' : 'добавить фото'"
          @click="emit('visit', 'photo')"
          data-profile-focus="photo"
        >
          <Camera aria-hidden="true" />
        </button>
      </Transition>
    </div>
    <div v-if="!edit || home" class="portrait-text">
      <h2>
        <ProfileName
          :name="profile.display_name"
          :verified="profile.is_verified"
        />
      </h2>
      <slot name="status" />
    </div>
  </div>
  <MediaViewer
    v-if="viewer"
    kind="фото"
    label="фото профиля"
    :src="viewer.url"
    :thumbnail="viewer.thumbnail"
    @closed="closePhoto"
  />
</template>

<style scoped>
.banner-photo-skeleton {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  border-radius: inherit;
}
.banner-picture > img:not(.banner-ready) {
  opacity: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .banner-picture > img:not([class*="collection-reveal-"]) {
    transition: opacity var(--chat-motion-fast, 180ms) ease;
  }
}
</style>
