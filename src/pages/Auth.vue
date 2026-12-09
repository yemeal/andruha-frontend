<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { ArrowLeft } from "@lucide/vue";
import { getCurrentUser, humanError, login, register } from "../api";

const props = defineProps<{ kind: "login" | "register" }>();
const router = useRouter();
const isRegister = computed(() => props.kind === "register");
const email = ref("");
const password = ref("");
const confirm = ref("");
const busy = ref(false);
const error = ref("");
const pending = ref(false);
let registrationKey = crypto.randomUUID();

watch(
  () => props.kind,
  () => {
    error.value = "";
    pending.value = false;
    registrationKey = crypto.randomUUID();
  },
);
function resetKey() {
  pending.value = false;
  registrationKey = crypto.randomUUID();
}

async function submit() {
  error.value = "";
  if (isRegister.value && password.value !== confirm.value) {
    error.value = "пароли не совпадают.";
    return;
  }
  busy.value = true;
  try {
    if (isRegister.value) {
      const result = await register(
        email.value.trim(),
        password.value,
        registrationKey,
      );
      if (result.status === 202) {
        pending.value = true;
        return;
      }
    }
    await login(email.value.trim(), password.value);
    await getCurrentUser();
    await router.replace("/app");
  } catch (cause) {
    error.value = humanError(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="auth-page">
    <aside
      :class="['auth-scene', 'grain', { 'auth-scene-register': isRegister }]"
    >
      <RouterLink
        class="brand brand-light"
        to="/"
        aria-label="андрюха, на главную"
        >андрюха<span class="brand-dot">.</span></RouterLink
      >
      <img
        :src="isRegister ? '/art/fox-envelope.webp' : '/art/fox-front.webp'"
        :alt="
          isRegister
            ? 'белоснежный лис держит письмо'
            : 'белоснежный лис смотрит прямо на вас'
        "
        class="auth-scene-fox"
      />
    </aside>
    <section class="auth-content">
      <RouterLink class="back-link" to="/"
        ><ArrowLeft :size="18" /> на главную</RouterLink
      >
      <div class="auth-card">
        <h1>{{ isRegister ? "регистрация" : "вход" }}</h1>
        <form @submit.prevent="submit">
          <label class="field-label"
            >почта<input
              v-model="email"
              type="email"
              autocomplete="email"
              required
              placeholder="you@example.com"
              @input="resetKey"
          /></label>
          <label class="field-label"
            >пароль<input
              v-model="password"
              type="password"
              :autocomplete="isRegister ? 'new-password' : 'current-password'"
              :minlength="isRegister ? 8 : 1"
              maxlength="128"
              required
              :placeholder="isRegister ? 'минимум 8 символов' : undefined"
              @input="resetKey"
          /></label>
          <label v-if="isRegister" class="field-label"
            >повтори пароль<input
              v-model="confirm"
              type="password"
              autocomplete="new-password"
              required
          /></label>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <p v-if="pending" class="form-pending" role="status">
            аккаунт создаётся.
          </p>
          <button type="submit" class="form-submit" :disabled="busy">
            {{
              busy
                ? "подождите…"
                : pending
                  ? "проверить создание"
                  : isRegister
                    ? "создать аккаунт"
                    : "войти"
            }}
          </button>
        </form>
        <p class="auth-switch">
          <RouterLink :to="isRegister ? '/login' : '/register'">{{
            isRegister ? "войти" : "создать аккаунт"
          }}</RouterLink>
        </p>
      </div>
    </section>
  </main>
</template>
