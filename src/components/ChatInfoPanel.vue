<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useId,
  watch,
} from "vue";
import { ArrowLeft, UserPlus, Pencil, X } from "@lucide/vue";
import { ApiError, humanError, type PublicProfile } from "../api";
import {
  MAX_INITIAL_MEMBERS,
  type Dialog,
  type GroupAction,
} from "../messaging/http";
import type { createMessagingSession } from "../messaging/session";
import { useMemberMenu, type MemberAction } from "./useMemberMenu";
import ActionMenu from "./ActionMenu.vue";
import GroupDescription from "./profile/GroupDescription.vue";
import GroupEditor from "./profile/GroupEditor.vue";
import Masthead from "./profile/Masthead.vue";
import { groupProfile } from "./profile/groupProfile";
import PresenceLabel from "./PresenceLabel.vue";
import SharedContent from "./SharedContent.vue";
import {
  avatarTone,
  memberCount,
  profileName,
} from "../messaging/presentation";
import ChatAvatar from "./ChatAvatar.vue";
import ProfileName from "./ProfileName.vue";
import ProfileLookup from "./ProfileLookup.vue";
import "./profile/profile-layout.css";
import ProfileCard from "./profile/ProfileCard.vue";
import ProfileSkeleton from "./profile/ProfileSkeleton.vue";
import Section from "./profile/Section.vue";

const CONFIRMATION_COPY = {
  transfer: { title: "передать владение?", action: "передать владение" },
  remove: { title: "исключить участника?", action: "исключить" },
  leave: { title: "выйти из группы?", action: "выйти" },
};

const props = defineProps<{
  dialog: Dialog;
  personId?: string;
  selfId: string;
  ownProfile: PublicProfile | null;
  messaging: ReturnType<typeof createMessagingSession>;
  find: (name: string, signal: AbortSignal) => Promise<PublicProfile>;
  read: (id: string, signal: AbortSignal) => Promise<PublicProfile>;
  openChat: (id: string) => Promise<void>;
  openError: string;
  opening: boolean;
}>();
const emit = defineEmits<{
  close: [];
  notice: [message: string, kind: "info" | "error"];
}>();
type Page = "group" | "person" | "edit" | "invite";
const {
  groups,
  profiles,
  groupOperations,
  listLoading,
  listProblem,
  presenceAvailable,
  presenceActivities,
  presencePending,
  presenceClock,
} = props.messaging;
const detail = computed(() => groups.get(props.dialog.dialogId));
const title = computed(() => detail.value?.title || "группа");
const memberIds = computed(() => props.dialog.participantIds);
const owner = computed(() => detail.value?.ownerId);
const editable = computed(() => !!detail.value);
const operation = computed(() => groupOperations.get(props.dialog.dialogId));
const locked = computed(
  () =>
    operation.value?.status === "sending" ||
    operation.value?.status === "retry",
);
const currentPerson = ref(props.personId);
const page = ref<Page>(currentPerson.value ? "person" : "group");
const editor = ref<InstanceType<typeof GroupEditor>>();
const roster = ref<HTMLElement>();
const identity = computed(() => detail.value && groupProfile(detail.value));
const memberMenu = useMemberMenu(canConfirm, askConfirmation);
const { menu: menuRoot, target: menuMember, items: menuItems } = memberMenu;
function openMember(event: MouseEvent, id: string) {
  if (memberMenu.consumed(event) || props.opening) return;
  if (id === props.selfId) {
    const saved = props.messaging.dialogList.value.find(
      (d) => d.kind === "SAVED",
    );
    if (saved) props.messaging.select(saved.dialogId);
    return;
  }
  void props.openChat(id);
}
const selectedProfile = ref<PublicProfile>();
const portraitProfile = computed(
  () =>
    selectedProfile.value ??
    (currentPerson.value ? person(currentPerson.value) : undefined),
);
const reading = ref(false);
const readError = ref("");
const readAttempt = ref(0);
async function copyProfile(value: string, notice: string) {
  try {
    await navigator.clipboard.writeText(value);
    emit("notice", notice, "info");
  } catch {
    emit("notice", "не удалось скопировать", "error");
  }
}
const groupChat = computed(() => props.dialog.kind === "GROUP");
const canTransfer = computed(
  () =>
    editable.value &&
    owner.value === props.selfId &&
    memberIds.value.length > 1,
);
const heading = computed(
  () =>
    ({
      group: props.dialog.kind === "SAVED" ? "избранное" : "группа",
      person: currentPerson.value === props.selfId ? "твой профиль" : "профиль",
      edit: editor.value?.title ?? "редактировать",
      invite: "добавить участника",
    })[page.value],
);
const pane = ref<HTMLElement>();
const body = ref<HTMLElement>();
type ConfirmationAction = MemberAction | { type: "leave" };
const confirmation = ref<ConfirmationAction>();
const confirmationDialog = ref<HTMLDialogElement>();
const confirmationId = useId();

function person(id: string) {
  return id === props.selfId ? props.ownProfile : profiles.get(id);
}
function label(id: string) {
  return profileName(person(id), id);
}
function waitingForName(id: string) {
  return !person(id) && props.messaging.profilePending(id);
}
function show(next: Page) {
  memberMenu.dismiss();
  page.value = next;
}
function returnToGroup() {
  const previous = page.value;
  show("group");
  void nextTick(() =>
    pane.value
      ?.querySelector<HTMLButtonElement>('[data-open="' + previous + '"]')
      ?.focus({ preventScroll: true }),
  );
}
function back() {
  if (menuRoot.value?.isOpen()) return memberMenu.dismiss(true);
  if (page.value === "edit" && editor.value) return editor.value.back();
  if (page.value === "invite") return returnToGroup();
  emit("close");
}
defineExpose({ back });
function onKey(event: KeyboardEvent) {
  if (
    event.key === "Escape" &&
    !pane.value?.querySelector("dialog[open]") &&
    !event.defaultPrevented &&
    !confirmation.value
  ) {
    event.preventDefault();
    back();
  }
}
onMounted(() => {
  pane.value?.focus({ preventScroll: true });
  window.addEventListener("keydown", onKey);
});
onUnmounted(() => window.removeEventListener("keydown", onKey));
watch(page, () => pane.value?.focus({ preventScroll: true }), {
  flush: "post",
});
watch(owner, () => {
  if (page.value === "edit") returnToGroup();
});
watch(roster, () => memberMenu.dismiss());
watch(
  [body, page, presenceAvailable, roster, () => memberIds.value.join("\n")],
  ([root, current, available, list], _previous, onCleanup) => {
    if (!root || !list || current !== "group" || !groupChat.value || !available)
      return;
    const dialogId = props.dialog.dialogId;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.member;
          if (!id || id === props.selfId) continue;
          if (entry.intersectionRatio >= 0.1) visible.add(id);
          else visible.delete(id);
        }
        props.messaging.watchGroupPresence(dialogId, [...visible].sort());
      },
      { root, threshold: 0.1 },
    );
    for (const row of list.querySelectorAll("[data-member]"))
      observer.observe(row);
    onCleanup(() => {
      observer.disconnect();
      props.messaging.watchGroupPresence(dialogId, []);
    });
  },
  { flush: "post" },
);
watch(
  [page, currentPerson, readAttempt, () => props.ownProfile],
  async ([view, id], _, cleanup) => {
    selectedProfile.value = undefined;
    readError.value = "";
    reading.value = false;
    if (view !== "person" || !id) return;
    if (id === props.selfId && props.ownProfile) {
      selectedProfile.value = props.ownProfile;
      return;
    }
    const request = new AbortController();
    cleanup(() => request.abort());
    reading.value = true;
    try {
      const result = await props.read(id, request.signal);
      if (!request.signal.aborted) {
        selectedProfile.value = result;
        props.messaging.rememberProfile(result);
      }
    } catch (cause) {
      if (!request.signal.aborted && !props.messaging.authFailure(cause)) {
        if (cause instanceof ApiError && cause.status === 404)
          profiles.delete(id);
        readError.value =
          cause instanceof ApiError && cause.status === 404
            ? "профиль недоступен."
            : humanError(cause);
      }
    } finally {
      if (!request.signal.aborted) reading.value = false;
    }
  },
  { immediate: true },
);
async function run(action?: GroupAction) {
  const from = page.value;
  if (
    (await props.messaging.runGroup(props.dialog.dialogId, action)) &&
    from === "invite" &&
    page.value === from
  )
    returnToGroup();
}
function add(found: PublicProfile) {
  if (
    !locked.value &&
    memberIds.value.length <= MAX_INITIAL_MEMBERS &&
    !memberIds.value.includes(found.user_id)
  )
    void run({
      type: "add",
      dialogId: props.dialog.dialogId,
      userId: found.user_id,
    });
}
function canConfirm(action: ConfirmationAction) {
  if (locked.value) return false;
  if (action.type === "leave")
    return !!owner.value && owner.value !== props.selfId;
  const { type, userId } = action;
  return (
    userId !== owner.value &&
    userId !== props.selfId &&
    memberIds.value.includes(userId) &&
    (type === "remove" || canTransfer.value)
  );
}

async function askConfirmation(action: ConfirmationAction) {
  if (confirmation.value || !canConfirm(action)) return;
  confirmation.value = action;
  await nextTick();
  confirmationDialog.value?.showModal();
}

function closeConfirmation() {
  confirmationDialog.value?.close();
  confirmation.value = undefined;
}

function confirmGroupAction() {
  const action = confirmation.value;
  if (!action) return;
  closeConfirmation();
  if (canConfirm(action))
    void run({ ...action, dialogId: props.dialog.dialogId });
}
</script>
<template>
  <aside
    ref="pane"
    class="info-pane chat-glass"
    :class="{ 'profile-pane peer-pane': page === 'person' || groupChat }"
    tabindex="-1"
    :aria-label="heading"
  >
    <header
      v-if="page === 'person' || groupChat"
      class="panel-top sidebar-title"
    >
      <button
        data-ui-button="icon"
        type="button"
        class="round peer-close"
        aria-label="назад"
        @click="back"
      >
        <ArrowLeft v-if="page === 'edit' || page === 'invite'" />
        <template v-else
          ><X class="peer-cross" /><ArrowLeft class="peer-back"
        /></template>
      </button>
      <h1 :class="{ 'subpage-title': page === 'edit' || page === 'invite' }">
        {{ heading }}
      </h1>
      <button
        v-if="page === 'group' && editable"
        tabindex="-1"
        data-ui-button="icon"
        type="button"
        class="round group-edit"
        aria-label="редактировать группу"
        data-open="edit"
        title="редактировать группу"
        :disabled="locked"
        @click="show('edit')"
      >
        <Pencil :size="18" />
      </button>
    </header>
    <header v-else class="info-toolbar">
      <button
        tabindex="-1"
        data-ui-button="icon"
        class="info-icon"
        aria-label="закрыть"
        @click="back"
      >
        <X :size="20" />
      </button>
      <h2>{{ heading }}</h2>
    </header>
    <div v-if="operation" class="panel-feedback" aria-live="polite">
      <p v-if="operation.status === 'sending'">сохраняем…</p>
      <p v-if="operation.problem" class="form-error" role="alert">
        {{ operation.problem.text }}
      </p>
      <button
        tabindex="-1"
        data-ui-button="secondary"
        v-if="operation.status === 'retry'"
        class="chat-action"
        @click="run()"
      >
        повторить действие
      </button>
    </div>
    <Transition name="group-return">
      <div
        v-show="page === 'group' || page === 'person'"
        ref="body"
        class="info-scroll"
        :class="{ 'peer-scroll': page === 'person' || groupChat }"
        @scroll.passive="memberMenu.dismiss()"
      >
        <template v-if="!personId && groupChat">
          <Section
            v-if="identity"
            class="profile-card public-preview group-portrait peer-card"
            :surface="false"
            animate-height
          >
            <Section class="profile-identity" animate-height>
              <Masthead
                :profile="identity"
                :read-avatar="messaging.groupAvatarBlob"
                :read-banner="messaging.groupBannerBlob"
                allow-media-viewer
              >
                <template v-if="!identity.banner" #default>
                  <div
                    :class="[
                      'group-cover',
                      'tone-' + avatarTone(dialog.dialogId),
                    ]"
                    aria-hidden="true"
                  >
                    <img src="/group-cover-fox.webp" alt="" />
                  </div>
                </template>
                <template #status
                  ><p class="group-count">
                    {{ memberCount(memberIds.length) }}
                  </p></template
                >
              </Masthead>
            </Section>
            <GroupDescription
              v-if="detail?.description"
              :text="detail.description"
            />
          </Section>
          <ProfileSkeleton v-else />
          <SharedContent
            class="peer-shared"
            peer
            people
            :dialog-id="dialog.dialogId"
            :messaging="messaging"
            :viewport="body"
          >
            <template #people>
              <section
                ref="roster"
                class="roster"
                aria-label="участники группы"
              >
                <button
                  type="button"
                  tabindex="-1"
                  v-if="memberIds.length <= MAX_INITIAL_MEMBERS"
                  class="invite-button"
                  data-open="invite"
                  :disabled="locked"
                  @click="show('invite')"
                >
                  <span><UserPlus :size="22" /></span>добавить участника
                </button>
                <p v-if="openError" class="form-error" role="alert">
                  {{ openError }}
                </p>
                <p v-if="listLoading" class="sr-only" role="status">
                  обновляем состав…
                </p>
                <div v-if="listProblem">
                  <p class="form-error" role="alert">{{ listProblem.text }}</p>
                  <button
                    tabindex="-1"
                    data-ui-button="secondary"
                    class="chat-action"
                    @click="messaging.refreshList"
                  >
                    обновить состав
                  </button>
                </div>
                <ul>
                  <li v-for="id in memberIds" :key="id">
                    <button
                      type="button"
                      tabindex="-1"
                      class="person-row"
                      :data-member="id"
                      :class="{ 'menu-open': menuMember === id }"
                      :disabled="opening"
                      :aria-label="
                        id === selfId
                          ? 'открыть избранное'
                          : 'открыть чат с ' + label(id)
                      "
                      @contextmenu.prevent="memberMenu.context($event, id)"
                      @keydown="memberMenu.key($event, id)"
                      @pointerdown="memberMenu.down($event, id)"
                      @pointermove="memberMenu.move"
                      @pointercancel="memberMenu.cancelHold"
                      @pointerup="memberMenu.cancelHold"
                      @pointerleave="memberMenu.cancelHold"
                      @click="openMember($event, id)"
                    >
                      <span
                        v-if="waitingForName(id)"
                        class="ui-skeleton avatar-skeleton"
                        aria-hidden="true"
                      />
                      <ChatAvatar
                        v-else
                        :name="label(id)"
                        :identity="id"
                        :profile-avatar-key="person(id)?.avatar_key"
                        :read-profile-avatar="messaging.profileAvatarBlob"
                      />
                      <span class="member-copy">
                        <strong
                          ><span
                            v-if="waitingForName(id)"
                            class="ui-skeleton name-skeleton"
                            aria-hidden="true" />
                          <ProfileName
                            v-else
                            :name="label(id)"
                            :verified="person(id)?.is_verified"
                        /></strong>
                        <small v-if="person(id)?.username"
                          >@{{ person(id)?.username }}</small
                        >
                        <small
                          v-if="
                            page === 'group' &&
                            presenceAvailable &&
                            id !== selfId
                          "
                          class="member-presence"
                        >
                          <PresenceLabel
                            :activity="presenceActivities.get(id)"
                            :pending="presencePending"
                            :now="presenceClock"
                          />
                        </small>
                      </span>
                      <span v-if="id === owner" class="role-label"
                        >владелец</span
                      >
                    </button>
                  </li>
                </ul>
              </section>
              <div
                v-if="page === 'group' && owner && owner !== selfId"
                class="panel-actions"
              >
                <button
                  tabindex="-1"
                  class="info-action danger"
                  :disabled="locked"
                  @click="askConfirmation({ type: 'leave' })"
                >
                  выйти из группы
                </button>
              </div>
              <p v-else-if="owner === selfId" class="owner-note">
                {{
                  canTransfer
                    ? "чтобы выйти, передай владение через меню участника."
                    : "чтобы выйти, добавь участника и передай ему владение."
                }}
              </p>
            </template>
          </SharedContent>
        </template>
        <SharedContent
          v-else-if="page === 'group'"
          :dialog-id="dialog.dialogId"
          :messaging="messaging"
          :viewport="body"
        />
        <template v-else-if="page === 'person' && currentPerson">
          <Section
            v-if="!readError"
            class="peer-card"
            :surface="false"
            animate-height
          >
            <ProfileCard
              v-if="portraitProfile"
              class="person-portrait ui-revealed"
              :profile="portraitProfile"
              :read-avatar="messaging.profileAvatarBlob"
              :read-banner="messaging.profileBannerBlob"
              allow-media-viewer
              @copy="copyProfile"
            >
              <template v-if="dialog.kind === 'DIRECT'" #status>
                <p class="peer-status">
                  <PresenceLabel
                    :activity="presenceActivities.get(currentPerson)"
                    :pending="presencePending"
                    :now="presenceClock"
                  />
                </p>
              </template>
            </ProfileCard>
            <ProfileSkeleton v-else-if="reading" />
          </Section>
          <div class="profile-details">
            <div v-if="readError">
              <p class="form-error" role="alert">{{ readError }}</p>
              <button
                tabindex="-1"
                data-ui-button="secondary"
                class="chat-action"
                @click="readAttempt++"
              >
                повторить
              </button>
            </div>
            <button
              tabindex="-1"
              data-ui-button="primary"
              v-if="currentPerson !== selfId && groupChat"
              class="info-primary"
              :disabled="opening"
              @click="openChat(currentPerson)"
            >
              написать сообщение
            </button>
            <p v-if="openError" class="form-error" role="alert">
              {{ openError }}
            </p>
          </div>
          <SharedContent
            v-if="dialog.kind === 'DIRECT'"
            class="peer-shared"
            peer
            :dialog-id="dialog.dialogId"
            :messaging="messaging"
            :viewport="body"
          />
        </template>
      </div>
    </Transition>
    <ActionMenu
      v-if="groupChat"
      ref="menuRoot"
      popover="manual"
      label="действия с участником"
      :items="menuItems"
      @dismiss="memberMenu.dismiss(true)"
      @toggle="!menuRoot?.isOpen() && memberMenu.dismiss()"
    />
    <Transition name="group-enter">
      <GroupEditor
        v-if="page === 'edit' && detail"
        ref="editor"
        :group="detail"
        :self-id="selfId"
        :messaging="messaging"
        @close="returnToGroup"
        @notice="(message, kind) => emit('notice', message, kind)"
      />
      <div v-else-if="page === 'invite'" class="panel-form group-invite">
        <ProfileLookup
          :find="find"
          :auth-failure="messaging.authFailure"
          action="добавить в группу"
          :self-id="selfId"
          :excluded="memberIds"
          :disabled="locked || memberIds.length > MAX_INITIAL_MEMBERS"
          :read-profile-avatar="messaging.profileAvatarBlob"
          @found="messaging.rememberProfile"
          @select="add"
        />
      </div>
    </Transition>
    <dialog
      ref="confirmationDialog"
      class="modal-card confirmation-dialog chat-glass"
      :aria-labelledby="confirmationId + '-title'"
      :aria-describedby="confirmationId + '-description'"
      @cancel.prevent="closeConfirmation"
    >
      <template v-if="confirmation">
        <h2 :id="confirmationId + '-title'">
          {{ CONFIRMATION_COPY[confirmation.type].title }}
        </h2>
        <p
          v-if="confirmation.type === 'leave'"
          :id="confirmationId + '-description'"
        >
          ты потеряешь доступ к переписке в группе
          <strong>«{{ title }}»</strong>.
        </p>
        <p v-else :id="confirmationId + '-description'">
          <strong>{{ label(confirmation.userId) }}</strong>
          {{
            confirmation.type === "transfer"
              ? "станет владельцем группы."
              : "потеряет доступ к переписке."
          }}
        </p>
        <div class="confirmation-actions">
          <button
            tabindex="-1"
            data-ui-button="secondary"
            type="button"
            class="chat-action"
            autofocus
            @click="closeConfirmation"
          >
            отмена
          </button>
          <button
            tabindex="-1"
            :data-ui-button="
              confirmation.type === 'transfer' ? 'primary' : 'danger'
            "
            type="button"
            class="chat-action"
            :class="
              confirmation.type === 'transfer'
                ? 'confirm-primary'
                : 'confirm-danger'
            "
            :disabled="!canConfirm(confirmation)"
            @click="confirmGroupAction"
          >
            {{ CONFIRMATION_COPY[confirmation.type].action }}
          </button>
        </div>
      </template>
    </dialog>
  </aside>
</template>

<style scoped>
.info-pane {
  width: 100%;
  height: 100%;
  flex: none;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-radius: var(--chat-island-radius);
  overflow: hidden;
  outline: none;
}
.info-toolbar {
  min-height: var(--chat-bar-height);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
}
.info-toolbar h2 {
  flex: 1;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.03em;
}
.info-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--muted);
}
.info-icon:hover {
  background: var(--chat-hover);
  color: var(--violet-dark);
}
.info-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-bottom: 24px;
}
.peer-pane .peer-scroll {
  padding: 0 var(--gutter) max(var(--gutter), env(safe-area-inset-bottom));
  scroll-padding-top: 64px;
  overflow-anchor: none;
  scrollbar-width: none;
}
.peer-scroll .peer-card {
  margin-bottom: var(--gutter);
}
.peer-scroll :deep(.peer-shared) {
  margin: 0 0 var(--gutter);
}
.peer-scroll :deep(.shared-menu) {
  padding: 0 0 var(--gutter);
}
.peer-pane .peer-back {
  display: none;
}
@media (max-width: 780px) {
  .peer-pane .peer-back {
    display: block;
  }
  .peer-pane .peer-cross {
    display: none;
  }
  .messenger .peer-pane {
    background-color: var(--chat-surface);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
.group-portrait {
  --face: clamp(94px, 27cqw, 114px);
}
.panel-top h1.subpage-title {
  font-size: min(30px, 7.5cqw);
}
.group-invite {
  overflow: auto;
  min-height: 0;
  padding-bottom: max(var(--gutter), env(safe-area-inset-bottom));
}
@media (prefers-reduced-motion: no-preference) {
  .group-return-enter-active,
  .group-enter-enter-active {
    transition:
      transform var(--chat-motion-panel) var(--chat-motion-panel-spring),
      opacity var(--chat-motion-fast) ease-out;
  }
  .group-enter-enter-from {
    transform: translateX(12%);
    opacity: 0;
  }
  .group-return-enter-from {
    transform: translateX(-12%);
    opacity: 0;
  }
}
.group-count {
  font-size: 14px;
  line-height: 20px;
  margin-top: 5px;
  color: var(--muted);
}
.group-cover {
  height: 100%;
  background: linear-gradient(
    125deg,
    hsl(var(--group-hue) 36% 31%),
    hsl(var(--group-hue) 41% 48%)
  );
  position: relative;
  overflow: hidden;
  isolation: isolate;
}
.group-cover::before {
  content: "";
  position: absolute;
  width: 220px;
  height: 220px;
  border-radius: 50%;
  border: 1px solid #ffffff36;
  left: -120px;
  top: -164px;
  box-shadow:
    0 0 0 18px #ffffff0a,
    0 0 0 19px #ffffff29,
    0 0 0 40px #ffffff0a,
    0 0 0 41px #ffffff22,
    0 0 0 63px #ffffff08,
    0 0 0 64px #ffffff1a;
}
.group-cover::after {
  content: "";
  position: absolute;
  inset: 62% -15% -62% -15%;
  background: hsl(var(--group-hue) 42% 60%);
  border-radius: 50% 65% 0 0;
  transform: rotate(-6deg);
  z-index: -1;
}
.group-portrait .group-cover img {
  inset: auto;
  right: 2%;
  bottom: -8%;
}
.group-cover img {
  position: absolute;
  height: 88%;
  width: auto;
  object-fit: contain;
  transform-origin: 80% 100%;
  animation: cover-fox-in 340ms var(--chat-motion-ease) both;
}
@keyframes cover-fox-in {
  from {
    transform: translate(8px, 6px) scale(0.96);
  }
}
@media (prefers-reduced-motion: reduce) {
  .group-cover img {
    animation: none;
  }
}
.roster {
  padding: 0 4px 4px;
}
.invite-button,
.person-row,
.info-action {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px;
  border-radius: var(--chat-island-radius);
  text-align: left;
  background: transparent;
  border: 0;
  color: var(--ink);
  min-height: 61px;
}
.roster .invite-button {
  color: var(--violet-dark);
  font-size: 15px;
}
.invite-button span {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.roster .person-row {
  line-height: 1.28;
  touch-action: pan-y;
  -webkit-touch-callout: none;
}
.person-row :deep(.chat-avatar),
.avatar-skeleton {
  --avatar-size: 44px;
}
.avatar-skeleton {
  width: 44px;
  height: 44px;
  border-radius: 50%;
}
.name-skeleton {
  width: 44%;
  height: 14px;
  border-radius: 7px;
}
.person-row.menu-open,
.invite-button:hover,
.person-row:hover,
.info-action:hover {
  background: var(--chat-hover);
}
.member-copy strong {
  overflow: hidden;
}

.roster ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
.member-copy {
  min-width: 0;
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
}
.member-copy strong {
  display: flex;
  font-size: 15px;
  font-weight: 600;
}
.member-copy small {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 13px;
  color: var(--muted);
}
.member-presence {
  min-block-size: 1.25em;
}
.role-label {
  color: var(--violet-dark);
  font-size: 12px;
}
.profile-details,
.panel-form,
.panel-feedback {
  padding: 20px 24px;
}
.profile-details:empty {
  display: none;
}
.panel-form .info-primary {
  margin-top: 20px;
}
.info-primary {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  font-size: 14px;
}
.info-pane button:disabled {
  opacity: 0.55;
}
.danger {
  color: var(--chat-danger);
}
.owner-note {
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted);
  margin: 0 24px 16px;
}
.panel-feedback {
  font-size: 13px;
}
.panel-feedback button {
  margin-top: 8px;
}
@media (max-width: 780px) {
  .info-pane {
    --chat-glass-tint: 90%;
  }
  .info-toolbar {
    min-height: 60px;
  }
}
</style>
