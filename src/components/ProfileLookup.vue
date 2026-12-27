<script setup lang="ts">
import SearchField from "./SearchField.vue";
import { ref, useId, watch } from "vue";
import { Search } from "@lucide/vue";
import { humanError, type PublicProfile } from "../api";
import { profileName } from "../messaging/presentation";
import type { ProfileAvatarReader } from "../messaging/profileAvatars";
import { useProfileLookup } from "../messaging/useProfileLookup";
import ChatAvatar from "./ChatAvatar.vue";
import LoadingRows from "./LoadingRows.vue";
import ProfileName from "./ProfileName.vue";

const props = defineProps<{
  find: (name: string, signal: AbortSignal) => Promise<PublicProfile>;
  authFailure: (cause: unknown) => boolean;
  action: string;
  selfId: string;
  excluded?: readonly string[];
  disabled: boolean;
  readProfileAvatar?: ProfileAvatarReader;
}>();
const emit = defineEmits<{
  select: [person: PublicProfile];
  found: [person: PublicProfile];
}>();
const query = ref("");
const inputId = useId();
const { found, failure, busy, clear, search } = useProfileLookup(
  props.find,
  props.authFailure,
);
watch(query, clear, { flush: "sync" });
async function lookup() {
  const person = await search(query.value.trim().replace(/^@/, ""));
  if (person) emit("found", person);
}
</script>
<template>
  <form class="lookup-form" @submit.prevent="lookup">
    <label :for="inputId">ник пользователя</label>
    <SearchField
      :id="inputId"
      v-model="query"
      autocapitalize="none"
      spellcheck="false"
      minlength="3"
      maxlength="33"
      required
    >
      <template #prefix><span aria-hidden="true">@</span></template>
      <button
        tabindex="-1"
        data-ui-button="icon"
        :disabled="busy || disabled"
        aria-label="искать по нику"
      >
        <Search :size="19" />
      </button>
    </SearchField>
  </form>
  <LoadingRows v-if="busy" label="ищем пользователя" />
  <p v-if="failure" class="form-error" role="alert">
    {{ humanError(failure) }}
  </p>
  <div v-if="found" class="lookup-result">
    <div class="lookup-person">
      <ChatAvatar
        :name="profileName(found)"
        :identity="found.user_id"
        :profile-avatar-key="found.avatar_key"
        :read-profile-avatar="readProfileAvatar"
      />
      <div>
        <strong
          ><ProfileName
            :name="profileName(found)"
            :verified="found.is_verified" /></strong
        ><small v-if="found.username">@{{ found.username }}</small>
      </div>
    </div>
    <p v-if="found.bio" class="lookup-bio">{{ found.bio }}</p>
    <p v-if="found.user_id === selfId" class="messaging-notice">
      это твой профиль.
    </p>
    <p v-else-if="excluded?.includes(found.user_id)" class="messaging-notice">
      уже в списке участников.
    </p>
    <button
      tabindex="-1"
      data-ui-button="secondary"
      v-else
      class="chat-action"
      :disabled="disabled"
      @click="emit('select', found)"
    >
      {{ action }}
    </button>
  </div>
</template>
<style scoped>
.lookup-result {
  margin-top: 16px;
  border: 1px solid var(--line);
  border-radius: var(--chat-bubble-radius);
  padding: 16px;
}
.lookup-person {
  display: flex;
  align-items: center;
  gap: 12px;
}
.lookup-person > div {
  min-width: 0;
}
.lookup-person strong {
  display: flex;
  font-size: 15px;
}
.lookup-person small {
  display: block;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.lookup-bio {
  margin-top: 12px;
  font-size: 14px;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.lookup-result > button {
  margin-top: 16px;
}
</style>
