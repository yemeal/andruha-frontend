<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { X } from "@lucide/vue";
import { fileSize } from "../messaging/media";
import type { UploadBatch, UploadItem } from "../messaging/uploads";

const props = defineProps<{ batch: UploadBatch; stopped: boolean }>();
const emit = defineEmits<{ cancel: [] }>();
const active = computed(
  () =>
    props.batch.items.find(
      (item) => item.stage !== "waiting" && item.stage !== "ready",
    ) ?? props.batch.items[0],
);
const preview = ref("");
watch(
  () => {
    const item = active.value;
    if (item.mode !== "file" && item.upload.mediaType.startsWith("image/"))
      return item.prepared?.file ?? item.upload.file;
  },
  (file, _, cleanup) => {
    preview.value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    preview.value = url;
    cleanup(() => URL.revokeObjectURL(url));
  },
  { immediate: true },
);

function detail(item: UploadItem) {
  const size = fileSize((item.prepared ?? item.upload).file.size);
  if (props.stopped || item.stage === "ready" || item.stage === "waiting")
    return size;
  if (item.stage === "compress")
    return item.fraction
      ? `сжатие ${Math.floor(item.fraction * 100)} %`
      : "сжатие…";
  if (item.stage === "finalize") return "проверка файла…";
  if (item.stage === "ticket") return "подготовка…";
  return `${fileSize(item.bytes)} из ${size}`;
}
</script>

<template>
  <div class="upload-progress">
    <button
      type="button"
      class="upload-cancel"
      data-ui-button="icon"
      tabindex="-1"
      :aria-label="stopped ? 'убрать вложения' : 'отменить загрузку'"
      @click.stop="emit('cancel')"
    >
      <img v-if="preview" alt="" :src="preview" />
      <svg
        v-if="!stopped"
        class="upload-ring"
        viewBox="0 0 44 44"
        aria-hidden="true"
      >
        <circle cx="22" cy="22" r="19" opacity=".3" />
        <circle
          cx="22"
          cy="22"
          r="19"
          pathLength="100"
          stroke-dasharray="100"
          :stroke-dashoffset="100 - active.fraction * 100"
        />
      </svg>
      <X :size="20" aria-hidden="true" />
    </button>
    <div class="upload-details">
      <div v-for="(item, index) in batch.items" :key="index">
        <strong
          class="attachment-name"
          dir="auto"
          :title="item.upload.file.name"
          >{{ item.upload.file.name }}</strong
        >
        <span
          v-if="
            !stopped && (item.stage === 'upload' || item.stage === 'compress')
          "
          role="progressbar"
          :aria-label="item.upload.file.name"
          :aria-valuenow="Math.round(item.fraction * 100)"
          :aria-valuetext="detail(item)"
          >{{ detail(item) }}</span
        >
        <span v-else>{{ detail(item) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.upload-progress {
  display: flex;
  align-items: center;
  gap: 12px;
}
.upload-cancel {
  flex: none;
  position: relative;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: inherit;
  background: color-mix(in srgb, currentColor 14%, transparent);
  overflow: hidden;
  isolation: isolate;
}
.upload-cancel:hover {
  background: color-mix(in srgb, currentColor 22%, transparent);
}
.upload-cancel img,
.upload-ring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.upload-cancel img {
  object-fit: cover;
  filter: brightness(0.5);
  z-index: -1;
}
.upload-ring {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
  stroke-linecap: round;
  transform: rotate(-90deg);
}
@media (prefers-reduced-motion: no-preference) {
  .upload-ring circle {
    transition: stroke-dashoffset 140ms ease-out;
  }
}
.upload-details {
  min-width: 0;
  display: grid;
  gap: 8px;
  flex: 1;
}
.upload-details span {
  display: block;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
</style>
