<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Check } from "@lucide/vue";
import {
  ApiError,
  getMyProfile,
  humanError,
  updateMyProfile,
  usernameConflict,
} from "../api";
import { parseUsername } from "../username";

const props = defineProps<{ userId: string }>();
const busy = ref(false);
const emit = defineEmits<{ done: [] }>();
const screen = new AbortController();
const heading = ref<HTMLHeadingElement>();
const name = ref("");
const username = ref("");
const nameError = ref("");
const usernameError = ref("");
const error = ref("");
const hasInput = computed(() => !!(name.value.trim() || username.value.trim()));

onMounted(() => heading.value?.focus());
onUnmounted(() => screen.abort());

async function save() {
  if (busy.value || !hasInput.value) return;
  const displayName = name.value.trim();
  const { username: nick, error: nickError } = parseUsername(username.value);
  error.value = "";
  nameError.value = /[\u2600-\u27bf\u{1f000}-\u{1ffff}]/u.test(displayName)
    ? "введи имя без эмодзи."
    : "";
  usernameError.value = nickError;
  if (nameError.value || usernameError.value) return;

  busy.value = true;
  try {
    const profile = await getMyProfile(screen.signal);
    if (profile.user_id !== props.userId) {
      error.value = "аккаунт сменился. открой свой профиль в чатах.";
      return;
    }
    const changes: { display_name?: string; username?: string } = {};
    if (displayName && displayName !== profile.display_name)
      changes.display_name = displayName;
    if (nick && nick !== profile.username) changes.username = nick;
    if (changes.display_name || changes.username)
      await updateMyProfile(profile, changes, screen.signal);
    emit("done");
  } catch (cause) {
    if (screen.signal.aborted) return;
    usernameError.value = usernameConflict(cause);
    if (usernameError.value) return;
    if (cause instanceof ApiError && cause.status === 422 && nick) {
      usernameError.value = "этот ник недоступен. попробуй другой.";
    } else if (cause instanceof ApiError && cause.status === 404) {
      error.value =
        "профиль пока недоступен. попробуй ещё раз или настрой его позже.";
    } else {
      error.value = humanError(cause);
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth-card profile-setup">
    <p class="setup-status" role="status">
      <Check :size="17" aria-hidden="true" /> аккаунт создан
    </p>
    <h1 ref="heading" tabindex="-1">твой профиль</h1>
    <p class="setup-intro">
      имя видно в чатах, а по точному @нику тебя можно найти через «новый чат».
    </p>
    <form @submit.prevent="save">
      <label class="field-label">
        имя
        <input
          v-model="name"
          data-ui-field="text"
          autocomplete="nickname"
          placeholder="например, саша"
          maxlength="64"
          :readonly="busy"
          :aria-invalid="!!nameError"
          :aria-describedby="nameError ? 'setup-name-error' : undefined"
          @input="nameError = ''"
        />
      </label>
      <p
        v-if="nameError"
        id="setup-name-error"
        class="ui-field-error"
        role="alert"
      >
        {{ nameError }}
      </p>
      <label class="field-label">
        ник
        <input
          v-model="username"
          data-ui-field="text"
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          placeholder="@sasha_fox"
          :readonly="busy"
          :aria-invalid="!!usernameError"
          :aria-describedby="
            usernameError ? 'setup-nick-error' : 'setup-nick-hint'
          "
          @input="usernameError = ''"
        />
      </label>
      <p
        v-if="usernameError"
        id="setup-nick-error"
        class="ui-field-error"
        role="alert"
      >
        {{ usernameError }}
      </p>
      <p v-else id="setup-nick-hint" class="setup-hint">
        3–32 символа · латинские буквы, цифры и _
      </p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <button
        tabindex="-1"
        type="submit"
        class="form-submit"
        data-ui-button="primary"
        :disabled="busy || !hasInput"
      >
        {{ busy ? "сохраняем…" : "сохранить и перейти к чатам" }}
      </button>
      <button
        tabindex="-1"
        type="button"
        class="form-submit setup-later"
        data-ui-button="secondary"
        :disabled="busy"
        @click="emit('done')"
      >
        настроить позже
      </button>
    </form>
    <p class="setup-hint setup-return">
      оба поля необязательны. чтобы изменить их, нажми на свой аватар в списке
      чатов.
    </p>
  </div>
</template>

<style scoped>
.profile-setup {
  padding-block: 0;
}
.setup-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--violet-dark);
}
.profile-setup h1 {
  margin-top: 12px;
}
.setup-intro,
.setup-hint {
  color: #565d73;
  line-height: 1.45;
}
.setup-hint {
  margin-top: 6px;
  font-size: 13px;
}
.setup-later {
  margin-top: 10px;
}
.setup-return {
  margin: 16px auto 0;
  max-width: 39ch;
  text-align: center;
  text-wrap: balance;
}
@media (max-height: 720px) {
  .profile-setup h1 {
    margin-block: 6px;
  }
  .field-label {
    margin-top: 12px;
  }
  .form-submit[type="submit"] {
    margin-top: 16px;
  }
}
</style>
