<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { Check, Crop, ImageOff } from "@lucide/vue";
import type { PublicProfile } from "../../api";
import type {
  ProfileAvatarReader,
  ProfileBannerReader,
} from "../../messaging/profileAvatars";
import SegmentedControl from "../SegmentedControl.vue";
import Masthead from "./Masthead.vue";
import { BANNERS } from "./background.ts";
import { motionMilliseconds } from "../../ui/motion";
const props = defineProps<{
  profile: PublicProfile;
  readAvatar: ProfileAvatarReader;
  readBanner: ProfileBannerReader;
  selection?: string;
}>();
const emit = defineEmits<{
  save: [key: string];
  frame: [key: string];
  select: [key: string];
}>();
const banner = props.profile.banner;
const initial =
  BANNERS.find((item) => item.key === props.selection) ??
  (banner?.kind === "collection"
    ? BANNERS.find((item) => item.key === banner.key)
    : undefined);
const category = ref<"art" | "memes">(initial?.meme ? "memes" : "art");
const chosen = ref({
  art: initial && !initial.meme ? initial.key : BANNERS[0].key,
  memes: initial?.meme ? initial.key : BANNERS[10].key,
});
const selected = computed(() => chosen.value[category.value]);
watch(selected, (key) => emit("select", key));
const items = computed(() =>
  BANNERS.filter((item) => item.meme === (category.value === "memes")),
);

type Tile = {
  status: "loading" | "ready" | "failed";
  complete: () => void;
};
const tiles = reactive(new Map<string, Tile>());
const grid = ref<HTMLElement>();
const BATCH_SIZE = 2;

watch(
  items,
  (list, previous, cleanup) => {
    tiles.clear();
    let frame = 0;
    let timer = 0;
    let offset = 0;
    let stopped = false;

    function nextBatch() {
      if (stopped) return;
      const batch = list.slice(offset, offset + BATCH_SIZE);
      offset += batch.length;
      let remaining = batch.length;
      for (const item of batch) {
        tiles.set(item.key, {
          status: "loading",
          complete() {
            if (--remaining === 0 && !stopped && offset < list.length)
              timer = window.setTimeout(nextBatch, 100);
          },
        });
      }
    }

    // Сначала отрисовываем сетку с заполнителями и начинаем переход экрана.
    // Следующая пара изображений загружается после декодирования предыдущей.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const pageDuration = grid.value
          ? motionMilliseconds(
              getComputedStyle(grid.value),
              "--chat-motion-page",
            )
          : 320;
        const delay = previous ? 150 : pageDuration;
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
        timer = window.setTimeout(nextBatch, reduce ? 0 : delay);
      });
    });
    cleanup(() => {
      stopped = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    });
  },
  { immediate: true, flush: "post" },
);

async function finishTile(key: string, event: Event) {
  const tile = tiles.get(key);
  if (!tile || tile.status !== "loading") return;
  let ready = event.type === "load";
  if (ready) {
    try {
      await (event.currentTarget as HTMLImageElement).decode();
    } catch {
      ready = false;
    }
  }
  if (tiles.get(key) !== tile || tile.status !== "loading") return;
  tile.status = ready ? "ready" : "failed";
  tile.complete();
}
</script>
<template>
  <div class="body-stack collection">
    <Masthead
      :profile="{ ...profile, banner: { kind: 'collection', key: selected } }"
      :read-avatar="readAvatar"
      :read-banner="readBanner"
      ><template #art-control
        ><button
          class="picture-control"
          aria-label="изменить кадр"
          title="изменить кадр"
          data-profile-focus="recrop-collection"
          @click="emit('frame', selected)"
        >
          <Crop /></button></template
    ></Masthead>
    <SegmentedControl
      keyboard
      label="раздел коллекции"
      :model-value="category"
      :options="[
        { value: 'art', label: 'иллюстрации' },
        { value: 'memes', label: 'мемы' },
      ]"
      @update:model-value="category = $event"
    />
    <div
      :key="category"
      ref="grid"
      class="collection-grid"
      role="group"
      aria-label="баннеры"
    >
      <button
        v-for="(item, i) in items"
        :key="item.key"
        :style="{ '--i': i }"
        :aria-label="item.name"
        :title="item.name"
        :aria-pressed="selected === item.key"
        :aria-busy="
          !tiles.has(item.key) || tiles.get(item.key)?.status === 'loading'
        "
        :disabled="tiles.get(item.key)?.status !== 'ready'"
        @click="chosen[category] = item.key"
      >
        <span
          v-if="
            !tiles.has(item.key) || tiles.get(item.key)?.status === 'loading'
          "
          class="ui-skeleton collection-skeleton"
          aria-hidden="true"
        />
        <img
          v-if="tiles.has(item.key) && tiles.get(item.key)?.status !== 'failed'"
          :src="`/profile-banners/${item.key}.svg`"
          :class="{
            'collection-image-ready': tiles.get(item.key)?.status === 'ready',
          }"
          decoding="async"
          alt=""
          @load="finishTile(item.key, $event)"
          @error="finishTile(item.key, $event)"
        />
        <span
          v-if="tiles.get(item.key)?.status === 'failed'"
          class="collection-unavailable"
          aria-hidden="true"
          ><ImageOff :size="20"
        /></span>
        <span v-if="selected === item.key" class="collection-mark choice-check"
          ><Check
        /></span>
      </button>
    </div>
    <footer class="action-dock">
      <button
        class="primary"
        data-ui-button="primary"
        @click="emit('save', selected)"
      >
        сохранить баннер
      </button>
    </footer>
  </div>
</template>
