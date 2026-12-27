<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { AtSign, Cake, Mail, QrCode, TextAlignStart } from "@lucide/vue";
import type { PublicProfile } from "../../api";
import type { BannerCrop } from "../../messaging/media";
import type {
  ProfileAvatarReader,
  ProfileBannerReader,
} from "../../messaging/profileAvatars";
import { profileBirthday } from "./birthday.js";
import Section from "./Section.vue";
import Masthead from "./Masthead.vue";

const props = withDefaults(
  defineProps<{
    canEditMedia?: boolean;
    profile: PublicProfile;
    email?: string;
    readAvatar: ProfileAvatarReader;
    readBanner: ProfileBannerReader;
    qrAvailable?: boolean;
    avatarPreview?: string;
    allowMediaViewer?: boolean;
    flowPage?: "home" | "edit" | "banner";
    direction?: "forward" | "back";
    bannerAction?: "edit" | "crop" | "choose";
    bannerPreview?: string;
    bannerSource?: { url: string; crop: BannerCrop };
  }>(),
  { canEditMedia: true },
);
const emit = defineEmits<{
  copy: [value: string, notice: string];
  qr: [];
  birthday: [];
  visit: [page: "photo" | "banner"];
  crop: [];
  choose: [];
}>();
const today = ref(new Date());
let midnight: ReturnType<typeof setTimeout>;
function refreshDate() {
  clearTimeout(midnight);
  const now = new Date();
  today.value = now;
  midnight = setTimeout(
    refreshDate,
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() -
      now.getTime() +
      50,
  );
}
onMounted(() => {
  refreshDate();
  document.addEventListener("visibilitychange", refreshDate);
});
onUnmounted(() => {
  clearTimeout(midnight);
  document.removeEventListener("visibilitychange", refreshDate);
});
const birth = computed(() =>
  profileBirthday(props.profile.birthday, "all", today.value),
);
const hasDetails = computed(() =>
  Boolean(
    (!props.flowPage || props.flowPage === "home") &&
    (props.email || props.profile.username || birth.value || props.profile.bio),
  ),
);
function pinLowerSection(element: Element) {
  if (!props.flowPage || !(element instanceof HTMLElement)) return;
  const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = element;
  Object.assign(element.style, {
    position: "absolute",
    top: `${offsetTop}px`,
    left: `${offsetLeft}px`,
    width: `${offsetWidth}px`,
    height: `${offsetHeight}px`,
  });
  element.inert = true;
}
</script>
<template>
  <Section
    class="profile-card"
    :class="{
      'public-preview': !email,
      'profile-flow-card': flowPage,
      'profile-flow-editor': flowPage && flowPage !== 'home',
    }"
    :surface="false"
    :animate-height="!flowPage"
    :resize-key="hasDetails ? 'details' : 'identity'"
  >
    <Section
      class="profile-identity"
      :data-editing="flowPage === 'edit'"
      animate-height
    >
      <Masthead
        :profile="profile"
        :read-avatar="readAvatar"
        :read-banner="readBanner"
        :avatar-preview="avatarPreview"
        :home="!!email"
        :edit="flowPage === 'edit' && canEditMedia"
        :banner-action="canEditMedia ? bannerAction : undefined"
        :banner-preview="bannerPreview"
        :banner-source="bannerSource"
        :allow-media-viewer="allowMediaViewer"
        @visit="emit('visit', $event)"
        @crop="emit('crop')"
        @choose="emit('choose')"
        ><template #status><slot name="status" /></template
      ></Masthead>
    </Section>
    <Transition
      :name="direction ?? 'forward'"
      :css="!!flowPage"
      @before-leave="pinLowerSection"
    >
      <div
        :key="flowPage ?? 'details'"
        class="profile-details-flow"
        :class="{ 'profile-flow-controls': flowPage }"
      >
        <Section
          v-if="hasDetails"
          class="details profile-information"
          animate-height
        >
          <div v-if="profile.username" class="nick-row">
            <button
              type="button"
              class="detail copy-row"
              :aria-label="'скопировать ник @' + profile.username"
              title="скопировать ник"
              @click="emit('copy', '@' + profile.username, 'ник скопирован')"
            >
              <AtSign aria-hidden="true" /><span
                ><small>ник</small
                ><span class="profile-username"
                  >@{{ profile.username }}</span
                ></span
              >
            </button>
            <button
              v-if="qrAvailable"
              class="icon-only qr-open"
              data-ui-button="icon"
              type="button"
              title="мой qr-код"
              aria-label="мой qr-код"
              @click="emit('qr')"
              data-profile-focus="qr"
            >
              <QrCode aria-hidden="true" />
            </button>
          </div>
          <component
            :is="email ? 'button' : 'div'"
            v-if="birth"
            class="detail"
            @click="email && emit('birthday')"
            data-profile-focus="birthday"
            ><Cake aria-hidden="true" /><span
              ><small>день рождения</small
              ><span :class="email ? 'owner-date' : 'public-date'">{{
                birth
              }}</span></span
            ></component
          >
          <div v-if="profile.bio" class="detail public-bio">
            <TextAlignStart aria-hidden="true" /><span
              ><small>о себе</small
              ><span class="bio">{{ profile.bio }}</span></span
            >
          </div>
          <button
            v-if="email"
            type="button"
            class="detail copy-row"
            title="скопировать почту"
            :aria-label="'скопировать почту ' + email"
            @click="emit('copy', email, 'почта скопирована')"
          >
            <Mail aria-hidden="true" /><span
              ><small>почта</small><span class="email">{{ email }}</span></span
            >
          </button>
        </Section>
        <slot v-if="flowPage === 'home'" name="home-settings" />
        <slot v-else-if="flowPage" name="controls" />
      </div>
    </Transition>
  </Section>
</template>
