<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { Download, File } from "@lucide/vue";
import { ApiError } from "../api";
import {
  saveAttachment,
  attachmentLabel,
  fileSize,
  type Attachment,
  type AttachmentReader,
} from "../messaging/media";

const props = defineProps<{
  dialogId: string;
  messageId: string;
  objectId: string;
  attachment?: Attachment;
  read: AttachmentReader;
  keyboard?: boolean;
  peer?: boolean;
}>();
const label = computed(
  () =>
    props.attachment?.fileName || attachmentLabel(props.attachment?.mediaType),
);
const downloading = ref(false);
const error = ref("");
let downloadRequest: AbortController | undefined;

async function download() {
  if (downloading.value) return;
  const controller = new AbortController();
  downloadRequest = controller;
  downloading.value = true;
  error.value = "";
  try {
    const blob = await props.read(
      props.dialogId,
      props.messageId,
      props.objectId,
      controller.signal,
    );
    if (controller.signal.aborted) return;
    saveAttachment(blob, props.attachment);
  } catch (cause) {
    if (controller.signal.aborted) return;
    error.value =
      cause instanceof ApiError && [403, 404].includes(cause.status)
        ? "вложение недоступно."
        : "не удалось скачать файл. попробуй ещё раз.";
  } finally {
    if (!controller.signal.aborted) downloading.value = false;
  }
}

onUnmounted(() => downloadRequest?.abort());
</script>

<template>
  <div class="message-attachment" :class="{ 'peer-file': peer }">
    <div class="message-attachment-bar">
      <File :size="20" aria-hidden="true" />
      <div class="message-attachment-info">
        <strong class="attachment-name" :title="label" dir="auto">{{
          label
        }}</strong>
        <small v-if="attachment">{{ fileSize(attachment.sizeBytes) }}</small>
      </div>
      <button
        type="button"
        :tabindex="keyboard ? 0 : -1"
        data-ui-button="icon"
        class="message-attachment-action"
        :aria-label="'скачать: ' + label"
        :disabled="downloading"
        @pointerdown.stop
        @click.stop="download"
      >
        <Download :size="18" aria-hidden="true" />
      </button>
    </div>
    <span v-if="downloading" class="message-attachment-status" role="status"
      >загрузка…</span
    >
    <span
      v-if="error"
      class="message-attachment-status form-error"
      role="alert"
      >{{ error }}</span
    >
  </div>
</template>

<style scoped>
.message-attachment {
  display: grid;
  width: min(100%, 290px);
  min-width: min(180px, 100%);
  overflow: hidden;
  border: 1px solid currentColor;
  border-color: color-mix(in srgb, currentColor 18%, transparent);
  border-radius: var(--chat-media-radius);
  color: inherit;
}
.message-attachment-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 3px 2px 9px;
}
.message-attachment-info {
  display: grid;
  min-width: 0;
  flex: 1;
  line-height: 1.25;
}
.message-attachment-info small {
  font-size: 11px;
  opacity: 0.8;
}
.message-attachment-action {
  flex: none;
  display: grid;
  place-items: center;
  background: transparent;
  color: inherit;
}
.message-attachment-action:hover:not(:disabled) {
  background: color-mix(in srgb, currentColor 13%, transparent);
}
.message-attachment-action:disabled {
  opacity: 0.55;
}
.message-attachment-status {
  padding: 0 9px 6px;
  font-size: 12px;
}
.peer-file {
  position: relative;
}
.peer-file .message-attachment-info {
  padding-inline-end: 40px;
}
.peer-file .message-attachment-action {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  justify-items: end;
  padding-inline: 12px;
  color: var(--muted);
  border-radius: inherit;
}
.peer-file .message-attachment-action svg {
  width: 17px;
  height: 17px;
}
.peer-file .message-attachment-action:hover:not(:disabled) {
  background: var(--chat-hover);
}
.peer-file:has(.message-attachment-status) .message-attachment-info small {
  visibility: hidden;
}
.peer-file .message-attachment-status {
  position: absolute;
  inset: auto 44px 5px 44px;
  padding: 0;
  pointer-events: none;
}
</style>
