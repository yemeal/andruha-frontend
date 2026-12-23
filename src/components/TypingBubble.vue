<script setup lang="ts">
import ChatAvatar from "./ChatAvatar.vue";
import type { ProfileAvatarReader } from "../messaging/profileAvatars";

defineProps<{
  active: boolean;
  authors?: { id: string; name: string; avatarKey?: string | null }[];
  readProfileAvatar?: ProfileAvatarReader;
}>();
</script>

<template>
  <Transition name="typing-drop">
    <div v-if="active" class="typing-bubble-row" aria-hidden="true">
      <div class="message-bubble typing-bubble">
        <span v-for="dot in 3" :key="dot" class="typing-dot"></span>
      </div>
      <TransitionGroup tag="span" name="typing-avatar" class="typing-avatars">
        <ChatAvatar
          v-for="author in authors?.slice(0, 3)"
          :key="author.id"
          class="typing-avatar"
          :identity="author.id"
          :name="author.name"
          :profile-avatar-key="author.avatarKey"
          :read-profile-avatar="readProfileAvatar"
          :title="author.name"
        />
      </TransitionGroup>
    </div>
  </Transition>
  <span class="sr-only" role="status" aria-atomic="true">{{
    active
      ? authors?.length === 1
        ? `${authors[0].name} набирает сообщение`
        : authors?.length
          ? "участники набирают сообщение"
          : "собеседник набирает сообщение"
      : ""
  }}</span>
</template>
