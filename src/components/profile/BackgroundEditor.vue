<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onBeforeUpdate,
  reactive,
  ref,
  watch,
} from "vue";
import {
  ArrowLeftRight,
  Check,
  ChevronRight,
  ChevronDown,
  Crop,
  Dices,
  ImagePlus,
  Minus,
  Pipette,
  Plus,
  RotateCw,
  Redo2,
  Trash2,
  Undo2,
} from "@lucide/vue";
import type {
  Banner,
  Background,
  ColorBackground,
  GradientBackground,
  PublicProfile,
} from "../../api";
import type {
  ProfileAvatarReader,
  ProfileBannerReader,
} from "../../messaging/profileAvatars";
import type { BannerCrop } from "../../messaging/media";
import SegmentedControl from "../SegmentedControl.vue";
import ColorPicker from "./ColorPicker.vue";
import GradientPresetGrid from "./GradientPresetGrid.vue";
import Masthead from "./Masthead.vue";
import QrArt from "./QrArt.vue";
import Section from "./Section.vue";
import SplitGlassSurface from "./SplitGlassSurface.vue";
import { colorMotion } from "./colorMotion.js";
import {
  BANNERS,
  DEFAULT_BACKGROUND,
  DEFAULT_GRADIENT,
  DEFAULT_QR_BACKGROUND,
  type BackgroundDraft,
  type BackgroundHistory,
  qrStyle,
} from "./background.ts";
import {
  addGradientColor,
  gradientFromColor,
  initialsGradients,
  randomColor,
  randomGradient,
  readAvatarGradients,
  removeGradientColor,
  sameGradient,
} from "./gradientPalette";

const props = defineProps<{
  profile: PublicProfile;
  readAvatar: ProfileAvatarReader;
  readBanner: ProfileBannerReader;
  initial?: Banner | null;
  initialDraft?: BackgroundDraft;
  qr?: boolean;
  link?: string;
  preview?: string;
  bannerSource?: { url: string; crop: BannerCrop };
  fileSelected?: boolean;
  canRecrop?: boolean;
  busy?: boolean;
  externalPreview?: boolean;
}>();
const emit = defineEmits<{
  save: [value: Banner];
  remove: [];
  file: [];
  drop: [file: File];
  saveFile: [];
  recrop: [];
  collection: [];
}>();
const controls = ref<HTMLElement>();
const colorPicker = ref<InstanceType<typeof ColorPicker>>();
const motion = colorMotion(controls);
const mode = ref<BackgroundDraft["mode"]>(
  props.fileSelected ||
    (!props.initialDraft &&
      (props.initial?.kind === "file" || props.initial?.kind === "collection"))
    ? "photo"
    : (props.initialDraft?.mode ??
        (props.initial?.kind === "color" ? "color" : "gradient")),
);
const color = ref<ColorBackground>(
  props.initialDraft?.color ??
    (props.initial?.kind === "color" ? props.initial : DEFAULT_BACKGROUND),
);
const gradient = ref<GradientBackground>(
  props.initialDraft?.gradient ??
    (props.initial?.kind === "gradient"
      ? props.initial
      : props.qr
        ? DEFAULT_QR_BACKGROUND
        : DEFAULT_GRADIENT),
);
const gradientInitialized = ref(
  props.initialDraft?.gradientInitialized ?? props.initial?.kind === "gradient",
);
const customizingGradient = ref(
  props.initialDraft?.customizingGradient ?? false,
);
const history = reactive<BackgroundHistory>({
  color: { past: [], future: [] },
  gradient: { past: [], future: [] },
  ...props.initialDraft?.history,
});

function equalBackground(a: Background, b: Background) {
  return a.kind === "gradient" && b.kind === "gradient"
    ? sameGradient(a, b)
    : a.kind === "color" &&
        b.kind === "color" &&
        a.color.toLowerCase() === b.color.toLowerCase();
}
function assignBackground(next: Background) {
  if (next.kind === "color") color.value = next;
  else {
    gradientInitialized.value = true;
    gradient.value = next;
  }
}
function commitBackground(next: Background) {
  const current = next.kind === "color" ? color.value : gradient.value;
  if (equalBackground(current, next)) return;
  const changes = history[next.kind];
  changes.past.push(current);
  if (changes.past.length > 40) changes.past.shift();
  changes.future.length = 0;
  assignBackground(next);
}
const value = computed<Background>({
  get: () => (mode.value === "gradient" ? gradient.value : color.value),
  set: commitBackground,
});
const currentHistory = computed(() => history[value.value.kind]);
function travelHistory(undo: boolean) {
  const changes = currentHistory.value;
  const next = (undo ? changes.past : changes.future).pop();
  if (!next) return;
  anglePreview.value = undefined;
  (undo ? changes.future : changes.past).push(value.value);
  assignBackground(next);
}
function historyKeys(event: KeyboardEvent) {
  if (
    activeColor.value >= 0 ||
    mode.value === "photo" ||
    event.defaultPrevented ||
    (!event.ctrlKey && !event.metaKey) ||
    event.altKey ||
    !(event.target instanceof Element) ||
    event.target.closest(
      "input:not([type='radio']):not([type='range']), textarea, [contenteditable='true']",
    )
  )
    return;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  event.preventDefault();
  travelHistory(key === "z" && !event.shiftKey);
}
const draft = computed<BackgroundDraft>(() => ({
  mode: mode.value,
  color: color.value,
  gradient: gradient.value,
  gradientInitialized: gradientInitialized.value,
  customizingGradient: customizingGradient.value,
  history,
}));
const modes = computed(() => [
  { value: "color" as const, label: "цвет" },
  { value: "gradient" as const, label: "градиент" },
  ...(!props.qr ? [{ value: "photo" as const, label: "фото" }] : []),
]);
const shades = [
  ["#656bd1", "#eeacc3", "сирень"],
  ["#305997", "#6bdece", "залив"],
  ["#61397e", "#e67686", "закат"],
  ["#156565", "#a6ce83", "хвоя"],
  ["#b54b3c", "#ffd37d", "янтарь"],
  ["#293253", "#9399c8", "сумерки"],
] as const;
const formats = [
  { value: "linear", label: "линия" },
  { value: "radial", label: "радиальный" },
  { value: "corners", label: "углы" },
] as const;
const activeColor = ref(-1),
  selectedColor = ref("");
const anglePreview = ref<number>();
const avatarOptions = ref<Awaited<ReturnType<typeof readAvatarGradients>>>([]);
const avatarLoading = ref(false);
const avatarError = ref("");
let avatarRequest: AbortController | undefined;
const avatarKey = computed(() => props.profile.avatar_key);
let avatarOptionsReady = false;
function cancelAvatarRequest() {
  avatarRequest?.abort();
  avatarRequest = undefined;
  avatarLoading.value = false;
}
watch([() => props.profile.user_id, avatarKey], () => {
  cancelAvatarRequest();
  avatarOptionsReady = false;
  avatarOptions.value = [];
  avatarError.value = "";
  if (mode.value === "gradient") void loadAvatarSuggestions();
});
watch(
  mode,
  (next) => {
    if (next === "gradient") void loadAvatarSuggestions();
    else cancelAvatarRequest();
    anglePreview.value = undefined;
  },
  { immediate: true },
);
onBeforeUnmount(cancelAvatarRequest);
function chooseGradient(next: GradientBackground) {
  anglePreview.value = undefined;
  gradientInitialized.value = true;
  value.value = next;
}
function chooseRandom() {
  chooseGradient(randomGradient());
}
function chooseRandomColor() {
  anglePreview.value = undefined;
  value.value = { kind: "color", color: randomColor() };
}
function showAvatarSuggestions(
  palettes: Awaited<ReturnType<typeof readAvatarGradients>>,
) {
  avatarOptions.value = palettes;
  if (
    !props.qr &&
    !gradientInitialized.value &&
    mode.value === "gradient" &&
    palettes.length
  )
    assignBackground(palettes[0].value);
}
async function loadAvatarSuggestions() {
  if (avatarOptionsReady || avatarLoading.value) return;
  avatarError.value = "";
  const userId = props.profile.user_id;
  const objectId = avatarKey.value;
  if (!objectId) {
    showAvatarSuggestions(initialsGradients(userId));
    avatarOptionsReady = true;
    return;
  }
  const controller = new AbortController();
  avatarRequest = controller;
  avatarLoading.value = true;
  try {
    const blob = await props.readAvatar(userId, objectId, controller.signal);
    const palettes = await readAvatarGradients(blob, controller.signal);
    controller.signal.throwIfAborted();
    if (!palettes.length) throw new Error("empty palette");
    showAvatarSuggestions(palettes);
    avatarOptionsReady = true;
  } catch {
    if (!controller.signal.aborted) {
      showAvatarSuggestions(initialsGradients(userId));
      avatarError.value = "фото недоступно, цвета подобраны по инициалам";
    }
  } finally {
    if (avatarRequest === controller) {
      avatarLoading.value = false;
      avatarRequest = undefined;
    }
  }
}
const colors = computed(() =>
  value.value.kind === "gradient"
    ? value.value.colors
    : value.value.kind === "color"
      ? [value.value.color]
      : [],
);
const format = computed(() =>
  value.value.kind === "gradient" ? value.value.format : "linear",
);
const angle = computed(() =>
  value.value.kind === "gradient" ? value.value.angle : 90,
);
const displayedAngle = computed(() => anglePreview.value ?? angle.value);
const draftValue = computed<Banner>(() =>
  activeColor.value < 0
    ? value.value.kind === "gradient" && anglePreview.value !== undefined
      ? { ...value.value, angle: anglePreview.value }
      : value.value
    : value.value.kind === "color"
      ? { kind: "color", color: selectedColor.value }
      : value.value.kind === "gradient"
        ? {
            ...value.value,
            colors: colors.value.map((color, i) =>
              i === activeColor.value ? selectedColor.value : color,
            ),
          }
        : value.value,
);
const previewProfile = computed(() => ({
  ...props.profile,
  banner:
    mode.value === "photo"
      ? props.fileSelected
        ? null
        : props.initial?.kind === "file" || props.initial?.kind === "collection"
          ? props.initial
          : null
      : draftValue.value,
}));
const photo = computed(
  () =>
    mode.value === "photo" &&
    (!!props.preview || !!previewProfile.value.banner),
);
const bannerAction = computed<"crop" | "choose" | undefined>(() => {
  if (mode.value !== "photo") return;
  if (photo.value && (props.fileSelected || props.canRecrop)) return "crop";
  if (!photo.value) return "choose";
});
const dirty = computed(() => {
  if (mode.value === "photo") return !!props.fileSelected;
  const initial = props.initial ?? (props.qr ? DEFAULT_QR_BACKGROUND : null);
  return (
    !initial ||
    (initial.kind !== "color" && initial.kind !== "gradient") ||
    !equalBackground(initial, value.value)
  );
});
const qrBackground = computed<Background>(() =>
  draftValue.value.kind === "color" || draftValue.value.kind === "gradient"
    ? draftValue.value
    : DEFAULT_BACKGROUND,
);
function changeMode(next: string) {
  if (next !== "color" && next !== "gradient" && next !== "photo") return;
  if (
    next === "gradient" &&
    !gradientInitialized.value &&
    mode.value === "color"
  ) {
    gradient.value = gradientFromColor(color.value.color, gradient.value.angle);
    gradientInitialized.value = true;
  }
  mode.value = next;
}
const controlPositions = new WeakMap<
  Element,
  { top: number; left: number; width: number; height: number }
>();
const pinnedControls = new WeakSet<Element>();
function snapshotControls() {
  const stack = controls.value?.querySelector(".banner-control-stack");
  if (!stack) return;
  const origin = stack.getBoundingClientRect();
  for (const child of stack.children) {
    if (!(child instanceof HTMLElement) || pinnedControls.has(child)) continue;
    const rect = child.getBoundingClientRect();
    controlPositions.set(child, {
      top: rect.top - origin.top,
      left: rect.left - origin.left,
      width: rect.width,
      height: rect.height,
    });
  }
}
onBeforeUpdate(snapshotControls);
function pinLeavingControl(element: Element) {
  if (!(element instanceof HTMLElement)) return;
  const position = controlPositions.get(element);
  Object.assign(element.style, {
    position: "absolute",
    top: `${position?.top ?? element.offsetTop}px`,
    left: `${position?.left ?? element.offsetLeft}px`,
    width: `${position?.width ?? element.offsetWidth}px`,
    height: `${position?.height ?? element.offsetHeight}px`,
    margin: "0",
    pointerEvents: "none",
  });
  element.inert = true;
  pinnedControls.add(element);
}
function restoreControl(element: Element) {
  if (!(element instanceof HTMLElement)) return;
  for (const property of [
    "position",
    "top",
    "left",
    "width",
    "height",
    "margin",
    "pointer-events",
  ])
    element.style.removeProperty(property);
  element.inert = false;
  pinnedControls.delete(element);
}
function updateGradient(change: Partial<GradientBackground>) {
  if (value.value.kind === "gradient")
    value.value = { ...value.value, ...change };
}
function changeAngle(event: Event, commit = false) {
  const input = event.currentTarget as HTMLInputElement;
  if (!Number.isFinite(input.valueAsNumber)) {
    anglePreview.value = undefined;
    if (commit) input.value = String(angle.value);
    return;
  }
  const next = Math.min(359, Math.max(0, Math.round(input.valueAsNumber)));
  gradientInitialized.value = true;
  if (commit) {
    anglePreview.value = undefined;
    updateGradient({ angle: next });
    input.value = String(next);
  } else anglePreview.value = next;
}
function openColor(index: number) {
  if (mode.value === "gradient") gradientInitialized.value = true;
  motion.remember(String(index));
  selectedColor.value = colors.value[index];
  activeColor.value = index;
}
function applyColor() {
  const index = activeColor.value;
  if (value.value.kind === "color")
    value.value = { kind: "color", color: selectedColor.value };
  else if (value.value.kind === "gradient")
    updateGradient({
      colors: colors.value.map((color, i) =>
        i === index ? selectedColor.value : color,
      ),
    });
  closePicker();
}
function closePicker() {
  const index = activeColor.value;
  if (index < 0) return false;
  activeColor.value = -1;
  void nextTick(() =>
    controls.value
      ?.querySelector<HTMLElement>(`[data-pick="${index}"]`)
      ?.focus({ preventScroll: true }),
  );
  return true;
}
function save() {
  if (mode.value === "photo" && props.fileSelected) emit("saveFile");
  else if (mode.value !== "photo") emit("save", value.value);
}
function drop(event: DragEvent) {
  const file = event.dataTransfer?.files[0];
  if (!props.qr && file) emit("drop", file);
}
defineExpose({ closePicker, dirty, draft, previewProfile, bannerAction, mode });
</script>
<template>
  <div
    ref="controls"
    class="body-stack banner-editor"
    :class="{ picking: activeColor >= 0 }"
    @dragover.prevent
    @drop.prevent="drop"
    @keydown="historyKeys"
  >
    <QrArt
      v-if="qr && link"
      :settings="qrStyle(qrBackground)"
      :link="link"
      :nick="profile.username ?? ''"
    />
    <Masthead
      v-else-if="!qr && !externalPreview && (mode !== 'photo' || photo)"
      :profile="previewProfile"
      :read-avatar="readAvatar"
      :read-banner="readBanner"
      :banner-preview="mode === 'photo' ? preview : undefined"
      :banner-source="mode === 'photo' ? bannerSource : undefined"
    >
      <template #art-control
        ><button
          v-if="mode === 'photo' && (fileSelected || canRecrop)"
          class="picture-control"
          aria-label="изменить кадр"
          title="изменить кадр"
          @click="emit('recrop')"
          data-profile-focus="recrop-banner"
        >
          <Crop /></button
      ></template>
    </Masthead>
    <button
      v-else-if="!qr && !externalPreview"
      class="wide-image no-image"
      data-profile-focus="choose-banner"
      @click="emit('file')"
    >
      <ImagePlus />выбрать изображение
    </button>
    <Section
      class="banner-controls"
      :data-mode="mode"
      :data-colors="colors.length"
      :data-format="format"
      :data-customizing="customizingGradient"
      :data-avatar-options="avatarOptions.length"
      :data-avatar-error="!!avatarError"
      :data-picking="activeColor >= 0"
      :data-picker-invalid="activeColor >= 0 && colorPicker?.valid === false"
      animate-height
    >
      <Transition :css="false" @enter="motion.enter" @leave="motion.leave">
        <ColorPicker
          v-if="activeColor >= 0"
          key="picker"
          ref="colorPicker"
          :label="mode === 'color' ? 'свой цвет' : `цвет ${activeColor + 1}`"
          :value="selectedColor"
          @preview="selectedColor = $event"
          @accept="applyColor"
        />
        <div v-else key="options" class="banner-options">
          <TransitionGroup
            tag="div"
            name="banner-control"
            class="banner-control-stack"
            @before-leave="pinLeavingControl"
            @leave-cancelled="restoreControl"
          >
            <SegmentedControl
              key="mode"
              keyboard
              :label="qr ? 'фон qr-кода' : 'фон баннера'"
              :options="modes"
              :model-value="mode"
              @update:model-value="changeMode"
            />
            <template v-if="mode === 'photo'"
              ><div key="file" class="center">
                <button
                  v-if="photo"
                  class="primary"
                  data-ui-button="primary"
                  @click="emit('file')"
                  data-profile-focus="choose-banner"
                >
                  <ImagePlus />заменить баннер
                </button>
                <p class="hint">
                  выбери файл или перетащи его сюда. поддерживаются
                  анимированные gif и webp.
                </p>
              </div>
              <button
                key="collection"
                class="row collection-link"
                aria-label="коллекция"
                @click="emit('collection')"
                data-profile-focus="collection"
              >
                <span class="fan" aria-hidden="true"
                  ><img
                    v-for="entry in BANNERS.slice(1, 4)"
                    :key="entry.key"
                    :src="`/profile-banners/${entry.key}.svg`"
                    alt="" /></span
                ><span>коллекция</span><small>{{ BANNERS.length }}</small
                ><ChevronRight class="chevron" /></button
            ></template>
            <template v-else>
              <div
                v-if="mode === 'color'"
                key="palettes"
                class="palettes"
                role="group"
                aria-label="палитры"
              >
                <button
                  v-for="entry in shades"
                  :key="entry[0]"
                  class="swatch"
                  type="button"
                  :aria-label="entry[2]"
                  :aria-pressed="color.color === entry[0]"
                  @click="value = { kind: 'color', color: entry[0] }"
                >
                  <span
                    class="swatch-tile"
                    :style="{ background: entry[0] }"
                  /><span
                    v-if="color.color === entry[0]"
                    class="choice-check swatch-mark"
                    ><Check
                  /></span>
                </button>
              </div>
              <GradientPresetGrid
                v-if="mode === 'gradient'"
                key="avatar-presets"
                :options="avatarOptions"
                :model-value="gradient"
                :loading="avatarLoading"
                label="градиенты под аватарку"
                @select="chooseGradient"
              />
              <p
                v-if="mode === 'gradient' && avatarError"
                key="avatar-error"
                class="hint"
                role="status"
              >
                {{ avatarError }}
              </p>
              <div key="history" class="gradient-manual-toolbar">
                <button
                  v-if="mode === 'gradient'"
                  type="button"
                  class="row gradient-manual-toggle"
                  data-ui-button="secondary"
                  aria-label="настроить градиент"
                  aria-controls="gradient-manual-controls"
                  :aria-expanded="customizingGradient"
                  @click="customizingGradient = !customizingGradient"
                >
                  <span class="gradient-manual-label"
                    ><span class="gradient-manual-long">настроить градиент</span
                    ><span class="gradient-manual-short">настроить</span></span
                  ><ChevronDown class="chevron" />
                </button>
                <button
                  v-else
                  type="button"
                  class="tint stop"
                  aria-label="свой цвет"
                  data-pick="0"
                  @click="openColor(0)"
                >
                  <span
                    class="custom-sample"
                    :style="{ background: colors[0] }"
                  /><span class="color-label">свой цвет</span
                  ><Pipette aria-hidden="true" />
                </button>
                <div class="gradient-history">
                  <button
                    class="round"
                    type="button"
                    data-ui-button="icon"
                    :aria-label="
                      mode === 'gradient'
                        ? 'случайный градиент'
                        : 'случайный цвет'
                    "
                    :title="
                      mode === 'gradient'
                        ? 'случайный градиент'
                        : 'случайный цвет'
                    "
                    @click="
                      mode === 'gradient' ? chooseRandom() : chooseRandomColor()
                    "
                  >
                    <Dices />
                  </button>
                  <button
                    class="round"
                    type="button"
                    data-ui-button="icon"
                    aria-label="отменить правку"
                    title="отменить (Ctrl+Z)"
                    :disabled="!currentHistory.past.length"
                    @click="travelHistory(true)"
                  >
                    <Undo2 />
                  </button>
                  <button
                    class="round"
                    type="button"
                    data-ui-button="icon"
                    aria-label="повторить правку"
                    title="повторить (Ctrl+Shift+Z)"
                    :disabled="!currentHistory.future.length"
                    @click="travelHistory(false)"
                  >
                    <Redo2 />
                  </button>
                </div>
              </div>
              <div
                v-if="mode === 'gradient' && customizingGradient"
                key="manual"
                id="gradient-manual-controls"
                class="gradient-manual-controls"
              >
                <SegmentedControl
                  keyboard
                  label="форма градиента"
                  :options="formats"
                  :model-value="format"
                  class="formats"
                  @update:model-value="updateGradient({ format: $event })"
                />
                <div v-if="format === 'linear'" class="gradient-angle">
                  <label for="gradient-angle" class="profile-control-heading"
                    >угол</label
                  >
                  <input
                    id="gradient-angle"
                    class="gradient-angle-slider"
                    type="range"
                    min="0"
                    max="359"
                    step="1"
                    :value="displayedAngle"
                    @input="changeAngle($event)"
                    @change="changeAngle($event, true)"
                  />
                  <input
                    class="gradient-angle-value"
                    data-ui-field="text"
                    type="number"
                    min="0"
                    max="359"
                    step="1"
                    :value="displayedAngle"
                    aria-label="угол в градусах"
                    @change="changeAngle($event, true)"
                    @keydown.enter.prevent="changeAngle($event, true)"
                  />
                  <span aria-hidden="true">°</span>
                </div>
                <div class="stop-controls">
                  <div class="profile-control-heading stop-title">
                    <span>цвета</span>
                    <div class="gradient-transform">
                      <button
                        class="round"
                        data-ui-button="icon"
                        aria-label="поменять цвета местами"
                        title="поменять цвета местами"
                        @click="
                          updateGradient({ colors: [...colors].reverse() })
                        "
                      >
                        <ArrowLeftRight />
                      </button>
                      <button
                        class="round"
                        data-ui-button="icon"
                        aria-label="повернуть градиент"
                        title="повернуть градиент"
                        :disabled="format === 'radial'"
                        @click="
                          updateGradient({
                            angle:
                              (angle + (format === 'corners' ? 90 : 45)) % 360,
                          })
                        "
                      >
                        <RotateCw />
                      </button>
                    </div>
                    <div
                      class="split-actions"
                      :class="{ 'is-split': colors.length > 2 }"
                    >
                      <SplitGlassSurface />
                      <button
                        class="round split-minus"
                        data-ui-button="icon"
                        :aria-label="
                          format === 'corners'
                            ? 'убрать последний цвет'
                            : 'убрать последний промежуточный цвет'
                        "
                        :title="
                          format === 'corners'
                            ? 'убрать последний цвет'
                            : 'убрать промежуточный цвет'
                        "
                        :disabled="colors.length <= 2"
                        :aria-hidden="colors.length <= 2"
                        @click="
                          updateGradient({
                            colors: removeGradientColor(gradient),
                          })
                        "
                      >
                        <Minus />
                      </button>
                      <button
                        class="round split-plus"
                        data-ui-button="icon"
                        aria-label="добавить цвет"
                        :disabled="colors.length >= 4"
                        @click="
                          updateGradient({ colors: addGradientColor(gradient) })
                        "
                      >
                        <Plus />
                      </button>
                    </div>
                  </div>
                  <TransitionGroup
                    tag="div"
                    name="banner-control"
                    class="custom-colors gradient-colors"
                    role="group"
                    aria-label="цвета градиента"
                    @before-leave="pinLeavingControl"
                    @leave-cancelled="restoreControl"
                  >
                    <button
                      v-for="(color, i) in colors"
                      :key="i"
                      class="tint stop"
                      :data-pick="i"
                      :aria-label="`цвет ${i + 1}`"
                      @click="openColor(i)"
                    >
                      <span
                        class="custom-sample"
                        :style="{ background: color }"
                      /><span class="color-label">цвет {{ i + 1 }}</span
                      ><Pipette aria-hidden="true" />
                    </button>
                  </TransitionGroup>
                </div>
              </div>
            </template>
            <button
              key="remove"
              v-if="!qr && initial"
              class="row danger"
              @click="emit('remove')"
            >
              <Trash2 /><span>удалить баннер</span>
            </button>
          </TransitionGroup>
        </div>
      </Transition>
    </Section>
    <footer
      v-if="activeColor >= 0 || mode !== 'photo' || fileSelected"
      class="action-dock"
      :class="{ 'picker-actions': activeColor >= 0 }"
    >
      <template v-if="activeColor >= 0">
        <button data-ui-button="secondary" type="button" @click="closePicker">
          отмена
        </button>
        <button
          class="primary"
          data-ui-button="primary"
          type="button"
          :disabled="!colorPicker?.valid"
          @click="applyColor"
        >
          готово
        </button>
      </template>
      <button
        v-else
        class="primary"
        data-ui-button="primary"
        type="button"
        :disabled="!dirty || busy"
        @click="save"
      >
        {{ qr ? "сохранить фон" : "сохранить баннер" }}
      </button>
    </footer>
  </div>
</template>
