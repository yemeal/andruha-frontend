<script lang="ts">
import "../ui/chat-list.css";
const timeFormat = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
});
</script>
<script setup lang="ts">
import { computed } from "vue";
import { UsersRound } from "@lucide/vue";
import { attachmentSummary, microPreviewUrl } from "../messaging/media";
import type { Chat } from "../messaging/chatList";
import type { ProfileAvatarReader } from "../messaging/profileAvatars";
import ChatAvatar from "./ChatAvatar.vue";
import ProfileName from "./ProfileName.vue";

const props = defineProps<{
  chat: Chat;
  mobile?: boolean;
  active?: boolean;
  typing?: boolean;
  online?: boolean;
  readProfileAvatar?: ProfileAvatarReader;
  readGroupAvatar?: (id: string, signal: AbortSignal) => Promise<Blob>;
}>();
const emit = defineEmits<{
  select: [id: string, event: MouseEvent];
  hold: [event: PointerEvent, chat: Chat];
  move: [event: PointerEvent];
  cancel: [];
  menu: [event: MouseEvent, chat: Chat];
}>();
const time = computed(() => {
  const last = props.chat.lastMessage;
  return last ? timeFormat.format(new Date(last.sentAt)) : undefined;
});
const preview = computed(() => {
  const last = props.chat.lastMessage;
  if (last?.text) return last.text;
  if (last?.attachmentIds.length)
    return (
      attachmentSummary(
        last.attachmentIds.map(
          (id) =>
            last.attachments?.find(({ objectId }) => objectId === id) ?? {},
        ),
      ) || props.chat.subtitle
    );
  return props.chat.subtitle;
});
const previewImages = computed(() => {
  const images = [];
  for (const attachment of props.chat.lastMessage?.attachments ?? []) {
    const url = microPreviewUrl(attachment);
    if (url) images.push({ id: attachment.objectId, url });
    if (images.length === 2) break;
  }
  return images;
});
</script>

<template>
  <button
    :data-dialog-id="chat.id"
    :class="['chat-item', { active }]"
    tabindex="-1"
    :aria-current="active ? 'true' : undefined"
    :aria-busy="chat.namePending || undefined"
    :aria-keyshortcuts="
      !mobile ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined
    "
    @click="emit('select', chat.id, $event)"
    @pointerdown.capture.passive="emit('hold', $event, chat)"
    @pointermove.passive="emit('move', $event)"
    @pointerup.passive="emit('cancel')"
    @pointercancel.passive="emit('cancel')"
    @pointerleave.passive="emit('cancel')"
    @contextmenu="emit('menu', $event, chat)"
  >
    <span
      v-if="chat.namePending"
      class="ui-skeleton avatar-skeleton"
      aria-hidden="true"
    />
    <ChatAvatar
      v-else
      :name="chat.name"
      :identity="chat.personId ?? chat.id"
      :kind="
        chat.kind === 'GROUP'
          ? 'group'
          : chat.kind === 'SAVED'
            ? 'saved'
            : undefined
      "
      :profile-avatar-key="chat.person?.avatar_key"
      :profile-user-id="chat.personId"
      :read-profile-avatar="readProfileAvatar"
      :avatar-object-id="chat.avatarObjectId"
      :read-group-avatar="readGroupAvatar"
      :online="online"
    />
    <span v-if="online" class="sr-only">в сети</span>
    <span class="chat-item-copy"
      ><span class="chat-item-top"
        ><strong>
          <UsersRound
            v-if="chat.kind === 'GROUP' && !chat.namePending"
            class="chat-group-icon"
            :size="15"
            role="img"
            aria-label="группа"
          />
          <span
            v-if="chat.namePending"
            class="ui-skeleton name-skeleton"
            aria-hidden="true"
          ></span>
          <ProfileName
            v-else
            :name="chat.name"
            :verified="chat.person?.is_verified"
          /> </strong
        ><small v-if="time">{{ time }}</small></span
      ><span v-if="typing || preview || chat.newCount" class="chat-item-bottom">
        <span v-if="typing" class="chat-item-preview typing-list-label"
          >пишет<span class="typing-list-dots" aria-hidden="true"
            >...</span
          ></span
        >
        <template v-else>
          <span
            v-if="previewImages.length"
            class="chat-item-media"
            aria-hidden="true"
          >
            <img
              v-for="item in previewImages"
              :key="item.id"
              :src="item.url"
              alt=""
              decoding="async"
              loading="lazy"
              draggable="false"
            />
          </span>
          <span class="chat-item-preview">{{ preview }}</span>
        </template>
        <span
          v-if="chat.newCount"
          class="chat-item-count"
          :aria-label="`новых сообщений: ${chat.newCount}`"
          >{{ chat.newCount > 999 ? "999+" : chat.newCount }}</span
        >
      </span></span
    >
  </button>
</template>
