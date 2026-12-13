<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from "vue";
import { ArrowRight, Check, Plus, Search, Users, X } from "@lucide/vue";
import { ApiError, humanError, type PublicProfile } from "../api";
import { MAX_GROUP_TITLE_LENGTH, MAX_INITIAL_MEMBERS } from "../messaging/http";
import type { GroupOperation } from "../messaging/session";
import { avatarUrl, memberCount, profileName } from "../messaging/presentation";
import { useProfileLookup } from "../messaging/useProfileLookup";
import { motionMilliseconds } from "../ui/motion";
import { normalizeUsername, USERNAME_PATTERN } from "../username";
import ChatAvatar from "./ChatAvatar.vue";
import LoadingRows from "./LoadingRows.vue";
import ProfileName from "./ProfileName.vue";
import SegmentedControl from "./SegmentedControl.vue";

const SEARCH_DELAY_MS = 300;
const PEOPLE_PAGE_SIZE = 12;
const CHAT_MODES = [
  { value: "find", label: "личный чат" },
  { value: "create", label: "группа" },
] as const;
const MODE_OVERSHOOT_PX = 4;
const props = defineProps<{
  mode: "find" | "create";
  people: PublicProfile[];
  selfId: string;
  avatarBase?: string;
  find: (name: string, signal: AbortSignal) => Promise<PublicProfile>;
  authFailure: (cause: unknown) => boolean;
  operation?: GroupOperation;
  opening: boolean;
  openError: string;
  openRetryAt: number;
}>();
const title = defineModel<string>("title", { required: true });
const members = defineModel<PublicProfile[]>("members", { required: true });
const emit = defineEmits<{
  mode: [value: "find" | "create"];
  close: [];
  direct: [personId: string];
  create: [normalizedTitle: string];
  retry: [];
  found: [person: PublicProfile];
}>();
const id = useId();
const dialog = ref<HTMLDialogElement>();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let modeResize: Animation | undefined;
let modeEntrance: Animation | undefined;
const titleField = ref<HTMLInputElement>();
const searchField = ref<HTMLInputElement>();
const group = computed(() => props.mode === "create");
const sending = computed(() => props.operation?.status === "sending");
const retry = computed(() => props.operation?.status === "retry");
const locked = computed(
  () => props.opening || (group.value && (sending.value || retry.value)),
);
const cooldown = ref(false);
watch(
  () =>
    group.value ? (props.operation?.problem?.retryAt ?? 0) : props.openRetryAt,
  (until, _, cleanup) => {
    const delay = until - Date.now();
    cooldown.value = delay > 0;
    if (delay > 0) {
      const timer = window.setTimeout(() => {
        cooldown.value = false;
      }, delay);
      cleanup(() => window.clearTimeout(timer));
    }
  },
  { immediate: true },
);

const normalizedTitle = computed(() => title.value.normalize("NFC").trim());
const submitted = ref(false);
const titleError = computed(() => {
  if (submitted.value && !normalizedTitle.value)
    return "введи название группы.";
  if ([...normalizedTitle.value].length > MAX_GROUP_TITLE_LENGTH)
    return `название может содержать до ${MAX_GROUP_TITLE_LENGTH} символов.`;
  return "";
});
const selected = computed(
  () => new Set(members.value.map((person) => person.user_id)),
);
const atLimit = computed(() => members.value.length >= MAX_INITIAL_MEMBERS);

const query = ref("");
const term = computed(() => normalizeUsername(query.value));
const { found, failure, busy, clear, search } = useProfileLookup(
  props.find,
  props.authFailure,
);
const waiting = ref(false);
const visibleCount = ref(PEOPLE_PAGE_SIZE);
let timer: number | undefined;
async function findNow() {
  window.clearTimeout(timer);
  waiting.value = false;
  if (!USERNAME_PATTERN.test(term.value) || locked.value) return;
  const person = await search(term.value);
  if (person) emit("found", person);
}
watch(
  term,
  (name, _, cleanup) => {
    clear();
    visibleCount.value = PEOPLE_PAGE_SIZE;
    waiting.value = false;
    if (!USERNAME_PATTERN.test(name)) return;
    waiting.value = true;
    timer = window.setTimeout(findNow, SEARCH_DELAY_MS);
    cleanup(() => window.clearTimeout(timer));
  },
  { flush: "sync" },
);
const matches = computed(() => {
  const people = props.people.filter(
    (person) =>
      !term.value ||
      person.username?.toLowerCase().includes(term.value) ||
      (!query.value.trim().startsWith("@") &&
        person.display_name.toLowerCase().includes(term.value)),
  );
  if (!found.value || found.value.user_id === props.selfId) return people;
  return [
    found.value,
    ...people.filter((person) => person.user_id !== found.value?.user_id),
  ];
});
const missing = computed(
  () => failure.value instanceof ApiError && failure.value.status === 404,
);
const searchHint = computed(() => {
  if (found.value?.user_id === props.selfId) return "это твой профиль.";
  if (matches.value.length) return "";
  if (!query.value.trim()) return "";
  if (missing.value) return "ник не найден.";
  if (/^[a-z0-9_]{0,2}$/.test(term.value)) return "в нике минимум 3 символа.";
  if (!USERNAME_PATTERN.test(term.value))
    return "в чатах совпадений нет. введи точный @ник.";
  return "";
});
function remove(person: PublicProfile) {
  members.value = members.value.filter(
    (item) => item.user_id !== person.user_id,
  );
}
function choose(person: PublicProfile) {
  if (locked.value || person.user_id === props.selfId) return;
  if (!group.value) {
    if (!cooldown.value) emit("direct", person.user_id);
  } else if (selected.value.has(person.user_id)) {
    remove(person);
  } else if (!atLimit.value) {
    members.value = [...members.value, person];
    if (query.value) {
      query.value = "";
      focusInput(searchField.value);
    }
  }
}
function submitGroup() {
  if (!group.value || sending.value || cooldown.value) return;
  if (retry.value) {
    emit("retry");
    return;
  }
  submitted.value = true;
  if (titleError.value) {
    focusInput(titleField.value);
    return;
  }
  emit("create", normalizedTitle.value);
}
function focusInput(
  field = group.value ? titleField.value : searchField.value,
) {
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches)
    field?.focus({ preventScroll: true });
}
onMounted(() => {
  dialog.value?.showModal();
  focusInput();
});
watch(
  () => props.mode,
  async (mode) => {
    const element = dialog.value;
    const previousHeight = element?.offsetHeight ?? 0;
    modeResize?.cancel();
    modeEntrance?.cancel();
    query.value = "";
    submitted.value = false;
    await nextTick();
    if (!element?.open || !element.isConnected || props.mode !== mode) return;
    if (!element.contains(document.activeElement)) focusInput();
    if (reducedMotion.matches || !previousHeight) return;

    const height = element.offsetHeight;
    const styles = getComputedStyle(element);
    const duration = motionMilliseconds(styles, "--chat-motion-control");
    if (!duration) return;
    const easing = styles.getPropertyValue("--chat-motion-ease").trim();
    if (height !== previousHeight) {
      const overshoot =
        height + Math.sign(height - previousHeight) * MODE_OVERSHOOT_PX;
      modeResize = element.animate(
        [
          { height: `${previousHeight}px`, easing },
          { height: `${overshoot}px`, offset: 0.78, easing: "ease-in-out" },
          { height: `${height}px` },
        ],
        { duration },
      );
    }
    modeEntrance = element.querySelector(".create-body")?.animate(
      [
        { opacity: 0.85, transform: "translateY(6px)", easing },
        {
          opacity: 1,
          transform: "translateY(-3px)",
          offset: 0.75,
          easing: "ease-in-out",
        },
        { opacity: 1, transform: "none" },
      ],
      { duration },
    );
  },
);
</script>

<template>
  <dialog
    ref="dialog"
    class="new-chat-dialog chat-glass"
    :aria-labelledby="id + '-heading'"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <div class="new-chat-surface">
      <header class="create-header">
        <h2 :id="id + '-heading'" tabindex="-1" autofocus>новый чат</h2>
        <button
          tabindex="-1"
          type="button"
          class="close-create"
          data-ui-button="icon"
          aria-label="закрыть"
          @click="emit('close')"
        >
          <X :size="19" />
        </button>
      </header>
      <SegmentedControl
        class="create-modes"
        label="тип чата"
        :options="CHAT_MODES"
        :model-value="mode"
        :disabled="opening || sending"
        @update:model-value="emit('mode', $event)"
      />
      <div class="create-body">
        <form
          v-if="group"
          :id="id + '-group'"
          class="group-identity"
          novalidate
          @submit.prevent="submitGroup"
        >
          <ChatAvatar
            v-if="normalizedTitle"
            kind="group"
            :name="normalizedTitle"
            identity="new-group"
          />
          <span v-else class="blank-group-avatar" aria-hidden="true"
            ><Users :size="24"
          /></span>
          <div>
            <label :for="id + '-title'">название группы</label>
            <input
              :id="id + '-title'"
              ref="titleField"
              data-ui-field="text"
              v-model="title"
              :disabled="locked"
              required
              :aria-invalid="!!titleError"
              :aria-describedby="titleError ? id + '-title-error' : undefined"
            />
            <p
              v-if="titleError"
              :id="id + '-title-error'"
              class="ui-field-error"
              role="alert"
            >
              {{ titleError }}
            </p>
          </div>
        </form>
        <section class="choose-people">
          <div class="recipient-label">
            <label :for="id + '-search'">имя из чатов или @ник</label
            ><span v-if="group">необязательно</span>
          </div>
          <ul
            v-if="group && members.length"
            class="picked-people"
            aria-label="выбранные участники"
          >
            <li v-for="person in members" :key="person.user_id">
              <button
                tabindex="-1"
                type="button"
                :aria-label="'убрать ' + profileName(person)"
                :disabled="locked"
                @click="remove(person)"
              >
                <ChatAvatar
                  :name="profileName(person)"
                  :identity="person.user_id"
                  :src="avatarUrl(person.avatar_key, avatarBase)"
                />
                <span>{{ profileName(person) }}</span
                ><X :size="14" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <div class="recipient-search" data-ui-field="search">
            <Search :size="18" aria-hidden="true" />
            <input
              :id="id + '-search'"
              ref="searchField"
              v-model="query"
              autocapitalize="none"
              autocomplete="off"
              spellcheck="false"
              :disabled="locked"
              @keydown.enter.prevent="findNow"
            />
            <button
              tabindex="-1"
              v-if="query"
              type="button"
              aria-label="очистить поиск"
              data-ui-button="icon"
              :disabled="locked"
              @click="
                query = '';
                focusInput(searchField);
              "
            >
              <X :size="16" />
            </button>
          </div>
          <p v-if="failure && !missing" class="create-error" role="alert">
            {{ humanError(failure) }}
            <button
              tabindex="-1"
              type="button"
              class="retry-search"
              :disabled="locked"
              @click="findNow"
            >
              повторить поиск
            </button>
          </p>
          <LoadingRows
            v-if="!matches.length && (busy || waiting)"
            label="ищем пользователя"
          />
          <p v-else-if="searchHint" class="picker-hint" role="status">
            {{ searchHint }}
          </p>
          <template v-if="matches.length">
            <h3 v-if="!term">из твоих чатов</h3>
            <ul class="candidate-list">
              <li
                v-for="person in matches.slice(0, visibleCount)"
                :key="person.user_id"
              >
                <button
                  tabindex="-1"
                  type="button"
                  :aria-pressed="
                    group ? selected.has(person.user_id) : undefined
                  "
                  :disabled="
                    locked ||
                    (!group && cooldown) ||
                    (group && atLimit && !selected.has(person.user_id))
                  "
                  @click="choose(person)"
                >
                  <ChatAvatar
                    :name="profileName(person)"
                    :identity="person.user_id"
                    :src="avatarUrl(person.avatar_key, avatarBase)"
                  />
                  <span class="candidate-copy"
                    ><strong
                      ><ProfileName
                        :name="profileName(person)"
                        :verified="person.is_verified" /></strong
                    ><small v-if="person.username"
                      >@{{ person.username }}</small
                    ></span
                  >
                  <span v-if="group" class="pick-mark" aria-hidden="true"
                    ><Check
                      v-if="selected.has(person.user_id)"
                      :size="14" /><Plus v-else :size="14"
                  /></span>
                  <ArrowRight
                    v-else
                    :size="17"
                    class="direct-arrow"
                    aria-hidden="true"
                  />
                </button>
              </li>
            </ul>
            <button
              tabindex="-1"
              data-ui-button="secondary"
              v-if="matches.length > visibleCount"
              type="button"
              class="more-people"
              @click="visibleCount += PEOPLE_PAGE_SIZE"
            >
              показать ещё
            </button>
          </template>
          <p v-if="group && atLimit" class="picker-hint" role="status">
            можно добавить до {{ MAX_INITIAL_MEMBERS }} участников.
          </p>
        </section>
        <p v-if="!group && opening" class="picker-hint" role="status">
          открываем чат…
        </p>
        <p v-if="!group && openError" class="create-error" role="alert">
          {{ openError }}
        </p>
      </div>
      <footer v-if="group" class="create-footer">
        <p v-if="operation?.problem" class="create-error" role="alert">
          {{ operation.problem.text }}
        </p>
        <div>
          <span role="status">{{
            members.length ? memberCount(members.length + 1) : "пока только ты"
          }}</span>
          <button
            tabindex="-1"
            class="start-group"
            data-ui-button="primary"
            type="submit"
            :form="id + '-group'"
            :disabled="sending || cooldown"
          >
            {{
              sending
                ? "создаём…"
                : retry
                  ? "повторить создание"
                  : "создать группу"
            }}
          </button>
        </div>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.new-chat-dialog {
  --gutter: 24px;
  --dim: var(--muted);
  --wash: var(--chat-hover);
  width: min(470px, calc(100% - 2 * var(--chat-dialog-inline-gap)));
  /* Center in the visible viewport while the phone keyboard is open. */
  inset-block: var(--chat-viewport-top, 0px)
    calc(
      100dvh - var(--chat-viewport-height, 100dvh) -
        var(--chat-viewport-top, 0px)
    );
  max-width: none;
  max-height: none;
  padding: 0;
  border: 0;
  border-radius: var(--chat-island-radius);
  color: var(--ink);
  overflow: hidden;
}
.new-chat-dialog::backdrop {
  background: var(--chat-overlay);
}
.new-chat-surface {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  max-height: min(
    760px,
    calc(var(--chat-viewport-height, 100dvh) - 2 * var(--chat-dialog-block-gap))
  );
}
.create-header,
.create-footer > div,
.recipient-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.create-header {
  padding: 16px 16px 8px var(--gutter);
}
.create-header h2 {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.045em;
}
.create-header h2:focus {
  outline: none;
}
.close-create,
.recipient-search button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  padding: 0;
  color: var(--dim);
  background: transparent;
}
.close-create {
  background: var(--chat-glass-sheen), var(--chat-field);
  box-shadow: var(--chat-glass-rim);
}
.close-create:hover,
.recipient-search button:hover {
  color: var(--ink);
  background-color: var(--wash);
}
.create-modes {
  margin: 0 var(--gutter) 4px;
}
.create-body {
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--chat-field-border) transparent;
  padding-block: 20px;
  padding-inline-start: var(--gutter);
}
.create-body > * {
  /* Measure from the dialog surface so the scrollbar fits in the right gutter. */
  inline-size: calc(100cqi - 2 * var(--gutter));
}
.group-identity {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  border-bottom: 1px solid var(--line);
  padding-bottom: 20px;
  margin-bottom: 20px;
}
.group-identity > div {
  flex: 1;
  min-width: 0;
}
.group-identity .chat-avatar,
.blank-group-avatar {
  --avatar-size: 52px;
  margin-top: 18px;
}
.blank-group-avatar {
  width: 52px;
  height: 52px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--chat-selected);
  color: var(--violet-dark);
}
.group-identity label,
.recipient-label label {
  display: block;
  font-weight: 600;
  font-size: 14px;
}
.group-identity input {
  margin-top: 6px;
}
.recipient-label {
  margin-bottom: 8px;
}
.recipient-label > span,
.create-footer span {
  font-size: 13px;
  color: var(--dim);
}
.recipient-search > svg {
  flex: none;
}
.choose-people h3 {
  margin: 20px 0 6px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--dim);
  font-weight: 500;
}
.candidate-list,
.picked-people {
  padding: 0;
  margin: 0;
  list-style: none;
}
.candidate-list {
  margin-inline: -8px;
}
.candidate-list button {
  display: flex;
  width: 100%;
  min-height: 58px;
  align-items: center;
  gap: 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  text-align: left;
  padding: 7px 8px;
}
.candidate-list button:hover:not(:disabled) {
  background: var(--wash);
}
.candidate-list button[aria-pressed="true"] {
  background: var(--chat-glass-sheen), var(--chat-selected);
  box-shadow: var(--chat-glass-lens);
}
.candidate-list .chat-avatar {
  --avatar-size: 40px;
}
.candidate-copy {
  min-width: 0;
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
}
.candidate-copy strong {
  display: flex;
  font-size: 15px;
  font-weight: 600;
}
.candidate-copy small {
  font-size: 13px;
  color: var(--dim);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.pick-mark {
  width: 22px;
  height: 22px;
  flex: none;
  border: 1px solid var(--chat-field-border);
  border-radius: 50%;
  color: var(--dim);
  display: grid;
  place-items: center;
}
[aria-pressed="true"] .pick-mark {
  background: var(--violet-surface);
  border-color: var(--violet-surface);
  color: white;
}
.direct-arrow {
  color: var(--dim);
}
.more-people {
  min-height: 44px;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--violet-dark);
  font: inherit;
}
.picked-people {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  margin-bottom: 8px;
}
.picked-people li {
  min-width: 0;
  max-width: 100%;
}
.picked-people button {
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px 4px 4px;
  min-height: 36px;
  background: var(--chat-selected);
  border: 0;
  border-radius: 20px;
  font-size: 13px;
  color: var(--violet-dark);
}
.picked-people button > span:nth-child(2) {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.picked-people .chat-avatar {
  --avatar-size: 26px;
}
.create-error,
.picker-hint {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.create-error {
  color: var(--chat-danger);
}
.picker-hint {
  color: var(--dim);
}
.retry-search {
  border: 0;
  background: transparent;
  text-decoration: underline;
  color: inherit;
  padding: 4px;
  font: inherit;
}
.create-footer {
  padding: 12px var(--gutter) 16px;
  background: var(--chat-field);
  border-top: 1px solid var(--line);
}
.create-footer .create-error {
  margin: 0 0 8px;
}
.start-group {
  font-size: 15px;
}
.new-chat-dialog button:disabled {
  opacity: 0.55;
}
@media (max-width: 780px),
  (pointer: coarse) and (max-width: 1024px) and (max-height: 500px) {
  .picked-people button {
    min-height: 44px;
  }
}
@media (max-height: 420px) {
  .create-header {
    padding-top: 4px;
    padding-bottom: 0;
  }
  .create-body,
  .create-footer {
    padding-block: 8px;
  }
}
</style>
