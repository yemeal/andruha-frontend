<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { Search, X } from "@lucide/vue";
import ContentSkeleton from "./ContentSkeleton.vue";
import type { Message } from "../messaging/http";
import type {
  SavedSearchRequest,
  SavedSearchResult,
} from "../messaging/savedSearch";

const props = defineProps<{
  messages: readonly Message[];
  ready: boolean;
  historyProblem: boolean;
}>();
const emit = defineEmits<{
  close: [];
  select: [messageId: string];
}>();

const dialog = ref<HTMLDialogElement>();
const query = ref("");
const result = shallowRef<SavedSearchResult>();
const failed = ref(false);
const dateFormat = new Intl.DateTimeFormat("ru", {
  dateStyle: "medium",
  timeStyle: "short",
});
let worker: Worker | undefined;
let requestId = 0;

function send(request: SavedSearchRequest) {
  worker?.postMessage(request);
}

function search() {
  result.value = undefined;
  requestId++;
  const text = query.value.trim();
  if (text && props.ready) send({ type: "search", query: text, requestId });
}

function updateIndex() {
  if (worker && props.ready) {
    send({
      type: "index",
      documents: props.messages.flatMap(({ messageId, text, sentAt }) =>
        text ? [{ messageId, text, sentAt }] : [],
      ),
    });
  }
  search();
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
}

function onWorkerError() {
  stopWorker();
  failed.value = true;
}

function startWorker() {
  stopWorker();
  failed.value = false;
  try {
    worker = new Worker(
      new URL("../messaging/savedSearch.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = ({ data }: MessageEvent<SavedSearchResult>) => {
      if (data.requestId === requestId) result.value = data;
    };
    worker.onerror = onWorkerError;
    worker.onmessageerror = onWorkerError;
    updateIndex();
  } catch {
    onWorkerError();
  }
}

function close() {
  dialog.value?.close();
  emit("close");
}

function closeOnEscape(event: KeyboardEvent) {
  if (event.isComposing) return;
  event.preventDefault();
  close();
}

function selectFirst() {
  const first = result.value?.hits[0];
  if (first) emit("select", first.messageId);
}

watch(query, search);
watch(() => [props.ready, props.messages], updateIndex);
onMounted(() => {
  dialog.value?.showModal();
  startWorker();
});
onUnmounted(stopWorker);
</script>

<template>
  <dialog
    ref="dialog"
    class="saved-search-dialog chat-glass"
    aria-labelledby="saved-search-title"
    @cancel.prevent="close"
    @click.self="close"
    @keydown.esc="closeOnEscape"
  >
    <div class="saved-search-card">
      <header class="saved-search-heading">
        <h2 id="saved-search-title">поиск в избранном</h2>
        <button
          tabindex="-1"
          class="saved-search-close"
          data-ui-button="icon"
          type="button"
          aria-label="закрыть поиск"
          @click="close"
        >
          <X :size="20" aria-hidden="true" />
        </button>
      </header>
      <form
        class="saved-search-form"
        role="search"
        @submit.prevent="selectFirst"
      >
        <label class="saved-search-field" data-ui-field="search">
          <Search :size="18" aria-hidden="true" />
          <span class="sr-only">текст сообщения</span>
          <input
            v-model="query"
            type="search"
            placeholder="текст сообщения"
            maxlength="120"
            autocomplete="off"
            autofocus
          />
        </label>
      </form>
      <p
        v-if="historyProblem && !ready"
        class="saved-search-status"
        role="status"
      >
        история недоступна. повтори загрузку в чате.
      </p>
      <div v-else-if="ready && failed" class="saved-search-status">
        <p role="status">поиск сейчас недоступен.</p>
        <button
          tabindex="-1"
          data-ui-button="secondary"
          class="chat-action"
          type="button"
          @click="startWorker"
        >
          повторить
        </button>
      </div>
      <ContentSkeleton
        v-else-if="!ready || (query.trim() && !result)"
        kind="search"
        :label="ready ? 'ищем сообщения' : 'загружаем историю'"
        :count="2"
      />
      <p
        v-else-if="result && !result.total"
        class="saved-search-status"
        role="status"
      >
        совпадений нет.
      </p>
      <template v-else-if="result">
        <p class="sr-only" role="status">
          найдено сообщений: {{ result.total }}
        </p>
        <ul
          class="saved-search-results ui-revealed"
          aria-label="результаты поиска"
        >
          <li v-for="hit in result.hits" :key="hit.messageId">
            <button
              tabindex="-1"
              type="button"
              @click="emit('select', hit.messageId)"
            >
              <span class="saved-search-snippet">
                {{ hit.before }}<mark v-if="hit.match">{{ hit.match }}</mark
                >{{ hit.after }}
              </span>
              <time :datetime="hit.sentAt">{{
                dateFormat.format(new Date(hit.sentAt))
              }}</time>
            </button>
          </li>
        </ul>
        <p v-if="result.total > result.hits.length" class="saved-search-status">
          показано {{ result.hits.length }} из {{ result.total }}. уточни
          запрос.
        </p>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
.saved-search-dialog {
  border: 0;
  border-radius: var(--chat-island-radius);
  padding: 0;
  width: min(480px, calc(100% - 24px));
  max-height: calc(100dvh - 24px);
  overflow: hidden;
  color: var(--ink);
}
.saved-search-dialog::backdrop {
  background: #24253866;
}
.saved-search-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(560px, calc(100dvh - 24px));
  padding: 16px;
  overflow: auto;
  overscroll-behavior: contain;
}
.saved-search-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.saved-search-heading h2 {
  font-size: 19px;
  margin: 0;
}
.saved-search-close {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  border: 0;
  border-radius: 50%;
  color: var(--violet-dark);
  background: var(--chat-glass-sheen), var(--chat-field);
  box-shadow: var(--chat-glass-rim);
}
.saved-search-field svg {
  flex: none;
}
.saved-search-status {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
}
.saved-search-results {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  list-style: none;
  margin: 0;
  padding: 2px;
}
.saved-search-results button {
  display: grid;
  gap: 4px;
  width: 100%;
  min-height: 44px;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--chat-bubble-radius);
  background: transparent;
  color: inherit;
  text-align: start;
}
.saved-search-results button:hover {
  background: var(--chat-hover);
}
.saved-search-snippet {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.saved-search-snippet mark {
  color: var(--ink);
  background: var(--chat-selected);
}
.saved-search-results time {
  color: var(--muted);
  font-size: 12px;
}
</style>
