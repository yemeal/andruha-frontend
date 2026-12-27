<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Play } from "@lucide/vue";
import { temporary } from "../messaging/http";
import { messageParts, webAddress } from "../messaging/links";
import type { Message, LinkPreview, messagingHttp } from "../messaging/http";
import { MediaViewer } from "../ui/deferredDialogs";

const props = defineProps<{
  text: string;
  message?: Message;
  preview: ReturnType<typeof messagingHttp>["linkPreview"];
}>();
const emit = defineEmits<{
  mention: [event: MouseEvent | FocusEvent, username: string];
}>();
const parts = computed(() => messageParts(props.text));
const target = computed(
  () =>
    parts.value.find(
      (part) => part.url?.protocol === "https:" && !part.url.port,
    ) ?? parts.value.find((part) => part.url),
);
const card = ref<LinkPreview>();
const publication = ref<HTMLElement>();
const failed = ref(false);
const viewing = ref(false);
const unavailable = ref(false);
const cover = computed(() =>
  card.value?.cover ? "data:image/webp;base64," + card.value.cover : undefined,
);
const thumbnail = ref<HTMLImageElement>();
const source = computed(() => target.value?.url);
const player = computed(() => {
  const url = source.value;
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.origin === location.origin
  )
    return;
  if (/\.(mp4|webm|ogv)$/iu.test(url.pathname))
    return { url: url.href, embedded: false };
  const media = card.value?.player && webAddress(card.value.player);
  if (
    !media ||
    media.protocol !== "https:" ||
    media.port ||
    media.origin === location.origin ||
    media.hostname.replace(/^www\./u, "") !==
      url.hostname.replace(/^www\./u, "")
  )
    return;
  return { url: media.href, embedded: card.value?.embedded === true };
});
const kind = computed(() => (player.value ? "видео" : "фото"));
const caption = computed(() => {
  if (card.value?.title && card.value.title !== card.value.site)
    return card.value.title;
  if (!player.value) return "";
  const path = source.value?.pathname.split("/").filter(Boolean).at(-1);
  if (!path) return source.value?.host;
  try {
    return decodeURIComponent(path)
      .replaceAll("_", " ")
      .replace(/[\u202a-\u202e\u2066-\u2069]/gu, "");
  } catch {
    return path;
  }
});

watch(
  [
    publication,
    target,
    () => props.message?.messageId,
    () => props.message?.version,
  ],
  ([element, item], _, cleanup) => {
    viewing.value = false;
    card.value = undefined;
    unavailable.value = false;
    const message = props.message;
    if (
      !element ||
      !message ||
      !item?.url ||
      item.ordinal === undefined ||
      item.url.protocol !== "https:" ||
      item.url.port ||
      player.value
    )
      return;
    const { url, ordinal } = item;
    const controller = new AbortController();
    const { signal } = controller;
    let visible = false;
    let pending = false;
    let nextTry = 0;
    function reconnect() {
      if (nextTry === Infinity) return;
      nextTry = 0;
      void request();
    }
    const request = async () => {
      if (
        !visible ||
        pending ||
        signal.aborted ||
        card.value ||
        Date.now() < nextTry
      )
        return;
      pending = true;
      try {
        const result = await props.preview(
          message.dialogId,
          message.messageId,
          message.version,
          ordinal,
          signal,
        );
        if (signal.aborted) return;
        if (result.site === url.hostname) {
          card.value = result;
          unavailable.value = false;
          observer.disconnect();
          window.removeEventListener("online", reconnect);
        }
      } catch (error) {
        if (signal.aborted) return;
        unavailable.value = true;
        nextTry = temporary(error) ? Date.now() + 30_000 : Infinity;
      } finally {
        pending = false;
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) void request();
    });
    observer.observe(element);
    window.addEventListener("online", reconnect, { signal });
    cleanup(() => {
      observer.disconnect();
      controller.abort();
    });
  },
  { flush: "post" },
);
function openViewer() {
  failed.value = false;
  viewing.value = true;
}
</script>
<template>
  <span class="message-text"
    ><template
      v-for="(part, index) in parts"
      :key="part.mention ? index + ':' + part.mention : index"
      ><a
        v-if="part.url"
        class="message-link"
        tabindex="-1"
        target="_blank"
        rel="noopener noreferrer"
        :href="part.url.href"
        @pointerdown.stop
        @click.stop
        @contextmenu.stop
        >{{ part.text }}</a
      ><button
        v-else-if="part.mention"
        class="message-mention"
        type="button"
        tabindex="-1"
        @pointerenter="emit('mention', $event, part.mention)"
        @pointerleave="emit('mention', $event, part.mention)"
        @focus="emit('mention', $event, part.mention)"
        @blur="emit('mention', $event, part.mention)"
        @click.stop="emit('mention', $event, part.mention)"
      >
        {{ part.text }}</button
      ><template v-else>{{ part.text }}</template></template
    ><span
      v-if="target?.url"
      ref="publication"
      class="publication"
      @pointerdown.stop
      @click.stop
      @contextmenu.stop
    >
      <a
        class="publication-copy"
        tabindex="-1"
        :href="target.url.href"
        target="_blank"
        rel="noopener noreferrer"
      >
        <small>{{
          card?.publisher || target.url.hostname.replace(/^www\./, "")
        }}</small>
        <strong v-if="caption" dir="auto">{{ caption }}</strong>
        <span v-else-if="unavailable">предпросмотр недоступен</span>
        <span v-if="card?.description" dir="auto">{{ card.description }}</span>
      </a>
      <button
        v-if="cover && !player"
        class="photo-cover"
        data-ui-button="icon"
        type="button"
        tabindex="-1"
        aria-label="открыть фото публикации"
        @click="openViewer"
      >
        <img
          ref="thumbnail"
          :src="cover"
          alt=""
          decoding="async"
          draggable="false"
        />
      </button>
      <button
        v-else-if="player"
        class="video-cover"
        data-ui-button="icon"
        type="button"
        tabindex="-1"
        aria-label="воспроизвести видео"
        @click="openViewer"
      >
        <img v-if="cover" :src="cover" alt="" decoding="async" />
        <span class="play-icon"
          ><Play :size="25" fill="currentColor" aria-hidden="true"
        /></span>
      </button>
      <MediaViewer
        v-if="viewing"
        class="publication-viewer"
        :kind="kind"
        :src="failed ? undefined : (player?.url ?? cover)"
        :label="caption"
        :thumbnail="thumbnail"
        @error="failed = true"
        @closed="viewing = false"
      >
        <template v-if="player?.embedded" #embed>
          <iframe
            :src="player.url"
            :title="caption || 'видео'"
            allow="autoplay; fullscreen; picture-in-picture"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerpolicy="strict-origin"
            allowfullscreen
          ></iframe>
        </template>
        <template v-if="failed" #fallback>
          <p role="status">{{ kind }} недоступно</p>
        </template>
        <template #footer>
          <a
            class="open-source"
            tabindex="-1"
            :href="target.url.href"
            target="_blank"
            rel="noopener noreferrer"
            >открыть на {{ target.url.hostname }}</a
          >
        </template>
      </MediaViewer>
    </span></span
  >
</template>
<style scoped>
.message-link {
  color: var(--violet-dark);
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
  user-select: text;
}
.mine .message-link {
  color: inherit;
}
.message-mention {
  max-width: 100%;
  margin: 0;
  padding: 0 0.18em;
  border: 0;
  border-radius: 0.42em;
  background: color-mix(in srgb, currentColor 9%, transparent);
  color: var(--violet-dark);
  font: inherit;
  font-weight: 600;
  vertical-align: baseline;
  overflow-wrap: anywhere;
  text-align: start;
  user-select: inherit;
  -webkit-user-select: inherit;
  transition: background-color var(--chat-motion-fast) ease;
}
.mine .message-mention {
  color: inherit;
  background: #ffffff21;
}
.message-mention:is(:focus-visible, [aria-describedby]) {
  background: color-mix(in srgb, currentColor 18%, transparent);
}
.publication {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-top: 5px;
  width: min(410px, 100%);
  min-width: 0;
  border-inline-start: 3px solid var(--violet-dark);
  padding: 6px 6px 6px 8px;
  border-radius: 4px 12px 12px 4px;
  line-height: 1.28;
  overflow-wrap: anywhere;
  white-space: normal;
  background: color-mix(in srgb, var(--violet-dark) 9%, transparent);
}
.mine .publication {
  background: #ffffff24;
  border-color: #ffffffa8;
}
.publication-copy {
  display: grid;
  gap: 2px;
  color: inherit;
  text-decoration: none;
}
.publication-copy small {
  color: var(--violet-dark);
  font-weight: 650;
  font-size: 13px;
}
.mine .publication-copy small {
  color: inherit;
}
.publication-copy strong {
  font-weight: 650;
  font-size: 14px;
}
.publication-copy > span {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  font-size: 14px;
}
.photo-cover img,
.video-cover img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 420px;
  object-fit: contain;
  border-radius: 7px;
}
.photo-cover,
.video-cover {
  margin-top: 5px;
}
.photo-cover {
  display: block;
  width: 100%;
  padding: 0;
  border-radius: 7px;
  background: transparent;
  cursor: zoom-in;
}
.video-cover {
  position: relative;
  display: grid;
  place-items: center;
  overflow: hidden;
  padding: 0;
  width: 100%;
  height: auto;
  aspect-ratio: 16/9;
  border-radius: 8px;
  color: white;
  background: #181925;
}
.video-cover img {
  position: absolute;
  inset: 0;
  height: 100%;
  object-fit: cover;
}
.play-icon {
  display: grid;
  place-items: center;
  position: absolute;
  border-radius: 50%;
  width: 56px;
  height: 56px;
  padding-left: 3px;
  background: #090c1eaa;
}
.publication-viewer iframe {
  border: 0;
  width: min(1120px, 100%, calc(100cqh * 16 / 9));
  aspect-ratio: 16/9;
  background: black;
}
.publication-viewer :deep(.video-player) {
  width: min(1120px, 100%, calc(100cqh * var(--frame-ratio)));
}
.open-source {
  color: white;
  padding: 10px 0;
  max-width: calc(100vw - 32px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 14px;
}
</style>
