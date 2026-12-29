import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import { humanError } from "./api";
import type { RouteLocationNormalized } from "vue-router";
import {
  appQuery,
  checkSession,
  passSession,
  resetSessionCheck,
} from "./sessionCheck";
import { observeVitals, startChatLoad } from "./vitals";
import "./styles.css";
import "./ui/controls.css";

const loadAuth = () => import("./pages/Auth.vue");

async function guestOnly(to: RouteLocationNormalized) {
  const user = await checkSession().catch(() => null);
  if (user) {
    passSession(user);
    return { path: "/app", query: appQuery(to.query), replace: true };
  }
}

async function requireSession(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
) {
  startChatLoad(!from.matched.length);
  try {
    const user = await checkSession(true);
    if (!user)
      return { path: "/login", query: appQuery(to.query), replace: true };
    to.meta.initialUser = user;
  } catch (cause) {
    // Сетевой сбой не завершает сессию. Оставляем адрес и предлагаем повторить.
    to.meta.sessionError = humanError(cause);
  }
}

window.addEventListener("pagehide", () => resetSessionCheck());

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: () => import("./pages/Landing.vue") },
    {
      path: "/login",
      component: loadAuth,
      props: { kind: "login" },
      beforeEnter: guestOnly,
    },
    {
      path: "/register",
      component: loadAuth,
      props: { kind: "register" },
      beforeEnter: guestOnly,
    },
    {
      path: "/app",
      beforeEnter: requireSession,
      component: () => import("./pages/Messenger.vue"),
    },
  ],
  scrollBehavior() {
    return { top: 0 };
  },
});

createApp(App).use(router).mount("#root");
if (import.meta.env.PROD) observeVitals();
