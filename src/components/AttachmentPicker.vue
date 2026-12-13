<script setup lang="ts">
import { ref, useId, watch } from "vue";
import { File, Image, Paperclip } from "@lucide/vue";
import { FILE_ACCEPT, PHOTO_VIDEO_ACCEPT } from "../messaging/media";

const MENU_GAP = 12;
const CLOSE_DELAY = 180;

const emit = defineEmits<{
  select: [files: globalThis.File[], asFiles: boolean];
}>();
const id = useId();
const trigger = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
const input = ref<HTMLInputElement>();
const open = ref(false);
let openedByMouse = false;
let closeTimer: number | undefined;

function cancelClose() {
  window.clearTimeout(closeTimer);
}

function leaveMenu(event: PointerEvent) {
  if (!openedByMouse || event.pointerType !== "mouse") return;
  cancelClose();
  closeTimer = window.setTimeout(() => menu.value?.hidePopover(), CLOSE_DELAY);
}

function positionMenu() {
  const button = trigger.value;
  const popup = menu.value;
  if (!button?.form || !popup) return;
  const composer = button.form.getBoundingClientRect();
  const bottom = composer.top - MENU_GAP;
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const right = left + (viewport?.width ?? window.innerWidth);
  popup.style.insetInlineStart =
    Math.max(left + 8, Math.min(composer.left, right - popup.offsetWidth - 8)) +
    "px";
  popup.style.insetBlockEnd = window.innerHeight - bottom + "px";
  popup.style.maxBlockSize =
    Math.max(0, bottom - (viewport?.offsetTop ?? 0) - 8) + "px";
  button.style.setProperty(
    "--attachment-bridge",
    openedByMouse ? button.getBoundingClientRect().top - bottom + "px" : "0px",
  );
}

watch(open, (visible, _, onCleanup) => {
  const composer = trigger.value?.form;
  if (!visible || !composer) return;
  const resize = new ResizeObserver(positionMenu);
  resize.observe(composer);
  window.addEventListener("resize", positionMenu);
  window.visualViewport?.addEventListener("resize", positionMenu);
  window.visualViewport?.addEventListener("scroll", positionMenu);
  onCleanup(() => {
    cancelClose();
    resize.disconnect();
    window.removeEventListener("resize", positionMenu);
    window.visualViewport?.removeEventListener("resize", positionMenu);
    window.visualViewport?.removeEventListener("scroll", positionMenu);
  });
});

function toggleMenu(event: MouseEvent) {
  const popup = menu.value;
  if (!popup) return;
  const mouse = event instanceof PointerEvent && event.pointerType === "mouse";
  if (event.type === "pointerenter" && (!mouse || event.buttons)) return;
  cancelClose();
  if (popup.matches(":popover-open")) {
    if (!mouse) popup.hidePopover();
    return;
  }
  openedByMouse = mouse;
  popup.showPopover();
  positionMenu();
  if (!mouse) popup.querySelector("button")?.focus({ preventScroll: true });
}

function choose(accept: string) {
  menu.value?.hidePopover();
  const picker = input.value;
  if (!picker) return;
  picker.accept = accept;
  picker.click();
}

function selected(event: Event) {
  const picker = event.currentTarget as HTMLInputElement;
  const files = Array.from(picker.files ?? []);
  picker.value = "";
  if (files.length) emit("select", files, picker.accept === FILE_ACCEPT);
}

function onMenuKey(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    menu.value?.hidePopover();
    trigger.value?.focus({ preventScroll: true });
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const buttons = Array.from(menu.value?.querySelectorAll("button") ?? []);
    buttons.find((button) => button !== document.activeElement)?.focus();
  }
}
</script>

<template>
  <button
    ref="trigger"
    type="button"
    tabindex="-1"
    data-ui-button="icon"
    class="composer-attachment"
    aria-label="прикрепить файлы"
    aria-haspopup="menu"
    :aria-controls="id"
    :aria-expanded="open"
    @mousedown.prevent
    @pointerenter="toggleMenu"
    @pointerleave="leaveMenu"
    @click="toggleMenu"
  >
    <Paperclip :size="21" aria-hidden="true" />
  </button>
  <input
    ref="input"
    type="file"
    tabindex="-1"
    hidden
    multiple
    @change="selected"
  />
  <div
    :id="id"
    ref="menu"
    class="message-actions chat-glass attachment-menu"
    popover="auto"
    role="menu"
    aria-label="прикрепить файлы"
    @toggle="open = menu?.matches(':popover-open') ?? false"
    @pointerenter="cancelClose"
    @pointerleave="leaveMenu"
    @keydown="onMenuKey"
  >
    <button
      type="button"
      tabindex="-1"
      role="menuitem"
      data-ui-button="secondary"
      @click="choose(PHOTO_VIDEO_ACCEPT)"
    >
      <Image :size="18" aria-hidden="true" />
      фото или видео
    </button>
    <button
      type="button"
      tabindex="-1"
      role="menuitem"
      data-ui-button="secondary"
      @click="choose(FILE_ACCEPT)"
    >
      <File :size="18" aria-hidden="true" />
      файл
    </button>
  </div>
</template>
