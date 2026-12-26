<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from "vue";
import { UserRoundX, WifiOff } from "@lucide/vue";
import { ApiError, type PublicProfile } from "../api";
import { profileName } from "../messaging/presentation";
import type { ProfileAvatarReader } from "../messaging/profileAvatars";
import { useProfileLookup } from "../messaging/useProfileLookup";
import ChatAvatar from "./ChatAvatar.vue";
import ContentSkeleton from "./ContentSkeleton.vue";
import ProfileName from "./ProfileName.vue";

const props = defineProps<{
  find: (username: string) => Promise<PublicProfile>;
  authFailure: (cause: unknown) => boolean;
  readProfileAvatar?: ProfileAvatarReader;
}>();
const emit = defineEmits<{
  open: [profile: PublicProfile];
}>();
const { found, failure, busy, search, clear } = useProfileLookup(
  props.find,
  props.authFailure,
);
const missing = computed(
  () => failure.value instanceof ApiError && failure.value.status === 404,
);
const id = useId();
const GAP = 16;
const EDGE = 10;
const PREVIEW_HEIGHT = 156;
const anchor = shallowRef<HTMLElement>();
const card = ref<HTMLElement>();
const username = ref("");
let timer: number | undefined;

function cancelTimer() {
  window.clearTimeout(timer);
  timer = undefined;
}

function close() {
  cancelTimer();
  anchor.value = undefined;
  clear();
}

function leave(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  cancelTimer();
  if (anchor.value) timer = window.setTimeout(close, 180);
}

// Возвращает true, когда нажатие должно открыть личный чат.
function handle(event: MouseEvent | FocusEvent, name: string): boolean {
  const button = event.currentTarget;
  if (!(button instanceof HTMLElement)) return false;
  if (event instanceof PointerEvent && event.type === "pointerleave") {
    leave(event);
    return false;
  }
  if (event.type === "blur") {
    if (anchor.value === button) close();
    return false;
  }
  if (event.type === "focus" && !button.matches(":focus-visible")) return false;
  const click = event.type === "click";
  const touchClick =
    click && event instanceof PointerEvent && event.pointerType === "touch";
  // На сенсорном экране первое касание показывает карточку, повторное открывает чат.
  const open = click && (!touchClick || anchor.value === button);
  if (click) cancelTimer();
  const hover = event.type === "pointerenter";
  if (
    hover &&
    event instanceof PointerEvent &&
    (event.pointerType === "touch" || event.buttons)
  )
    return false;
  if (anchor.value === button) {
    cancelTimer();
    return open;
  }
  close();
  const show = () => {
    timer = undefined;
    if (!button.isConnected) return;
    anchor.value = button;
    username.value = name;
    void search(name);
  };
  if (hover) timer = window.setTimeout(show, 140);
  else show();
  return open;
}

defineExpose({ handle, close });
onBeforeUnmount(cancelTimer);

watch(
  [anchor, card],
  ([button, popup], _, cleanup) => {
    if (!button || !popup) return;
    button.setAttribute("aria-describedby", id);
    const position = () => {
      if (!button.isConnected) return close();
      const rect = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft ?? 0) + EDGE;
      const top = (viewport?.offsetTop ?? 0) + EDGE;
      const right = left + (viewport?.width ?? window.innerWidth) - 2 * EDGE;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * EDGE;
      const center = rect.left + rect.width / 2;
      const above = rect.top - top - GAP;
      const below = bottom - rect.bottom - GAP;
      // Выбираем сторону до ответа, чтобы карточка с описанием не прыгала.
      const upwards = above >= PREVIEW_HEIGHT || above >= below;
      popup.style.maxWidth = right - left + "px";
      popup.style.maxHeight = (upwards ? above : below) + "px";
      const x = Math.max(
        left,
        Math.min(center - popup.offsetWidth / 2, right - popup.offsetWidth),
      );
      popup.style.left = x + "px";
      popup.style.top = upwards ? "auto" : rect.bottom + GAP + "px";
      popup.style.bottom = upwards
        ? window.innerHeight - rect.top + GAP + "px"
        : "auto";
      popup.style.transformOrigin =
        center - x + "px " + (upwards ? "bottom" : "top");
      popup.classList.toggle("below", !upwards);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(button);
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("resize", position, { signal });
    window.visualViewport?.addEventListener("resize", position, { signal });
    window.visualViewport?.addEventListener("scroll", position, { signal });
    window.addEventListener(
      "pointerdown",
      (event) => {
        const target = event.target as Node;
        if (!button.contains(target) && !popup.contains(target)) close();
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !event.isComposing) {
          event.preventDefault();
          close();
        }
      },
      { capture: true, signal },
    );
    cleanup(() => {
      button.removeAttribute("aria-describedby");
      observer.disconnect();
      controller.abort();
    });
  },
  { flush: "post" },
);
</script>

<template>
  <Transition name="mention-glass">
    <div
      v-if="anchor"
      :id="id"
      ref="card"
      class="mention-preview chat-glass"
      role="tooltip"
      aria-live="polite"
      @pointerenter="cancelTimer"
      @pointerleave="leave"
    >
      <ContentSkeleton
        v-if="busy"
        kind="mention"
        :count="1"
        label="загружаем профиль"
      />
      <template v-else-if="found">
        <button
          type="button"
          class="mention-header mention-open"
          tabindex="-1"
          :aria-label="'открыть личный чат с ' + profileName(found)"
          @click="emit('open', found)"
        >
          <ChatAvatar
            :identity="found.user_id"
            :name="profileName(found)"
            :profile-avatar-key="found.avatar_key"
            :profile-user-id="found.user_id"
            :read-profile-avatar="readProfileAvatar"
          />
          <div class="mention-identity">
            <ProfileName
              :name="profileName(found)"
              :verified="found.is_verified"
            />
            <small v-if="found.display_name && found.username"
              >@{{ found.username }}</small
            >
          </div>
        </button>
        <p v-if="found.bio" dir="auto">{{ found.bio }}</p>
      </template>
      <div v-else class="mention-header">
        <span class="mention-unavailable">
          <UserRoundX v-if="missing" :size="21" aria-hidden="true" />
          <WifiOff v-else :size="21" aria-hidden="true" />
        </span>
        <div class="mention-identity">
          <strong>@{{ username }}</strong>
          <small>{{
            missing ? "такого профиля нет" : "не удалось загрузить профиль"
          }}</small>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.mention-preview {
  --chat-glass-tint: 80%;
  --chat-glass-shadow: 0 12px 32px -10px #12133750;
  position: fixed;
  z-index: 20;
  width: 264px;
  overflow: auto;
  padding: 14px;
  border-radius: var(--chat-bubble-radius);
  color: var(--ink);
  font-size: 14px;
  line-height: 1.4;
  overscroll-behavior: contain;
}
.mention-header {
  display: flex;
  align-items: center;
  gap: 11px;
}
.mention-open {
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.mention-identity {
  display: grid;
  min-width: 0;
  gap: 2px;
  font-size: 15px;
  font-weight: 600;
}
.mention-identity > :is(strong, small) {
  overflow-wrap: anywhere;
}
.mention-identity > small {
  font-size: 13px;
  font-weight: 400;
  color: var(--muted);
}
.mention-unavailable {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--muted);
  background: var(--chat-field);
  box-shadow: var(--chat-glass-rim);
}
.mention-preview p {
  margin: 11px 2px 0;
  white-space: pre-line;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
.mention-glass-enter-active {
  transition:
    transform var(--chat-motion-panel) var(--chat-motion-panel-spring),
    border-radius var(--chat-motion-panel) var(--chat-motion-panel-spring),
    opacity var(--chat-motion-history) ease-out;
}
.mention-glass-leave-active {
  pointer-events: none;
  transition:
    transform var(--chat-motion-history) cubic-bezier(0.68, -0.095, 0.77, 0.35),
    border-radius var(--chat-motion-history) ease-in,
    opacity var(--chat-motion-history) ease-in;
}
.mention-glass-enter-from,
.mention-glass-leave-to {
  opacity: 0;
  border-radius: 36px;
  transform: translateY(8px) scale(0.88, 0.76);
}
.below:is(.mention-glass-enter-from, .mention-glass-leave-to) {
  transform: translateY(-8px) scale(0.88, 0.76);
}
</style>
