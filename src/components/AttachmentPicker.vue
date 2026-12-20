<script setup lang="ts">
import { ref, useId, watch } from "vue";
import { File, Image, Paperclip } from "@lucide/vue";
import { FILE_ACCEPT, PHOTO_VIDEO_ACCEPT } from "../messaging/media";
import ActionMenu, { type ActionMenuItem } from "./ActionMenu.vue";

const MENU_GAP = 12;
const CLOSE_DELAY = 180;

const emit = defineEmits<{
  select: [files: globalThis.File[], asFiles: boolean];
}>();
const id = useId();
const trigger = ref<HTMLButtonElement>();
const menu = ref<InstanceType<typeof ActionMenu>>();
const input = ref<HTMLInputElement>();
const open = ref(false);
let openedByMouse = false;
let closeTimer: number | undefined;

const actions: ActionMenuItem[] = [
  {
    id: "photo-video",
    label: "фото или видео",
    icon: Image,
    select: () => choose(PHOTO_VIDEO_ACCEPT),
  },
  {
    id: "file",
    label: "файл",
    icon: File,
    select: () => choose(FILE_ACCEPT),
  },
];

function cancelClose() {
  window.clearTimeout(closeTimer);
}

function leaveMenu(event: PointerEvent) {
  if (!openedByMouse || event.pointerType !== "mouse") return;
  cancelClose();
  closeTimer = window.setTimeout(() => menu.value?.hide(), CLOSE_DELAY);
}

function positionMenu() {
  const button = trigger.value;
  const popup = menu.value?.element;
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
  if (popup.isOpen()) {
    if (!mouse) popup.hide();
    return;
  }
  openedByMouse = mouse;
  popup.show();
  positionMenu();
  if (!mouse) popup.focusFirst();
}

function choose(accept: string) {
  menu.value?.hide();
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

function restoreTriggerFocus() {
  trigger.value?.focus({ preventScroll: true });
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
  <ActionMenu
    :id="id"
    ref="menu"
    class="attachment-menu"
    popover="auto"
    label="прикрепить файлы"
    :items="actions"
    @toggle="open = menu?.isOpen() ?? false"
    @pointerenter="cancelClose"
    @pointerleave="leaveMenu"
    @dismiss="restoreTriggerFocus"
  />
</template>
