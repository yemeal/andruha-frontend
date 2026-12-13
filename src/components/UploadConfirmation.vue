<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId } from "vue";
import { File as FileIcon, X } from "@lucide/vue";
import { MAX_MESSAGE_LENGTH } from "../messaging/http";
import {
  checkAttachmentCount,
  checkSizes,
  pastedFiles,
  prepareUploads,
  fileSize,
  MAX_FILE_SIZE,
  MediaUploadError,
  type Attachment,
  type MediaUpload,
} from "../messaging/media";
import { compressPhoto } from "../messaging/compression";
import type { UploadChoice, UploadMode } from "../messaging/uploads";
import SegmentedControl from "./SegmentedControl.vue";

const props = defineProps<{
  uploads: readonly MediaUpload[];
  initialCaption?: string;
  asFiles?: boolean;
  avatar?: boolean;
  commit?: (caption: string, attachments: Attachment[]) => Promise<boolean>;
  enqueue?: (caption: string, choices: UploadChoice[]) => boolean;
  authFailure: (cause: unknown) => boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const id = useId();
const dialog = ref<HTMLDialogElement>();
const controller = new AbortController();
const caption = ref(props.initialCaption ?? "");
const lengthExceeded = computed(
  () => Array.from(caption.value.trim()).length > MAX_MESSAGE_LENGTH,
);
const status = ref("");
const error = ref("");
const pasteError = ref("");

const asFile = { value: "file", label: "отправить как файл" } as const;
const photoOptions = [
  { value: "compressed", label: "сжать фото" },
  asFile,
] as const;
const gifOptions = [{ value: "original", label: "анимация" }, asFile] as const;
const videoOptions = [
  { value: "original", label: "оригинал" },
  { value: "compressed", label: "сжать" },
  { value: "file", label: "как файл" },
] as const;

function optionsFor(type: string) {
  if (props.avatar) return [];
  if (type === "video/mp4") return videoOptions;
  if (type === "image/gif") return gifOptions;
  if (type.startsWith("image/")) return photoOptions;
  return [];
}

type Entry = UploadChoice & {
  index: number;
  url: string;
  preview?: File;
  issue?: string;
  options: readonly { value: UploadMode; label: string }[];
};

let nextIndex = 0;
function makeEntry(upload: MediaUpload): Entry {
  const { mediaType, file } = upload;
  const options = optionsFor(mediaType);
  const mode = props.avatar
    ? "original"
    : props.asFiles || !options.length
      ? "file"
      : options === photoOptions ||
          (mediaType === "video/mp4" && file.size > MAX_FILE_SIZE)
        ? "compressed"
        : "original";
  return {
    upload,
    index: nextIndex++,
    options,
    mode,
    url: mode === "original" ? URL.createObjectURL(file) : "",
  };
}
const entries = ref<Entry[]>(props.uploads.map(makeEntry));
const title = computed(() => {
  if (props.avatar) return "фото группы";
  if (entries.value.length !== 1) return "вложения";
  const entry = entries.value[0];
  if (entry.mode === "file") return "отправить файл";
  return entry.upload.mediaType === "video/mp4"
    ? "отправить видео"
    : "отправить фото";
});
const sizeIssue = computed(() => {
  if (props.avatar) return "";
  try {
    checkSizes(
      entries.value.flatMap((entry) =>
        entry.mode !== "compressed"
          ? [entry.upload.file]
          : entry.preview
            ? [entry.preview]
            : [],
      ),
    );
    return "";
  } catch (cause) {
    return cause instanceof Error ? cause.message : "уменьши размер вложений.";
  }
});
const blocked = computed(
  () =>
    !!status.value ||
    lengthExceeded.value ||
    !!sizeIssue.value ||
    entries.value.some((entry) => !!entry.issue),
);

function release(entry: Entry) {
  entry.task?.abort();
  if (entry.url) URL.revokeObjectURL(entry.url);
  entry.url = "";
}
// Не декодируем сразу десять полноразмерных снимков на телефоне.
let photoQueue = Promise.resolve();
function selectMode(entry: Entry, mode: UploadMode) {
  release(entry);
  entry.mode = mode;
  entry.issue = undefined;
  entry.photo = undefined;
  entry.preview = undefined;
  error.value = "";
  if (mode === "file") return;
  const { file, mediaType } = entry.upload;
  if (mode !== "compressed" || !mediaType.startsWith("image/")) {
    entry.url = URL.createObjectURL(file);
    return;
  }
  const task = new AbortController();
  entry.task = task;
  entry.photo = photoQueue.then(() => {
    task.signal.throwIfAborted();
    return compressPhoto(file, mediaType, task.signal);
  });
  photoQueue = entry.photo.then(
    (result) => {
      if (task.signal.aborted || entry.task !== task) return;
      entry.preview = result;
      entry.url = URL.createObjectURL(result);
    },
    () => {
      if (!task.signal.aborted)
        entry.issue = "не удалось сжать фото. отправь его как файл.";
    },
  );
}

function preparePreviews(start: number) {
  for (const entry of entries.value.slice(start)) {
    if (entry.mode === "compressed") selectMode(entry, entry.mode);
  }
}

function appendPasted(event: ClipboardEvent) {
  if (props.avatar || status.value) return;
  const files = pastedFiles(event);
  if (!files.length) return;
  const start = entries.value.length;
  try {
    checkAttachmentCount(start + files.length);
    const uploads = prepareUploads(files, "message_attachment", true);
    pasteError.value = "";
    entries.value.push(...uploads.map(makeEntry));
    preparePreviews(start);
  } catch (cause) {
    if (cause instanceof Error) pasteError.value = cause.message;
  }
}

onMounted(() => {
  dialog.value?.showModal();
  preparePreviews(0);
});
onUnmounted(() => {
  controller.abort();
  entries.value.forEach(release);
});

function close() {
  dialog.value?.close();
  emit("close");
}

function cancel() {
  if (!status.value) close();
}

function remove(index: number) {
  pasteError.value = "";
  const entry = entries.value.find((item) => item.index === index);
  if (entry) release(entry);
  entries.value = entries.value.filter((item) => item.index !== index);
  error.value = "";
  if (!entries.value.length) close();
}

async function submit() {
  if (blocked.value || !entries.value.length) return;
  pasteError.value = "";
  error.value = "";
  if (!props.avatar) {
    const choices = entries.value.map(({ upload, mode, photo, task }) => ({
      upload,
      mode,
      photo,
      task,
    }));
    if (!props.enqueue?.(caption.value.trim(), choices)) {
      error.value = "не удалось отправить вложения. попробуй ещё раз.";
      return;
    }
    // Незавершённое сжатие продолжится в исходящем сообщении.
    for (const entry of entries.value) entry.task = undefined;
    close();
    return;
  }
  try {
    status.value = "сохраняем фото…";
    const result = await entries.value[0].upload.run(controller.signal);
    controller.signal.throwIfAborted();
    if (await props.commit?.("", [result])) close();
  } catch (cause) {
    if (
      controller.signal.aborted ||
      props.authFailure(cause instanceof MediaUploadError ? cause.cause : cause)
    )
      return;
    error.value =
      cause instanceof Error
        ? cause.message
        : "не удалось сохранить фото группы.";
  } finally {
    status.value = "";
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="modal-card confirmation-dialog chat-glass upload-confirmation"
    @paste="appendPasted"
    :aria-labelledby="id + '-title'"
    @cancel.prevent="cancel"
  >
    <form class="upload-form" @submit.prevent="submit">
      <h2 :id="id + '-title'">{{ title }}</h2>
      <ul class="upload-files" aria-label="выбранные файлы">
        <li v-for="entry in entries" :key="entry.index">
          <div
            class="upload-row"
            :class="{ expanded: entries.length === 1 && entry.url }"
          >
            <div class="upload-preview">
              <img
                v-if="entry.url && entry.upload.mediaType.startsWith('image/')"
                :src="entry.url"
                :alt="entry.upload.file.name"
              />
              <video
                v-else-if="entry.url"
                :src="entry.url"
                preload="metadata"
                playsinline
                controls
                tabindex="-1"
              />
              <FileIcon v-else :size="26" aria-hidden="true" />
            </div>
            <div class="upload-info">
              <strong
                class="attachment-name"
                :title="entry.upload.file.name"
                dir="auto"
                >{{ entry.upload.file.name }}</strong
              >
              <span>
                <template v-if="entry.photo && !entry.preview && !entry.issue"
                  >сжатие…</template
                >
                <template v-else>{{
                  fileSize(entry.upload.file.size)
                }}</template>
                <template
                  v-if="
                    entry.preview && entry.preview.size < entry.upload.file.size
                  "
                >
                  → {{ fileSize(entry.preview.size) }}</template
                >
              </span>
            </div>
            <button
              v-if="!avatar && entries.length > 1"
              tabindex="-1"
              data-ui-button="icon"
              type="button"
              class="upload-remove"
              :aria-label="'убрать ' + entry.upload.file.name"
              @click="remove(entry.index)"
            >
              <X :size="18" aria-hidden="true" />
            </button>
          </div>
          <SegmentedControl
            v-if="entry.options.length"
            :options="entry.options"
            :model-value="entry.mode"
            :label="'способ отправки ' + entry.upload.file.name"
            @update:model-value="selectMode(entry, $event)"
          />
          <p v-if="entry.issue" class="ui-field-error" role="alert">
            {{ entry.issue }}
          </p>
        </li>
      </ul>
      <p v-if="pasteError" class="ui-field-error" role="alert">
        {{ pasteError }}
      </p>
      <p v-if="sizeIssue" class="ui-field-error" role="alert">
        {{ sizeIssue }}
      </p>
      <template v-if="!avatar">
        <label class="upload-caption" :for="id + '-caption'">подпись</label>
        <textarea
          :id="id + '-caption'"
          v-model="caption"
          tabindex="-1"
          data-ui-field="multiline"
          rows="2"
          :aria-invalid="lengthExceeded"
          :aria-describedby="lengthExceeded ? id + '-length' : undefined"
          @keydown.ctrl.enter.prevent="submit"
          @keydown.meta.enter.prevent="submit"
        />
        <p
          v-if="lengthExceeded"
          :id="id + '-length'"
          class="ui-field-error"
          role="alert"
        >
          в подписи может быть до {{ MAX_MESSAGE_LENGTH }} символов.
        </p>
      </template>
      <p v-if="error" class="ui-field-error" role="alert">{{ error }}</p>
      <p v-if="status" class="upload-status" role="status">{{ status }}</p>
      <div class="confirmation-actions">
        <button
          tabindex="-1"
          data-ui-button="secondary"
          type="button"
          autofocus
          :disabled="!!status"
          @click="cancel"
        >
          отмена
        </button>
        <button
          tabindex="-1"
          data-ui-button="primary"
          type="submit"
          :disabled="blocked"
        >
          {{ error ? "повторить" : avatar ? "сохранить" : "отправить" }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.upload-confirmation.modal-card {
  width: min(440px, calc(100% - 24px));
  padding: 20px;
  max-height: calc(100dvh - 24px);
}
.upload-form,
.upload-files,
.upload-files li {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.upload-files {
  padding: 0;
  margin: 0;
  list-style: none;
  max-height: 50dvh;
  overflow: auto;
  overscroll-behavior: contain;
}
.upload-files li {
  gap: 8px;
  --segment-font-size: 13px;
}
.upload-files li + li {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.upload-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.upload-preview {
  display: grid;
  place-items: center;
  flex: 0 0 64px;
  height: 56px;
  border-radius: var(--chat-media-radius);
  overflow: hidden;
  color: var(--violet-dark);
  background-color: var(--chat-field);
}
.upload-preview :is(img, video) {
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: cover;
}
.expanded {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.expanded .upload-preview {
  height: auto;
}
.expanded :is(img, video) {
  height: auto;
  max-height: min(30dvh, 280px);
  object-fit: contain;
}
.upload-info {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: 4px;
}
.upload-info strong {
  font-size: 15px;
}
.upload-info span,
.upload-status,
.upload-caption {
  font-size: 13px;
  color: var(--muted);
}
.upload-caption {
  margin-bottom: -4px;
  font-weight: 500;
}
.upload-form textarea {
  min-height: var(--ui-control-height);
  max-height: 20dvh;
  resize: vertical;
}
.upload-form p {
  margin: 0;
}
.upload-remove {
  display: grid;
  place-items: center;
  background: transparent;
  color: var(--muted);
}
.upload-remove:hover:not(:disabled) {
  background: var(--chat-hover);
  color: var(--ink);
}
@media (max-width: 480px) {
  .upload-confirmation.modal-card {
    padding: 16px;
  }
}
</style>
