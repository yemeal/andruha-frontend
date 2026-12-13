<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Play } from "@lucide/vue";
import { videoTime } from "../ui/videoTime";

const props = defineProps<{
  src: string;
  single: boolean;
  suspended: boolean;
}>();
const emit = defineEmits<{
  frame: [source: HTMLVideoElement];
  dimensions: [width: number, height: number];
  error: [];
}>();
const video = ref<HTMLVideoElement>();
const playing = ref(false);
const remaining = ref("");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let visible = false;
let observer: IntersectionObserver;

function updateTime() {
  const player = video.value;
  if (!player || !Number.isFinite(player.duration)) return;
  remaining.value = videoTime(Math.ceil(player.duration - player.currentTime));
}

function metadata() {
  const player = video.value;
  if (!player?.videoWidth || !player.videoHeight) return emit("error");
  emit("dimensions", player.videoWidth, player.videoHeight);
  updateTime();
}

function syncPlayback() {
  const player = video.value;
  if (!player) return;
  if (!visible || props.suspended || document.hidden || reducedMotion.matches) {
    player.pause();
    return;
  }
  // При запрете автозапуска остаются первый кадр и кнопка просмотра.
  player.muted = true;
  void player.play().catch(() => {});
}

watch(() => props.suspended, syncPlayback);
onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncPlayback();
  });
  observer.observe(video.value!);
  document.addEventListener("visibilitychange", syncPlayback);
  reducedMotion.addEventListener("change", syncPlayback);
});
onBeforeUnmount(() => {
  observer.disconnect();
  document.removeEventListener("visibilitychange", syncPlayback);
  reducedMotion.removeEventListener("change", syncPlayback);
  video.value?.pause();
});
</script>

<template>
  <video
    ref="video"
    class="video-preview"
    :class="{ single }"
    :src="src"
    muted
    loop
    playsinline
    preload="auto"
    aria-hidden="true"
    tabindex="-1"
    @loadedmetadata="metadata"
    @loadeddata="video && emit('frame', video)"
    @durationchange="updateTime"
    @timeupdate="updateTime"
    @playing="playing = true"
    @pause="playing = false"
    @error="emit('error')"
  />
  <span v-if="remaining" class="video-time" aria-hidden="true">{{
    remaining
  }}</span>
  <span v-if="!playing && !suspended" class="video-play" aria-hidden="true">
    <Play :size="21" fill="currentColor" />
  </span>
</template>

<style scoped>
.video-preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  background: #080910;
}
.video-preview.single {
  object-fit: contain;
}
.video-time,
.video-play {
  position: absolute;
  color: #fff;
  background: rgb(0 0 0 / 54%);
  border-radius: 999px;
  pointer-events: none;
}
.video-time {
  top: 5px;
  left: 5px;
  padding: 2px 7px;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.video-play {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding-left: 2px;
}
</style>
