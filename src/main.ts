import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import { getCurrentUser } from "./api";
import "./styles.css";
import "./ui/controls.css";
import "./ui/chat-bubbles.css";
import "./ui/presence.css";
import "./ui/loading.css";

const loadAuth = () => import("./pages/Auth.vue");

async function guestOnly() {
  try {
    await getCurrentUser();
  } catch {
    return;
  }
  return { path: "/app", replace: true };
}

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
    { path: "/app", component: () => import("./pages/Messenger.vue") },
  ],
  scrollBehavior() {
    return { top: 0 };
  },
});

createApp(App).use(router).mount("#root");
