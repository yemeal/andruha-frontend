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
import {
  ArrowLeft,
  ChevronRight,
  Pencil,
  UserMinus,
  KeyRound,
  X,
} from "@lucide/vue";
import { ApiError, humanError, type PublicProfile } from "../api";
import {
  MAX_GROUP_TITLE_LENGTH,
  MAX_INITIAL_MEMBERS,
  type Dialog,
  type GroupAction,
} from "../messaging/http";
import type { createMessagingSession } from "../messaging/session";
import {
  AVATAR_ACCEPT,
  prepareUploads,
  type Attachment,
  type MediaUpload,
} from "../messaging/media";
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
import UploadConfirmation from "./UploadConfirmation.vue";
import "./profile/profile-layout.css";
import ProfileCard from "./profile/ProfileCard.vue";

const CONFIRMATION_COPY = {
  transfer: { title: "передать владение?", action: "передать владение" },
  remove: { title: "исключить участника?", action: "исключить" },
  leave: { title: "выйти из группы?", action: "выйти" },
  avatar: { title: "убрать фото группы?", action: "убрать фото" },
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
type Page = "group" | "person" | "edit" | "invite" | "transfer";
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
const avatarPicker = ref<HTMLInputElement>();
const avatarUpload = ref<MediaUpload[]>();
const avatarError = ref("");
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
const nameInput = ref("");
const normalized = computed(() => nameInput.value.normalize("NFC").trim());
const tooLong = computed(
  () => [...normalized.value].length > MAX_GROUP_TITLE_LENGTH,
);
const groupChat = computed(() => props.dialog.kind === "GROUP");
const isMember = computed(
  () => !!currentPerson.value && memberIds.value.includes(currentPerson.value),
);
const canTransfer = computed(
  () =>
    editable.value &&
    owner.value === props.selfId &&
    memberIds.value.length > 1,
);
const heading = computed(
  () =>
    ({
      group: props.dialog.kind === "SAVED" ? "избранное" : "о группе",
      person: currentPerson.value === props.selfId ? "твой профиль" : "профиль",
      edit: "настройки группы",
      invite: "добавить участника",
      transfer: "новый владелец",
    })[page.value],
);
const pane = ref<HTMLElement>();
const body = ref<HTMLElement>();
type ConfirmationAction =
  | { type: "transfer" | "remove"; userId: string }
  | { type: "leave" }
  | { type: "avatar"; objectId: null };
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
function show(next: Page, id?: string) {
  currentPerson.value = id;
  if (next === "edit") nameInput.value = title.value;
  page.value = next;
}
function back() {
  if (page.value === "group" || props.personId || !groupChat.value) {
    emit("close");
    return;
  }
  const previous = page.value;
  const target = currentPerson.value;
  show(page.value === "transfer" ? "edit" : "group");
  void nextTick(() => {
    const origin =
      target &&
      Array.from(
        pane.value?.querySelectorAll<HTMLButtonElement>("[data-member]") ?? [],
      ).find((button) => button.dataset.member === target);
    if (origin) origin.focus();
    else
      pane.value
        ?.querySelector<HTMLButtonElement>(`[data-open="${previous}"]`)
        ?.focus();
  });
}
defineExpose({ back });
function onKey(event: KeyboardEvent) {
  if (
    event.key === "Escape" &&
    !pane.value?.querySelector(".photo-viewer[open]") &&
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
watch(
  page,
  () => {
    if (body.value) body.value.scrollTop = 0;
    pane.value?.focus({ preventScroll: true });
  },
  { flush: "post" },
);
watch(
  [body, page, presenceAvailable, () => memberIds.value.join("\n")],
  ([root, current, available], _previous, onCleanup) => {
    if (!root || current !== "group" || !groupChat.value || !available) return;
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
    for (const row of root.querySelectorAll(".roster [data-member]"))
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
watch(canTransfer, (allowed) => {
  if (!allowed && page.value === "transfer") show("group");
});
watch([owner, page], ([id, currentPage]) => {
  if (id !== props.selfId || currentPage !== "edit") {
    avatarUpload.value = undefined;
    avatarError.value = "";
  }
});

function chooseGroupAvatar() {
  avatarPicker.value?.click();
}

function selectGroupAvatar(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || locked.value || owner.value !== props.selfId) return;
  avatarError.value = "";
  try {
    avatarUpload.value = prepareUploads([file], "avatar");
  } catch (cause) {
    if (cause instanceof Error) avatarError.value = cause.message;
  }
}

async function saveGroupAvatar(_caption: string, [attachment]: Attachment[]) {
  if (owner.value !== props.selfId)
    throw new Error("настройки группы недоступны.");
  const saved = await props.messaging.runGroup(
    props.dialog.dialogId,
    {
      type: "avatar",
      dialogId: props.dialog.dialogId,
      objectId: attachment.objectId,
    },
    avatarUpload.value?.[0].file.slice(
      0,
      attachment.sizeBytes,
      attachment.mediaType,
    ),
  );
  if (!saved)
    throw new Error(
      operation.value?.problem?.text ?? "не удалось сохранить фото группы.",
    );
  return true;
}

async function run(action?: GroupAction) {
  const from = page.value;
  const target = currentPerson.value;
  if (await props.messaging.runGroup(props.dialog.dialogId, action)) {
    if (
      page.value === from &&
      currentPerson.value === target &&
      groupChat.value
    )
      show("group");
  }
}
function rename() {
  if (
    editable.value &&
    !locked.value &&
    normalized.value &&
    !tooLong.value &&
    normalized.value !== title.value
  )
    void run({
      type: "rename",
      dialogId: props.dialog.dialogId,
      title: normalized.value,
    });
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
  if (action.type === "avatar")
    return owner.value === props.selfId && !!detail.value?.avatarObjectId;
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
    :class="{ 'profile-pane peer-pane': page === 'person' }"
    tabindex="-1"
    :aria-label="heading"
  >
    <header v-if="page === 'person'" class="panel-top sidebar-title">
      <button
        data-ui-button="icon"
        type="button"
        class="round peer-close"
        aria-label="назад"
        @click="back"
      >
        <X class="peer-cross" /><ArrowLeft class="peer-back" />
      </button>
      <h1>{{ heading }}</h1>
    </header>
    <header v-else class="info-toolbar">
      <button
        tabindex="-1"
        data-ui-button="icon"
        class="info-icon"
        :aria-label="
          page === 'group' || personId || !groupChat ? 'закрыть' : 'назад'
        "
        @click="back"
      >
        <X
          v-if="page === 'group' || personId || !groupChat"
          :size="20"
        /><ArrowLeft v-else :size="20" />
      </button>
      <h2>{{ heading }}</h2>
      <button
        tabindex="-1"
        data-ui-button="icon"
        v-if="page === 'group' && editable"
        class="info-icon"
        aria-label="редактировать группу"
        data-open="edit"
        title="редактировать группу"
        @click="show('edit')"
      >
        <Pencil :size="18" />
      </button>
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
    <div
      :key="page"
      ref="body"
      class="info-scroll"
      :class="{ 'peer-scroll': page === 'person' }"
    >
      <template v-if="page === 'group' && groupChat">
        <div :class="['group-portrait', 'tone-' + avatarTone(dialog.dialogId)]">
          <div class="group-cover" aria-hidden="true">
            <img src="/group-cover-fox.webp" alt="" />
          </div>
          <ChatAvatar
            class="group-monogram"
            kind="group"
            :avatar-object-id="detail?.avatarObjectId"
            :read-group-avatar="messaging.avatarBlob"
            :name="title"
            :identity="dialog.dialogId"
          />
          <h3>{{ title }}</h3>
          <p>{{ memberCount(memberIds.length) }}</p>
        </div>
      </template>
      <SharedContent
        v-if="page === 'group'"
        :dialog-id="dialog.dialogId"
        :messaging="messaging"
        :viewport="body"
      />
      <template v-if="(page === 'group' && groupChat) || page === 'transfer'">
        <section class="roster" aria-label="участники группы">
          <div v-if="page === 'group'" class="roster-title">
            <h3>участники</h3>
            <button
              tabindex="-1"
              data-ui-button="secondary"
              v-if="memberIds.length <= MAX_INITIAL_MEMBERS"
              class="invite-button"
              data-open="invite"
              :disabled="locked"
              @click="show('invite')"
            >
              добавить
            </button>
          </div>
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
            <li
              v-for="id in page === 'transfer'
                ? memberIds.filter((item) => item !== owner)
                : memberIds"
              :key="id"
            >
              <button
                tabindex="-1"
                class="person-row"
                :data-member="id"
                :disabled="page === 'transfer' && locked"
                @click="
                  page === 'transfer'
                    ? askConfirmation({ type: 'transfer', userId: id })
                    : show('person', id)
                "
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
                      page === 'group' && presenceAvailable && id !== selfId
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
                <span v-if="id === owner" class="role-label">владелец</span>
                <ChevronRight :size="16" class="row-arrow" />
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
      </template>
      <template v-else-if="page === 'person' && currentPerson">
        <ProfileCard
          v-if="portraitProfile && !readError"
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
        <div v-else-if="!readError" class="person-portrait">
          <span
            v-if="reading && !portraitProfile"
            class="ui-skeleton avatar-skeleton"
            aria-hidden="true"
          />
          <ChatAvatar
            v-else
            :name="profileName(portraitProfile, currentPerson)"
            :identity="currentPerson"
            :profile-avatar-key="portraitProfile?.avatar_key"
            :read-profile-avatar="messaging.profileAvatarBlob"
          />
          <h3>
            <span
              v-if="reading && !portraitProfile"
              class="ui-skeleton name-skeleton"
              aria-hidden="true"
            />
            <ProfileName
              v-else
              :name="profileName(portraitProfile, currentPerson)"
              :verified="portraitProfile?.is_verified"
            />
          </h3>
          <p v-if="portraitProfile?.username" class="profile-username">
            @{{ portraitProfile.username }}
          </p>
          <p v-if="dialog.kind === 'DIRECT'" class="portrait-presence">
            <PresenceLabel
              :activity="presenceActivities.get(currentPerson)"
              :pending="presencePending"
              :now="presenceClock"
            />
          </p>
        </div>
        <div class="profile-details">
          <p v-if="reading" class="person-bio" role="status">
            <span class="sr-only">загружаем профиль…</span>
            <span class="ui-skeleton name-skeleton" aria-hidden="true" /><br />
            <span class="ui-skeleton preview-skeleton" aria-hidden="true" />
          </p>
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
        <div
          v-if="
            groupChat &&
            isMember &&
            currentPerson !== owner &&
            currentPerson !== selfId
          "
          class="panel-actions"
        >
          <button
            tabindex="-1"
            v-if="canTransfer"
            class="info-action"
            :disabled="locked"
            @click="
              askConfirmation({ type: 'transfer', userId: currentPerson })
            "
          >
            <KeyRound :size="18" />передать владение
          </button>
          <button
            tabindex="-1"
            class="info-action danger"
            :disabled="locked"
            @click="askConfirmation({ type: 'remove', userId: currentPerson })"
          >
            <UserMinus :size="18" />исключить из группы
          </button>
        </div>
      </template>
      <div v-else-if="page === 'invite'" class="panel-form">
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
      <template v-else-if="page === 'edit'">
        <form class="panel-form" @submit.prevent="rename">
          <label class="field-label"
            >название группы<input
              v-model="nameInput"
              data-ui-field="text"
              :aria-invalid="tooLong"
              :aria-describedby="
                tooLong ? confirmationId + '-title-error' : undefined
              "
              required
              :disabled="locked"
          /></label>
          <p
            v-if="tooLong"
            :id="confirmationId + '-title-error'"
            class="ui-field-error"
            role="alert"
          >
            в названии может быть до {{ MAX_GROUP_TITLE_LENGTH }} символов.
          </p>
          <button
            tabindex="-1"
            data-ui-button="primary"
            class="info-primary"
            :disabled="locked || !normalized || tooLong || normalized === title"
          >
            сохранить
          </button>
        </form>
        <div v-if="owner === selfId" class="panel-actions">
          <input
            ref="avatarPicker"
            type="file"
            tabindex="-1"
            :accept="AVATAR_ACCEPT"
            hidden
            @change="selectGroupAvatar"
          />
          <button
            tabindex="-1"
            data-ui-button="secondary"
            type="button"
            class="info-action"
            :disabled="locked"
            @click="chooseGroupAvatar"
          >
            {{
              detail?.avatarObjectId
                ? "сменить фото группы"
                : "добавить фото группы"
            }}
            <ChevronRight :size="16" class="row-arrow" aria-hidden="true" />
          </button>
          <button
            v-if="detail?.avatarObjectId"
            tabindex="-1"
            data-ui-button="danger"
            type="button"
            class="info-action"
            :disabled="locked"
            @click="askConfirmation({ type: 'avatar', objectId: null })"
          >
            убрать фото группы
          </button>
          <p v-if="avatarError" class="form-error" role="alert">
            {{ avatarError }}
          </p>
        </div>
        <div v-if="canTransfer" class="panel-actions">
          <button
            tabindex="-1"
            class="info-action"
            :disabled="locked"
            @click="show('transfer')"
            data-open="transfer"
          >
            передать владение<ChevronRight :size="16" class="row-arrow" />
          </button>
        </div>
        <p v-if="owner === selfId" class="owner-note">
          {{
            canTransfer
              ? "чтобы выйти, передай владение другому участнику."
              : "чтобы выйти, добавь участника и передай ему владение."
          }}
        </p>
      </template>
    </div>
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
        <p
          v-else-if="confirmation.type === 'avatar'"
          :id="confirmationId + '-description'"
        >
          в списке чатов снова будут инициалы группы.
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
    <UploadConfirmation
      v-if="avatarUpload"
      :uploads="avatarUpload"
      :commit="saveGroupAvatar"
      :auth-failure="messaging.authFailure"
      avatar
      @close="avatarUpload = undefined"
    />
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
.peer-scroll :deep(.profile-card) {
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
  margin: 14px 16px 0;
  padding-bottom: 18px;
}
.group-cover {
  height: clamp(110px, 10vw, 154px);
  background: linear-gradient(
    125deg,
    hsl(var(--group-hue) 36% 31%),
    hsl(var(--group-hue) 41% 48%)
  );
  position: relative;
  overflow: hidden;
  border-radius: var(--chat-bubble-radius);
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
.group-cover img {
  position: absolute;
  height: 116%;
  width: auto;
  right: 8%;
  bottom: -18%;
  object-fit: contain;
  transform-origin: 80% 100%;
  animation: cover-fox-in 340ms var(--chat-motion-ease) both;
}
@keyframes cover-fox-in {
  from {
    transform: translate(8px, 6px) scale(0.96);
  }
}
.group-portrait .group-monogram {
  --avatar-size: 64px;
  margin: -30px 0 8px 8px;
  position: relative;
  border: 4px solid var(--chat-surface);
  box-sizing: content-box;
}
.group-portrait h3,
.person-portrait h3 {
  color: var(--ink);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.16;
  letter-spacing: -0.045em;
  overflow-wrap: anywhere;
}
.group-portrait h3,
.group-portrait > p {
  margin-inline: 12px;
}
.group-portrait > p,
.person-portrait > p {
  margin-top: 6px;
  font-size: 13px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.roster {
  padding: 12px 16px 8px;
  border-top: 1px solid var(--line);
}
.roster-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 8px 4px;
}
.roster-title h3 {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.025em;
}
.invite-button {
  display: inline-flex;
  align-items: center;
  border: 0;
  min-height: 44px;
  background: transparent;
  color: var(--violet-dark);
  font-size: 13px;
  font-weight: 600;
}
.invite-button:hover {
  text-decoration: underline;
}
.roster ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
.person-row,
.info-action {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  background: transparent;
  border: 0;
  color: var(--ink);
}
.person-row {
  min-height: 56px;
  border-radius: var(--chat-island-radius);
  padding: 6px 8px;
}
.person-row:hover,
.info-action:hover {
  background: var(--chat-hover);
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
  font-size: 12px;
  color: var(--muted);
}
.member-presence,
.portrait-presence {
  min-block-size: 1.25em;
}
.role-label {
  color: var(--violet-dark);
  font-size: 11px;
}
.row-arrow {
  flex: none;
  color: var(--muted);
}
.person-portrait {
  text-align: center;
  padding: 26px 18px 22px;
  margin: 4px 14px 0;
  border-radius: 26px;
  background:
    radial-gradient(
      ellipse at 50% 20%,
      color-mix(in srgb, var(--violet-dark) 17%, transparent),
      transparent 78%
    ),
    var(--chat-soft);
}
.person-portrait .chat-avatar,
.person-portrait .avatar-skeleton {
  --avatar-size: clamp(94px, 16dvh, 132px);
  box-shadow: 0 0 0 4px var(--chat-surface);
  margin-bottom: 12px;
}
.person-portrait h3 :deep(.profile-name > span) {
  white-space: normal;
  overflow-wrap: anywhere;
}
.person-portrait:has(:deep(img.photo-ready)) {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  text-align: start;
  min-height: clamp(245px, 38dvh, 360px);
  --ink: #fff;
  --muted: #f0efff;
  text-shadow: 0 1px 5px #0f122970;
}
.person-portrait:has(:deep(img.photo-ready)) .chat-avatar {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  border-radius: 0;
  box-shadow: none;
  z-index: -2;
}
.person-portrait:has(:deep(img.photo-ready))::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background: linear-gradient(transparent 27%, #10112d42 52%, #10112dd9);
}
.profile-details,
.panel-form,
.panel-feedback {
  padding: 20px 24px;
}
.profile-details:empty {
  display: none;
}
.person-bio h4 {
  font-size: 12px;
  color: var(--muted);
  font-weight: 500;
  margin: 0 0 6px;
}
.person-bio p {
  font-size: 15px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.person-bio + .info-primary,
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
.panel-form :deep(.lookup-form) {
  margin-top: 0;
}
.panel-form .field-label {
  margin: 0;
}
.panel-actions {
  border-top: 1px solid var(--line);
  padding: 8px 16px;
}
.info-action {
  min-height: 48px;
  padding: 10px 12px;
  border-radius: var(--ui-control-radius);
  font-size: 14px;
}
.info-action .row-arrow {
  margin-left: auto;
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
  .group-cover {
    height: 116px;
  }
  .info-toolbar {
    min-height: 60px;
  }
}
</style>
