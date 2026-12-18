<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  Check,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Volume1,
  Volume2,
  VolumeX,
} from "@lucide/vue";
import { videoTime } from "../ui/videoTime";

defineProps<{ src: string; label: string }>();
const emit = defineEmits<{ ready: []; error: [] }>();
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const HIDE_DELAY = 2400;
const SEEK_SECONDS = 5;

const root = ref<HTMLElement>();
const video = ref<HTMLVideoElement>();
const rateButton = ref<HTMLButtonElement>();
const width = ref(640);
const ratio = ref(16 / 9);
const duration = ref(0);
const position = ref(0);
const playing = ref(false);
const volume = ref(1);
const muted = ref(false);
const rate = ref(1);
const ratesOpen = ref(false);
const fullscreen = ref(false);
const pip = ref(false);
const visible = ref(true);
const notice = ref("");
const canPip =
  document.pictureInPictureEnabled &&
  "requestPictureInPicture" in HTMLVideoElement.prototype;
const canExpand =
  document.fullscreenEnabled ||
  "webkitEnterFullscreen" in HTMLVideoElement.prototype;
const silent = computed(() => muted.value || volume.value === 0);
const playLabel = computed(() => (playing.value ? "пауза" : "воспроизвести"));
const soundLabel = computed(() =>
  silent.value ? "включить звук" : "выключить звук",
);
const screenLabel = computed(() =>
  fullscreen.value ? "выйти из полноэкранного режима" : "на весь экран",
);
const elapsed = computed(() => videoTime(position.value));
const total = computed(() => videoTime(duration.value));
let hideTimer: number | undefined;
let hovering = false;
let resumeAfterSeek = false;

function reveal() {
  visible.value = true;
  window.clearTimeout(hideTimer);
  if (playing.value && !hovering && !ratesOpen.value) {
    hideTimer = window.setTimeout(() => {
      visible.value = false;
      notice.value = "";
    }, HIDE_DELAY);
  }
}

function playbackChanged() {
  playing.value = !!video.value && !video.value.paused;
  reveal();
}

function metadata() {
  const el = video.value!;
  if (!el.videoWidth || !el.videoHeight) return emit("error");
  width.value = el.videoWidth;
  ratio.value = el.videoWidth / el.videoHeight;
  soundChanged();
}

function syncDuration() {
  const seconds = video.value?.duration;
  duration.value = seconds && Number.isFinite(seconds) ? seconds : 0;
}

function play() {
  void video.value?.play().catch(() => {
    // Если браузер запретил автозапуск, оставляем доступной кнопку запуска.
    playbackChanged();
  });
}

function togglePlay() {
  if (video.value?.paused) play();
  else video.value?.pause();
}

function clickFrame(event: MouseEvent) {
  if (ratesOpen.value) {
    ratesOpen.value = false;
    reveal();
  } else if (playing.value && (event as PointerEvent).pointerType === "touch") {
    if (visible.value) visible.value = false;
    else reveal();
  } else togglePlay();
}

function seek(seconds: number) {
  if (!video.value || !duration.value) return;
  position.value = Math.max(0, Math.min(duration.value, seconds));
  video.value.currentTime = position.value;
}

function beginSeek(event: PointerEvent) {
  (event.currentTarget as HTMLInputElement).setPointerCapture(event.pointerId);
  resumeAfterSeek = playing.value;
  video.value?.pause();
}

function finishSeek() {
  if (resumeAfterSeek) play();
  resumeAfterSeek = false;
}

function soundChanged() {
  const el = video.value!;
  volume.value = el.volume;
  muted.value = el.muted;
}

function setVolume(value: number) {
  const el = video.value!;
  el.volume = Math.min(1, Math.max(0, value));
  el.muted = el.volume === 0;
  soundChanged();
}

function toggleSound() {
  const el = video.value!;
  if (!el.volume) el.volume = 1;
  el.muted = !silent.value;
  soundChanged();
}

function toggleRates() {
  ratesOpen.value = !ratesOpen.value;
  reveal();
}

function pressControl(event: PointerEvent) {
  notice.value = "";
  if (
    event.target instanceof Element &&
    !event.target.closest(".video-rate, .video-rates")
  ) {
    ratesOpen.value = false;
    reveal();
  }
}

function selectRate(value: number) {
  video.value!.playbackRate = value;
  rate.value = value;
  ratesOpen.value = false;
  rateButton.value?.focus({ preventScroll: true });
  reveal();
}

async function togglePip() {
  try {
    if (document.pictureInPictureElement === video.value)
      await document.exitPictureInPicture();
    else await video.value?.requestPictureInPicture();
  } catch {
    notice.value = "картинка в картинке недоступна";
  }
  reveal();
}

function syncScreen() {
  fullscreen.value = document.fullscreenElement === root.value;
  reveal();
}

async function toggleScreen() {
  try {
    if (fullscreen.value) await document.exitFullscreen();
    else if (document.fullscreenEnabled) await root.value?.requestFullscreen();
    else
      (
        video.value as HTMLVideoElement & { webkitEnterFullscreen(): void }
      ).webkitEnterFullscreen();
  } catch {
    notice.value = "не удалось открыть видео на весь экран";
  }
  reveal();
}

function keydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing)
    return;
  if (ratesOpen.value) {
    if (event.key === "Escape") selectRate(rate.value);
    else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const buttons = [
        ...root.value!.querySelectorAll<HTMLButtonElement>(".rate-option"),
      ];
      const active = buttons.findIndex((b) => b === document.activeElement);
      const index = active < 0 ? RATES.indexOf(rate.value) : active;
      buttons[
        (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) %
          buttons.length
      ]?.focus();
    } else return;
  } else if (
    event.code === "Space" &&
    !(event.target instanceof HTMLButtonElement)
  )
    togglePlay();
  else if (event.code === "KeyM") toggleSound();
  else if (event.code === "KeyF" && canExpand) void toggleScreen();
  else if (event.key === "ArrowRight") seek(position.value + SEEK_SECONDS);
  else if (event.key === "ArrowLeft") seek(position.value - SEEK_SECONDS);
  else if (event.key === "ArrowUp") setVolume(volume.value + 0.05);
  else if (event.key === "ArrowDown") setVolume(volume.value - 0.05);
  else if (event.key === "Home") seek(0);
  else if (event.key === "End") seek(duration.value);
  else return;
  event.preventDefault();
  reveal();
}

function hoverControls(event: PointerEvent, inside: boolean) {
  if (event.pointerType !== "mouse") return;
  hovering = inside;
  reveal();
}

onMounted(() => {
  document.addEventListener("fullscreenchange", syncScreen);
  root.value?.focus({ preventScroll: true });
  play();
});
onBeforeUnmount(() => {
  window.clearTimeout(hideTimer);
  document.removeEventListener("fullscreenchange", syncScreen);
  video.value?.pause();
  if (document.pictureInPictureElement === video.value)
    void document.exitPictureInPicture().catch(() => {});
});
</script>

<template>
  <div
    ref="root"
    class="video-player"
    :class="{ idle: !visible }"
    :style="{ '--frame-width': width + 'px', '--frame-ratio': ratio }"
    role="group"
    :aria-label="label"
    tabindex="-1"
    @keydown.stop="keydown"
    @pointermove="$event.pointerType === 'mouse' && reveal()"
  >
    <div class="video-viewport">
      <div class="video-picture">
        <video
          ref="video"
          :src="src"
          :aria-label="label"
          playsinline
          tabindex="-1"
          @click="clickFrame"
          @dblclick.prevent="canExpand && toggleScreen()"
          @loadedmetadata="metadata"
          @loadeddata="emit('ready')"
          @durationchange="syncDuration"
          @timeupdate="position = video?.currentTime ?? 0"
          @play="playbackChanged"
          @pause="playbackChanged"
          @volumechange="soundChanged"
          @enterpictureinpicture="pip = true"
          @leavepictureinpicture="pip = false"
          @error="emit('error')"
        />
        <canvas class="preview-frame" width="0" height="0" aria-hidden="true" />
      </div>
    </div>
    <div
      class="video-controls"
      @pointerenter="hoverControls($event, true)"
      @pointerleave="hoverControls($event, false)"
      @pointerdown="pressControl"
    >
      <span v-if="notice" class="player-notice" role="status">{{
        notice
      }}</span>
      <input
        class="video-seek"
        type="range"
        tabindex="-1"
        aria-label="перемотка"
        :aria-valuetext="elapsed + ' из ' + total"
        :disabled="!duration"
        min="0"
        :max="duration"
        step="any"
        :value="position"
        :style="{
          '--fill': (duration ? (position / duration) * 100 : 0) + '%',
        }"
        @pointerdown="beginSeek"
        @lostpointercapture="finishSeek"
        @input="seek(($event.target as HTMLInputElement).valueAsNumber)"
      />
      <div class="video-toolbar">
        <button
          type="button"
          class="video-action"
          data-ui-button="icon"
          tabindex="-1"
          :aria-label="playLabel"
          :title="playLabel"
          @click="togglePlay"
        >
          <component
            :is="playing ? Pause : Play"
            :size="20"
            fill="currentColor"
            aria-hidden="true"
          />
        </button>
        <div class="video-sound">
          <button
            type="button"
            class="video-action"
            data-ui-button="icon"
            tabindex="-1"
            :aria-label="soundLabel"
            :title="soundLabel"
            @click="toggleSound"
          >
            <component
              :is="silent ? VolumeX : volume < 0.5 ? Volume1 : Volume2"
              :size="21"
              aria-hidden="true"
            />
          </button>
          <div class="volume-popover">
            <input
              type="range"
              class="video-volume"
              tabindex="-1"
              aria-label="громкость"
              min="0"
              max="1"
              step="0.01"
              :value="silent ? 0 : volume"
              :aria-valuetext="Math.round((silent ? 0 : volume) * 100) + '%'"
              :style="{ '--fill': (silent ? 0 : volume * 100) + '%' }"
              @input="
                setVolume(($event.target as HTMLInputElement).valueAsNumber)
              "
            />
          </div>
        </div>
        <span class="video-clock" :class="{ long: duration >= 3600 }"
          >{{ elapsed }}<span> / {{ total }}</span></span
        >
        <button
          ref="rateButton"
          type="button"
          class="video-action video-rate"
          data-ui-button="icon"
          tabindex="-1"
          aria-label="скорость воспроизведения"
          title="скорость воспроизведения"
          :aria-expanded="ratesOpen"
          @click="toggleRates"
        >
          {{ rate }}x
        </button>
        <button
          v-if="canPip"
          type="button"
          class="video-action video-pip"
          data-ui-button="icon"
          tabindex="-1"
          aria-label="картинка в картинке"
          title="картинка в картинке"
          :aria-pressed="pip"
          @click="togglePip"
        >
          <PictureInPicture2 :size="22" aria-hidden="true" />
        </button>
        <button
          v-if="canExpand"
          type="button"
          class="video-action"
          data-ui-button="icon"
          tabindex="-1"
          :aria-label="screenLabel"
          :title="screenLabel"
          @click="toggleScreen"
        >
          <component
            :is="fullscreen ? Minimize : Maximize"
            :size="20"
            aria-hidden="true"
          />
        </button>
      </div>
      <div
        v-if="ratesOpen"
        role="group"
        aria-label="скорость"
        class="video-rates"
      >
        <button
          v-for="value in RATES"
          :key="value"
          class="rate-option"
          type="button"
          tabindex="-1"
          data-ui-button="icon"
          :aria-pressed="value === rate"
          @click="selectRate(value)"
        >
          <Check v-if="value === rate" :size="16" aria-hidden="true" />
          {{ value }}x
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.video-player {
  position: relative;
  width: min(
    100%,
    max(296px, var(--frame-width)),
    calc(100cqh * var(--frame-ratio))
  );
  aspect-ratio: var(--frame-ratio);
  min-width: 0;
  min-height: 0;
  color: #fff;
  background-color: #000;
  container: player / inline-size;
  --player-accent: #9179ed;
}
.video-player:fullscreen {
  width: 100%;
  height: 100%;
}
.video-viewport {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.video-picture {
  position: relative;
  width: 100%;
  height: 100%;
  transform-origin: center;
  transform: translate3d(var(--media-zoom-x, 0px), var(--media-zoom-y, 0px), 0)
    scale(var(--media-zoom-scale, 1));
  touch-action: none;
}
.video-player video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  cursor: pointer;
  touch-action: none;
}
.preview-frame {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  opacity: 0;
}
.video-controls {
  position: absolute;
  z-index: 1;
  inset: auto 0 0;
  padding: 0 8px 8px;
  background-color: rgb(0 0 0 / 30%);
  backdrop-filter: blur(7px);
  text-shadow: 0 1px 3px #0008;
}
.video-player:fullscreen .video-controls {
  padding-bottom: max(8px, env(safe-area-inset-bottom));
  padding-inline: max(8px, env(safe-area-inset-left))
    max(8px, env(safe-area-inset-right));
}
.idle video {
  cursor: none;
}
.idle .video-controls {
  opacity: 0;
  pointer-events: none;
}
.video-toolbar {
  display: flex;
  align-items: center;
  min-width: 0;
}
.video-controls .video-action,
.video-controls .rate-option {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 44px;
  height: 44px;
  padding: 0;
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  background-color: transparent;
  text-shadow: inherit;
}
.video-action svg {
  filter: drop-shadow(0 1px 2px #0004);
}
.video-controls button:focus-visible,
.video-controls input:focus-visible {
  outline: 2px solid #fff;
  outline-offset: -2px;
}
.video-action[aria-pressed="true"],
.video-action[aria-expanded="true"] {
  background-color: #ffffff24;
}
.video-clock {
  padding-left: 5px;
  font-size: 13px;
  font-weight: 500;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.video-rate {
  margin-left: auto;
}
.video-controls input {
  display: block;
  appearance: none;
  background: transparent;
  padding: 0;
  border: none;
  margin: 0;
  cursor: pointer;
  touch-action: none;
  accent-color: var(--player-accent);
  --track: linear-gradient(
    to right,
    var(--player-accent) var(--fill),
    #ffffffd9 var(--fill)
  );
}
.video-controls .video-seek {
  width: calc(100% - 12px);
  height: 20px;
  margin-inline: 6px;
}
.video-controls input::-webkit-slider-runnable-track {
  height: 6px;
  background: var(--track);
  border-radius: 6px;
}
.video-controls input::-moz-range-track {
  height: 6px;
  background: var(--track);
  border-radius: 6px;
}
.video-controls input::-webkit-slider-thumb {
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -4px;
  border-radius: 50%;
  background: var(--player-accent);
}
.video-controls input::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: none;
  border-radius: 50%;
  background: var(--player-accent);
}
.video-sound {
  position: relative;
}
.video-rates,
.volume-popover,
.player-notice {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 8px;
  padding: 5px;
  border-radius: 12px;
  background-color: rgb(23 23 30 / 94%);
  box-shadow: 0 4px 18px #0004;
  font-size: 13px;
}
.video-rates {
  width: 128px;
  max-width: calc(100% - 16px);
  max-height: min(314px, 42dvh);
  overflow: auto;
  overscroll-behavior: contain;
  touch-action: pan-y;
}
.video-controls .rate-option {
  width: 100%;
  justify-content: flex-end;
  gap: 14px;
  padding: 0 18px;
  border-radius: 8px;
}
.rate-option[aria-pressed="true"] {
  color: #c7baff;
}
.player-notice {
  padding: 8px 12px;
}
.volume-popover {
  display: none;
  bottom: 100%;
  left: -20px;
  right: auto;
  padding: 4px 12px;
}
.video-volume {
  width: 98px;
  height: 32px;
}
@media (hover: hover) and (pointer: fine) {
  .video-controls button:hover {
    background-color: #ffffff24;
  }
  .video-sound:hover .volume-popover,
  .video-sound:focus-within .volume-popover:active {
    display: block;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .video-controls {
    transition: opacity 160ms ease-out;
  }
  .video-action {
    transition: background-color 140ms ease-out;
  }
}
@media (pointer: coarse) {
  .video-controls .video-seek {
    height: 32px;
  }
}
@container player (width < 340px) {
  .video-controls {
    padding-inline: 2px;
  }
  .video-controls .video-action {
    min-width: 40px;
    width: 40px;
  }
  .video-clock {
    font-size: 11px;
    padding-left: 0;
  }
}
@container player (width < 360px) {
  .video-clock.long span {
    display: none;
  }
}
@container player (250px <= width < 285px) {
  .video-clock span {
    display: none;
  }
}
@container player (width < 250px) {
  .video-controls {
    width: min(300px, 100dvw - 24px);
    left: 50%;
    right: auto;
    transform: translateX(-50%);
    border-radius: 14px;
    background-color: rgb(24 24 30 / 74%);
  }
}
</style>
