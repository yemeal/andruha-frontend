<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  onBeforeRouteLeave,
  RouterLink,
  useRoute,
  useRouter,
} from "vue-router";
import { ArrowLeft } from "@lucide/vue";
import { getCurrentUser, humanError, login, register } from "../api";
import { appQuery, passSession, resetSessionCheck } from "../sessionCheck";
import ProfileSetup from "../components/ProfileSetup.vue";
import { backSwipe, mobileLayout } from "../ui/mobileNavigation";

const props = defineProps<{ kind: "login" | "register" }>();
const router = useRouter();
const route = useRoute();
const returnQuery = computed(() => appQuery(route.query));
function enterApp() {
  return router.replace({ path: "/app", query: returnQuery.value });
}
const isRegister = computed(() => props.kind === "register");
const email = ref("");
const password = ref("");
const confirm = ref("");
const busy = ref(false);
const setupUserId = ref<string>();
onBeforeRouteLeave((to, from) => {
  if (
    mobileLayout.matches &&
    (busy.value || setupUserId.value) &&
    to.path === "/" &&
    router.options.history.location !== from.fullPath
  )
    return false;
});
const swipe = backSwipe(
  () => true,
  () => {
    if (busy.value || setupUserId.value) return;
    const previous = router.options.history.state.back;
    if (typeof previous === "string" && previous.split("#")[0] === "/")
      router.back();
    else void router.replace("/");
  },
);
const error = ref("");
const pending = ref(false);
const confirmationError = ref("");
let registrationKey = crypto.randomUUID();

watch(
  () => props.kind,
  () => {
    setupUserId.value = undefined;
    error.value = "";
    confirmationError.value = "";
    pending.value = false;
    registrationKey = crypto.randomUUID();
  },
);
function resetKey() {
  confirmationError.value = "";
  pending.value = false;
  registrationKey = crypto.randomUUID();
}

async function submit() {
  if (busy.value) return;
  error.value = "";
  if (isRegister.value && password.value !== confirm.value) {
    confirmationError.value = "пароли не совпадают.";
    return;
  }
  busy.value = true;
  try {
    let registeredId: string | undefined;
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
      pending.value = false;
      registeredId = result.value.userId;
    }
    await login(email.value.trim(), password.value);
    resetSessionCheck();
    const user = await getCurrentUser();
    if (registeredId && registeredId === user.id) {
      password.value = confirm.value = "";
      setupUserId.value = registeredId;
      return;
    }
    passSession(user);
    await enterApp();
  } catch (cause) {
    error.value = humanError(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="auth-page" :class="{ 'setting-up': setupUserId }" v-on="swipe">
    <aside
      :class="['auth-scene', 'grain', { 'auth-scene-register': isRegister }]"
    >
      <RouterLink
        tabindex="-1"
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
      <RouterLink v-if="!setupUserId" tabindex="-1" class="back-link" to="/"
        ><ArrowLeft :size="18" /> на главную</RouterLink
      >
      <ProfileSetup
        v-if="setupUserId"
        :user-id="setupUserId"
        @done="enterApp"
      />
      <div v-else class="auth-card">
        <h1>{{ isRegister ? "регистрация" : "вход" }}</h1>
        <form @submit.prevent="submit">
          <label class="field-label"
            >почта<input
              v-model="email"
              data-ui-field="text"
              type="email"
              autocomplete="email"
              required
              placeholder="you@example.com"
              @input="resetKey"
          /></label>
          <label class="field-label"
            >пароль<input
              v-model="password"
              data-ui-field="text"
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
              data-ui-field="text"
              :aria-invalid="!!confirmationError"
              :aria-describedby="
                confirmationError ? 'confirm-error' : undefined
              "
              @input="confirmationError = ''"
              type="password"
              autocomplete="new-password"
              required
          /></label>
          <p
            v-if="confirmationError"
            id="confirm-error"
            class="ui-field-error"
            role="alert"
          >
            {{ confirmationError }}
          </p>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <p v-if="pending" class="form-pending" role="status">
            аккаунт создаётся.
          </p>
          <button
            tabindex="-1"
            type="submit"
            class="form-submit"
            data-ui-button="primary"
            :disabled="busy"
          >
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
          <RouterLink
            tabindex="-1"
            :replace="mobileLayout.matches"
            :to="{
              path: isRegister ? '/login' : '/register',
              query: returnQuery,
            }"
            >{{ isRegister ? "войти" : "создать аккаунт" }}</RouterLink
          >
        </p>
      </div>
    </section>
  </main>
</template>

<style scoped>
.setting-up .auth-content {
  padding-block: 24px;
}
@media (max-width: 780px) and (max-height: 720px) {
  .setting-up .auth-scene {
    min-height: 76px;
    padding-block: 20px;
  }
  .setting-up .auth-content {
    padding-block: 16px;
  }
}
</style>
