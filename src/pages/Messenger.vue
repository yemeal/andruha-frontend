<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import { RouterLink, useRouter } from "vue-router";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Copy,
  LoaderCircle,
  Pencil,
  SquarePen,
  Search,
  Settings2,
  Trash2,
  Users,
  X,
} from "@lucide/vue";
import {
  ApiError,
  findProfile,
  getCurrentUser,
  getMyProfile,
  getPublicProfile,
  humanError,
  logout,
  updateMyProfile,
  type CurrentUser,
  type Profile,
  type PublicProfile,
  type Theme,
} from "../api";
import { createAppearanceSettings } from "../appearance";
import {
  MAX_MESSAGE_LENGTH,
  messagesError,
  newCommandId,
  type Dialog,
  type GroupAction,
  type MessageReader,
  type Message as ConfirmedMessage,
} from "../messaging/http";
import {
  createMessagingSession,
  type ReceiptStatus,
} from "../messaging/session";
import ChatInfoPanel from "../components/ChatInfoPanel.vue";
import ChatAvatar from "../components/ChatAvatar.vue";
import ConversationHistoryList from "../components/ConversationHistoryList.vue";
import NewChatDialog from "../components/NewChatDialog.vue";
import ProfileName from "../components/ProfileName.vue";
import SavedSearchDialog from "../components/SavedSearchDialog.vue";
import SegmentedControl from "../components/SegmentedControl.vue";
import {
  avatarUrl,
  memberCount,
  profileName,
  type HistoryMessage,
} from "../messaging/presentation";

const MESSAGE_HOLD_MS = 450;
const MESSAGE_HOLD_MOVE_PX = 10;
const VISIBLE_HISTORY_SIZE = 80;
const VIRTUAL_HISTORY_MINIMUM = 4_000;
const VIRTUAL_WINDOW_MINIMUM = 2 * VISIBLE_HISTORY_SIZE;
const SCROLL_END_CONTROL_DISTANCE = 72;
const SIDEBAR_WIDTH_KEY = "andruha:chat-sidebar-width";
const SIDEBAR_MIN_WIDTH = 248;
const SIDEBAR_MAX_WIDTH = 700;
const SIDEBAR_KEYBOARD_STEP = 24;
const SIDEBAR_RESIZE_EDGE = 8;
const APPEARANCES = [
  { value: "system", label: "системная" },
  { value: "light", label: "светлая" },
  { value: "dark", label: "тёмная" },
] as const;
const RECEIPT_LABELS: Record<ReceiptStatus, string> = {
  sent: "отправлено",
  delivered: "доставлено",
  read: "прочитано",
};

const router = useRouter();
type Chat = {
  id: string;
  name: string;
  namePending?: boolean;
  kind: Dialog["kind"];
  personId?: string;
  person?: PublicProfile;
  preview: string;
  newCount: number;
  time?: string;
  subtitle?: string;
  group?: boolean;
};
const user = ref<CurrentUser | null>(null);
const profile = ref<Profile | null>(null);
const sessionLoading = ref(true);
const sessionError = ref("");
const screen = new AbortController();
const touchPointer = window.matchMedia("(pointer: coarse)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const systemDark = ref(colorScheme.matches);
const appearanceSettings = createAppearanceSettings(screen.signal);
const { appearance } = appearanceSettings;
const appearanceDraft = ref<Theme>();
const selectedAppearance = computed(
  () => appearanceDraft.value ?? appearance.value,
);
const displayedAppearance = ref<Theme>(appearance.value);
const theme = computed(() =>
  displayedAppearance.value === "system"
    ? systemDark.value
      ? "dark"
      : "light"
    : displayedAppearance.value,
);
const shiftingAppearance = ref(false);
let appearanceChange = 0;
let appearanceOrigin: { x: number; y: number } | undefined;
colorScheme.addEventListener(
  "change",
  (event) => {
    systemDark.value = event.matches;
  },
  { signal: screen.signal },
);
watch(selectedAppearance, showAppearance);
const mobileLayout = window.matchMedia(
  "(max-width: 780px), (pointer: coarse) and (max-width: 1024px) and (max-height: 500px)",
);
const compactLayout = window.matchMedia("(max-width: 1080px)");
const isMobile = ref(mobileLayout.matches);
const isCompact = ref(compactLayout.matches);
const messengerViewport = ref<HTMLElement | null>(null);
const messaging = createMessagingSession(expireSession);
const {
  activeId,
  activeFeed,
  dialogList,
  peerTyping,
  groups,
  groupOperations,
  accessNotice,
  listLoading,
  listProblem,
  syncProblem,
} = messaging;
const chatListProblem = computed(() => listProblem.value ?? syncProblem.value);
const retryingChats = ref(false);
const timeFormat = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
});
const activeGroup = computed(() =>
  dialogList.value.find(
    (dialog) => dialog.dialogId === activeId.value && dialog.kind === "GROUP",
  ),
);
const chats = computed<Chat[]>(() =>
  dialogList.value.map((dialog) => {
    const personId =
      dialog.kind === "DIRECT"
        ? dialog.participantIds.find((id) => id !== user.value?.id)
        : undefined;
    const person = personId ? messaging.profiles.get(personId) : undefined;
    return {
      id: dialog.dialogId,
      name: dialogName(dialog),
      namePending: !!personId && !person && messaging.profilePending(personId),
      kind: dialog.kind,
      personId,
      person,
      preview:
        dialog.lastMessage?.text ??
        (dialog.kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
          : ""),
      newCount: messaging.newMessageCount(dialog.dialogId),
      time: dialog.lastMessage
        ? timeFormat.format(new Date(dialog.lastMessage.sentAt))
        : undefined,
      group: dialog.kind === "GROUP",
      subtitle:
        dialog.kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
          : person?.username
            ? "@" + person.username
            : undefined,
    };
  }),
);
const confirmedHistory = computed(() =>
  [...(activeFeed.value?.messages.values() ?? [])].sort(
    (a, b) => a.position - b.position,
  ),
);
const savedSearchContext = ref<{
  messageId: string;
  start: number;
  end: number;
  previous: HistoryPosition;
}>();
const historyStarts = reactive(new Map<string, number>());
const historyStart = computed(() => {
  const history = confirmedHistory.value;
  return (
    historyStarts.get(activeId.value ?? "") ??
    (history.length > VISIBLE_HISTORY_SIZE
      ? history[history.length - VISIBLE_HISTORY_SIZE].position
      : 0)
  );
});
const hasOlderMessages = computed(
  () =>
    !!activeFeed.value?.loaded &&
    !savedSearchContext.value &&
    (confirmedHistory.value[0]?.position ?? 0) < historyStart.value,
);
const messages = computed<HistoryMessage[]>(() => {
  const feed = activeFeed.value;
  if (!feed) return [];
  const context = savedSearchContext.value;
  const start = context?.start ?? (feed.loaded ? historyStart.value : 0);
  const confirmed = (feed.loaded ? confirmedHistory.value : [])
    .filter(
      (message) =>
        message.position >= start &&
        (!context || message.position <= context.end),
    )
    .map((message) => ({
      id: message.messageId,
      key:
        message.senderId === user.value?.id && message.clientMessageId
          ? `send:${message.clientMessageId}`
          : `message:${message.messageId}`,
      text: message.text ?? "",
      mine: message.senderId === user.value?.id,
      senderId: message.senderId,
      sentAt: message.sentAt,
      confirmed: message,
      get receiptStatus() {
        return message.senderId === user.value?.id
          ? messaging.receiptStatus(message)
          : undefined;
      },
    }));
  return context
    ? confirmed
    : [
        ...confirmed,
        ...[...feed.pending.values()].map((pending) => ({
          id: pending.request.clientMessageId,
          key: `send:${pending.request.clientMessageId}`,
          text: pending.request.text,
          mine: true,
          senderId: user.value?.id,
          sentAt: pending.createdAt,
          pending,
        })),
      ];
});
const activeChat = computed(() =>
  chats.value.find((chat) => chat.id === activeId.value),
);
const previousPageTitle = document.title;
watch(
  () => activeChat.value?.name ?? "андрюха",
  (title) => {
    document.title = title;
  },
  { immediate: true },
);
onUnmounted(() => {
  document.title = previousPageTitle;
});

function peerProfile(dialog: Dialog) {
  const peer = dialog.participantIds.find((id) => id !== user.value?.id);
  return peer ? messaging.profiles.get(peer) : undefined;
}
function participantName(id: string) {
  return profileName(
    id === user.value?.id ? profile.value : messaging.profiles.get(id),
    id,
  );
}
function dialogName(dialog: Dialog) {
  if (dialog.kind === "SAVED") return "избранное";
  if (dialog.kind === "GROUP")
    return groups.get(dialog.dialogId)?.title ?? "группа";
  const person = peerProfile(dialog);
  return person ? profileName(person) : "собеседник";
}
const search = ref("");
const filtered = computed(() =>
  chats.value.filter((chat) =>
    chat.name.toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
);
const focusedChatId = ref<string>();
const tabChatId = computed(
  () =>
    filtered.value.find((chat) => chat.id === focusedChatId.value)?.id ??
    filtered.value.find((chat) => chat.id === activeId.value)?.id ??
    filtered.value[0]?.id,
);
const mobileBackButton = ref<HTMLButtonElement>();
const chatList = ref<HTMLElement>();
const newChatButton = ref<HTMLButtonElement>();
watch(filtered, async () => {
  const row = document.activeElement;
  if (
    !(row instanceof HTMLButtonElement) ||
    !row.classList.contains("chat-item") ||
    !chatList.value?.contains(row)
  )
    return;
  await nextTick();
  if (row.isConnected && document.activeElement === document.body)
    row.focus({ preventScroll: true });
});
let viewTransition: ViewTransition | undefined;
let chatNavigation = 0;
let infoNavigation = 0;
const draft = computed({
  get: () => messaging.drafts.get(activeId.value ?? "") ?? "",
  set: (text: string) => {
    if (activeId.value) messaging.setDraft(activeId.value, text);
  },
});
type EditState = {
  message: ConfirmedMessage;
  text: string;
  busy: boolean;
  problem: string;
  conflict: boolean;
  command?: { text: string; version: number; key: string };
};
const editing = ref<EditState>();
const composerInput = ref<HTMLInputElement | HTMLTextAreaElement>();
const sendPlane = ref<SVGSVGElement>();
const composerText = computed({
  get: () => editing.value?.text ?? draft.value,
  set: (text: string) => {
    if (editing.value) editing.value.text = text;
    else {
      draft.value = text;
      messaging.composerTyping(text);
    }
  },
});
const messageTooLong = computed(
  () => Array.from(composerText.value.trim()).length > MAX_MESSAGE_LENGTH,
);
const hasComposerContent = computed(
  () =>
    !!composerText.value.trim() ||
    !!editing.value?.message.attachmentIds.length,
);
const messageMenu = ref<HTMLElement>();
const menuMessage = ref<ConfirmedMessage>();
const copyError = ref(false);
let messageMenuTrigger: HTMLElement | undefined;
let ignoreMessageHoldClick = false;
let messageHold:
  { timer: number; pointerId: number; x: number; y: number } | undefined;
const deleteDialog = ref<HTMLDialogElement>();
const deletion = ref<{
  message: ConfirmedMessage;
  key: string;
  busy: boolean;
  problem: string;
}>();
const historyViewport = ref<HTMLElement | null>(null);
const historyList = ref<{
  mountMessage: (messageId: string) => Promise<void>;
  scrollToEnd: (smooth: boolean) => boolean;
}>();
const virtualHistory = computed(() => {
  const feed = activeFeed.value;
  if (!feed?.loaded || feed.messages.size < VIRTUAL_HISTORY_MINIMUM)
    return false;
  const history = confirmedHistory.value;
  return (
    history[history.length - VIRTUAL_WINDOW_MINIMUM].position >=
    historyStart.value
  );
});
const readersDialog = ref<HTMLDialogElement>();
const readers = ref<{
  message: ConfirmedMessage;
  items: Map<string, MessageReader>;
  cursor: string | null;
  busy: boolean;
  problem: string;
}>();
const conversationHeader = ref<HTMLElement | null>(null);
const chatFooter = ref<HTMLElement | null>(null);
const chatFooterHeight = ref(0);
type HistoryPosition = {
  atEnd: boolean;
  top: number;
  anchor?: string;
  offset: number;
};
const historyPositions = new Map<string, HistoryPosition>();
const showScrollEnd = ref(false);
const newIncoming = reactive(new Set<string>());
let lastObservedPosition = 0;
let restoredHistory: string | null = null;
let followHistoryEnd = true;
const modal = ref<"profile" | "find" | "create" | "saved-search" | null>(null);
const modalCard = ref<HTMLElement | null>(null);
const modalLeaving = ref(false);
const modalActive = computed(() => !!modal.value || modalLeaving.value);
const liveOpenBusy = ref(false);
const liveOpenError = ref("");
const openRetryAt = ref(0);
type InfoSelection = { personId?: string; fromHeader: boolean };
const panel = ref<InfoSelection | null>(null);
const layoutWidth = ref(window.innerWidth);
const preferredSidebarWidth = ref<number | null>(readSidebarWidth());
const maxSidebarWidth = computed(() => {
  const width = layoutWidth.value;
  const inset = Math.min(16, Math.max(10, width * 0.012));
  const info =
    !isCompact.value && panel.value
      ? Math.min(400, Math.max(320, width * 0.26)) + inset
      : 0;
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(
      SIDEBAR_MAX_WIDTH,
      Math.floor(width - 77 - 4 * inset - info - 336),
    ),
  );
});
const sidebarWidth = computed(() =>
  Math.min(
    preferredSidebarWidth.value ?? (layoutWidth.value <= 1150 ? 320 : 360),
    maxSidebarWidth.value,
  ),
);
let sidebarDrag: { pointer: number; x: number; width: number } | undefined;
const chatInfoTrigger = ref<HTMLElement>();
const chatInfoSheet = ref<HTMLElement>();
let panelTrigger: { element: HTMLButtonElement; byPointer: boolean } | null =
  null;
let cancelAvatarTransition: (() => void) | undefined;
const activeDialog = computed(() =>
  dialogList.value.find((dialog) => dialog.dialogId === activeId.value),
);
const avatarBase = import.meta.env.VITE_PROFILE_AVATAR_BASE_URL;
function openHeaderInfo(event: MouseEvent) {
  if (panel.value?.fromHeader) closeInfo();
  else openInfo(event, activeChat.value?.personId, true);
}

function openInfo(event: MouseEvent, personId?: string, fromHeader = false) {
  if (!activeDialog.value || (activeDialog.value.kind !== "GROUP" && !personId))
    return;
  const element = event.currentTarget;
  panelTrigger =
    element instanceof HTMLButtonElement
      ? { element, byPointer: event.detail > 0 }
      : null;
  void updateInfo({ personId, fromHeader });
  if (activeGroup.value && !personId)
    void messaging.refreshGroupDetails(activeGroup.value.dialogId);
}
function closeInfo() {
  void updateInfo(null);
}

function profileAvatar(selection: InfoSelection) {
  return chatInfoSheet.value?.querySelector<HTMLElement>(
    selection.personId ? ".person-portrait .chat-avatar" : ".group-monogram",
  );
}

async function updateInfo(next: InfoSelection | null) {
  if (screen.signal.aborted) return;
  const navigation = ++infoNavigation;
  const dialogId = activeId.value;
  const trigger = panelTrigger;
  const previous = panel.value;
  const history =
    !isCompact.value && Boolean(next) !== Boolean(previous)
      ? historyViewport.value
      : null;
  const readingPosition =
    history && restoredHistory === dialogId && !followHistoryEnd
      ? historyPosition(history)
      : undefined;
  const moveAvatar = prepareAvatarTransition(
    next?.fromHeader && !previous
      ? avatarIn(chatInfoTrigger.value)
      : !next && previous?.fromHeader
        ? profileAvatar(previous)
        : undefined,
  );
  viewTransition?.skipTransition();
  panel.value = next;
  liveOpenError.value = "";
  await nextTick();
  if (navigation !== infoNavigation || dialogId !== activeId.value) return;
  if (history && readingPosition) {
    const restore = () => {
      if (navigation === infoNavigation && history === historyViewport.value)
        void restoreHistoryPosition(history, readingPosition);
    };
    const reflow = next
      ? undefined
      : history
          .getAnimations()
          .find(
            (motion) =>
              "transitionProperty" in motion &&
              motion.transitionProperty === "--chat-history-wrap-width",
          );
    if (reflow) {
      const scrollTop = history.scrollTop;
      void reflow.finished.then(
        () => {
          if (history.scrollTop === scrollTop) restore();
        },
        () => {},
      );
    } else {
      restore();
    }
  }
  moveAvatar?.(
    next ? profileAvatar(next) : avatarIn(chatInfoTrigger.value),
    "panel",
  );
  if (next) return;
  const target = trigger?.element.isConnected
    ? trigger.element
    : chatInfoTrigger.value;
  target?.focus({ preventScroll: true });
  if (!trigger?.byPointer || !target?.matches(":focus-visible")) return;
  target.setAttribute("data-pointer-focus-return", "");
  const untilNavigation = new AbortController();
  function clearFocusReturn() {
    target?.removeAttribute("data-pointer-focus-return");
    untilNavigation.abort();
  }
  target.addEventListener("blur", clearFocusReturn, {
    signal: untilNavigation.signal,
  });
  target.addEventListener("keydown", clearFocusReturn, {
    signal: untilNavigation.signal,
  });
}
watch(activeId, () => {
  cancelAvatarTransition?.();
  panel.value = null;
  editing.value = undefined;
  cancelMessageHold();
  closeMessageMenu();
  closeReaders(false);
  if (deleteDialog.value?.open) closeDelete(false);
});
watch(
  () =>
    readers.value &&
    activeFeed.value?.messages.has(readers.value.message.messageId),
  (exists) => {
    if (exists === false) closeReaders(false);
  },
);
watch(
  activeId,
  (_id, previousId) => {
    const viewport = historyViewport.value;
    if (previousId && restoredHistory === previousId && viewport)
      historyPositions.set(
        previousId,
        savedSearchContext.value?.previous ?? historyPosition(viewport),
      );
    savedSearchContext.value = undefined;
    if (modal.value === "saved-search") modal.value = null;
    restoredHistory = null;
    followHistoryEnd = true;
    showScrollEnd.value = false;
    newIncoming.clear();
    lastObservedPosition = 0;
  },
  { flush: "sync" },
);
watch(
  [historyViewport, messages, () => activeFeed.value?.loaded],
  async ([viewport]) => {
    const id = activeId.value;
    if (!id || viewport?.dataset.dialogId !== id || !activeFeed.value?.loaded)
      return;
    if (restoredHistory !== id) {
      restoredHistory = id;
      if (!historyStarts.has(id)) historyStarts.set(id, historyStart.value);
      await nextTick();
      if (viewport !== historyViewport.value || id !== activeId.value) return;
      await restoreHistoryPosition(viewport, historyPositions.get(id));
      if (viewport !== historyViewport.value || id !== activeId.value) return;
    } else if (followHistoryEnd) scrollHistoryToEnd(viewport);
    else {
      for (const messageId of newIncoming) {
        if (!activeFeed.value.messages.has(messageId))
          newIncoming.delete(messageId);
      }
      for (const message of confirmedHistory.value) {
        if (
          message.position > lastObservedPosition &&
          message.senderId !== user.value?.id
        )
          newIncoming.add(message.messageId);
      }
    }
    lastObservedPosition = Math.max(
      lastObservedPosition,
      confirmedHistory.value.at(-1)?.position ?? 0,
    );
    updateHistoryScroll(viewport);
    scheduleVisibleRead();
  },
  { flush: "post" },
);
watch(virtualHistory, async () => {
  const viewport = historyViewport.value;
  if (
    !viewport ||
    !restoredHistory ||
    viewport.dataset.dialogId !== activeId.value
  )
    return;
  const position = historyPosition(viewport);
  await nextTick();
  if (viewport !== historyViewport.value) return;
  await restoreHistoryPosition(viewport, position);
});
watch(
  () =>
    editing.value &&
    activeFeed.value?.messages.has(editing.value.message.messageId),
  (visible) => {
    if (visible === false) stopEdit();
  },
);
watch(
  () =>
    menuMessage.value &&
    activeFeed.value?.messages.has(menuMessage.value.messageId),
  (visible) => {
    if (visible === false) closeMessageMenu();
  },
);
const groupTitle = ref("");
const selectedMembers = ref<PublicProfile[]>([]);
const groupOperation = computed(() => groupOperations.get("create"));
const knownPeople = computed(() => {
  const people = new Map<string, PublicProfile>();
  for (const dialog of dialogList.value) {
    for (const id of dialog.participantIds) {
      if (id === user.value?.id || people.has(id)) continue;
      const person = messaging.profiles.get(id);
      if (person) people.set(id, person);
    }
  }
  return Array.from(people.values());
});
let previousFocus: HTMLElement | null = null;
watch(modal, async (next, previous) => {
  if (previous === "profile" && next !== previous)
    appearanceDraft.value = undefined;
  if (next) {
    panel.value = null;
    if (openRetryAt.value <= Date.now()) liveOpenError.value = "";
  }
  if (next && !previous)
    previousFocus = document.activeElement as HTMLElement | null;
  await nextTick();
  if (next === "profile" && modal.value === next) modalCard.value?.focus();
  else if (previous === "saved-search") restoreModalFocus();
});
function restoreModalFocus() {
  if (!modalActive.value) previousFocus?.focus({ preventScroll: true });
}
function startModalLeave(element: Element) {
  modalLeaving.value = true;
  element.setAttribute("inert", "");
}
function finishModalLeave() {
  modalLeaving.value = false;
  void nextTick(restoreModalFocus);
}
const editName = ref("");
const editUsername = ref("");
const editBio = ref("");
const saveError = ref("");
const saveBusy = ref(false);

onMounted(async () => {
  try {
    user.value = await getCurrentUser(screen.signal);
    if (screen.signal.aborted) return;
    appearanceSettings.start(user.value.id);
    messaging.start(user.value.id);
    sessionLoading.value = false;
    try {
      profile.value = await getMyProfile(screen.signal);
    } catch (cause) {
      messaging.authFailure(cause);
    }
  } catch (cause) {
    if (screen.signal.aborted) return;
    if (
      cause instanceof ApiError &&
      (cause.status === 401 || cause.status === 403)
    ) {
      await router.replace("/login");
      return;
    }
    sessionError.value = humanError(cause);
  } finally {
    sessionLoading.value = false;
  }
});

function expireSession() {
  screen.abort();
  user.value = null;
  profile.value = null;
  closeModal();
  void router.replace("/login");
}
function canDelete(message: ConfirmedMessage) {
  const id = user.value?.id;
  return (
    !!id &&
    (message.senderId === id || groups.get(message.dialogId)?.ownerId === id)
  );
}

function hasMessageActions(
  message?: ConfirmedMessage,
): message is ConfirmedMessage {
  return (
    !!message &&
    (!!message.text || canDelete(message) || canShowReaders(message))
  );
}

function canShowReaders(message: ConfirmedMessage) {
  return (
    activeDialog.value?.kind === "GROUP" && message.senderId === user.value?.id
  );
}

async function showReaders(message: ConfirmedMessage) {
  closeMessageMenu();
  readers.value = {
    message,
    items: new Map(),
    cursor: null,
    busy: false,
    problem: "",
  };
  await nextTick();
  if (readers.value?.message.messageId !== message.messageId) return;
  readersDialog.value?.showModal();
  void loadReaders();
}

function closeReaders(restoreFocus = true) {
  if (!readers.value) return;
  readersDialog.value?.close();
  readers.value = undefined;
  if (restoreFocus && messageMenuTrigger?.isConnected)
    messageMenuTrigger.focus({ preventScroll: true });
}

async function loadReaders() {
  const state = readers.value;
  if (!state || state.busy) return;
  state.busy = true;
  state.problem = "";
  try {
    const page = await messaging.readReaders(state.message, state.cursor);
    if (!page || state !== readers.value) return;
    if (page.nextCursor && page.nextCursor === state.cursor)
      throw new Error("reader cursor did not advance");
    for (const item of page.items) {
      if (
        item.statusVersion >
        (state.items.get(item.readerId)?.statusVersion ?? -1)
      )
        state.items.set(item.readerId, item);
    }
    state.cursor = page.nextCursor;
  } catch (cause) {
    if (state !== readers.value) return;
    if (
      cause instanceof ApiError &&
      cause.status === 400 &&
      cause.code === "invalid_cursor"
    ) {
      state.cursor = null;
      state.items.clear();
    }
    state.problem = messagesError(cause);
  } finally {
    state.busy = false;
  }
}

function isEditableField(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
  );
}

function preventMobileBrowserAction(event: Event) {
  if (touchPointer.matches && !isEditableField(event.target))
    event.preventDefault();
}

function clearMobileSelection() {
  const viewport = messengerViewport.value;
  if (!touchPointer.matches || !viewport) return;
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return;
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    if (!range.intersectsNode(viewport)) continue;
    const node = range.commonAncestorContainer;
    if (isEditableField(node) || isEditableField(node.parentElement)) continue;
    selection.removeAllRanges();
    return;
  }
}

function openMessageMenu(
  message: ConfirmedMessage,
  trigger: HTMLElement,
  x: number,
  y: number,
) {
  const menu = messageMenu.value;
  if (!menu) return;
  messageMenuTrigger = trigger;
  menuMessage.value = message;
  copyError.value = false;
  void nextTick(() => {
    if (menuMessage.value !== message || !trigger.isConnected) return;
    clearMobileSelection();
    if (!menu.matches(":popover-open")) menu.showPopover();
    const { width, height } = menu.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? window.innerWidth);
    const bottom = top + (viewport?.height ?? window.innerHeight);
    menu.style.left = Math.max(left + 8, Math.min(x, right - width - 8)) + "px";
    menu.style.top =
      Math.max(top + 8, Math.min(y + 4, bottom - height - 8)) + "px";
    menu
      .querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus({ preventScroll: true });
  });
}

function closeMessageMenu(restoreFocus = false) {
  messageMenu.value?.hidePopover();
  menuMessage.value = undefined;
  ignoreMessageHoldClick = false;
  if (restoreFocus) messageMenuTrigger?.focus({ preventScroll: true });
}

function showContextMenu(event: MouseEvent, message?: ConfirmedMessage) {
  if (
    !hasMessageActions(message) ||
    !(event.currentTarget instanceof HTMLElement)
  )
    return;
  event.preventDefault();
  if (event instanceof PointerEvent && event.pointerType === "touch") return;
  openMessageMenu(message, event.currentTarget, event.clientX, event.clientY);
}

function showKeyboardMenu(event: KeyboardEvent, message?: ConfirmedMessage) {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
    return;
  if (
    !hasMessageActions(message) ||
    !(event.currentTarget instanceof HTMLElement)
  )
    return;
  event.preventDefault();
  const { left, bottom } = event.currentTarget.getBoundingClientRect();
  openMessageMenu(message, event.currentTarget, left, bottom);
}

function startMessageHold(event: PointerEvent, message?: ConfirmedMessage) {
  if (event.pointerType !== "touch") return;
  cancelMessageHold();
  const trigger = event.currentTarget;
  if (
    !event.isPrimary ||
    !hasMessageActions(message) ||
    !(trigger instanceof HTMLElement)
  )
    return;
  const { pointerId, clientX: x, clientY: y } = event;
  const timer = window.setTimeout(() => {
    messageHold = undefined;
    if (activeFeed.value?.messages.has(message.messageId)) {
      ignoreMessageHoldClick = true;
      openMessageMenu(message, trigger, x, y);
    }
  }, MESSAGE_HOLD_MS);
  messageHold = { timer, pointerId, x, y };
}

function moveMessageHold(event: PointerEvent) {
  if (messageHold?.pointerId !== event.pointerId) return;
  if (
    Math.hypot(event.clientX - messageHold.x, event.clientY - messageHold.y) >
    MESSAGE_HOLD_MOVE_PX
  )
    cancelMessageHold();
}

function cancelMessageHold() {
  window.clearTimeout(messageHold?.timer);
  messageHold = undefined;
}

function historyPosition(viewport: HTMLElement): HistoryPosition {
  const top = viewport.getBoundingClientRect().top;
  const visibleTop = Math.max(
    top,
    conversationHeader.value?.getBoundingClientRect().bottom ?? top,
  );
  const anchor = Array.from(
    viewport.querySelectorAll<HTMLElement>("[data-history-message]"),
  ).find((row) => row.getBoundingClientRect().bottom > visibleTop);
  return {
    atEnd: distanceFromHistoryEnd(viewport) <= 2,
    top: viewport.scrollTop,
    anchor: anchor?.dataset.historyMessage,
    offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
  };
}

function historyRow(viewport: HTMLElement, messageId: string) {
  return viewport.querySelector<HTMLElement>(
    `[data-history-message="${CSS.escape(messageId)}"]`,
  );
}

async function restoreHistoryPosition(
  viewport: HTMLElement,
  position?: HistoryPosition,
) {
  if (!position || position.atEnd) {
    scrollHistoryToEnd(viewport);
    return;
  }
  if (
    position.anchor &&
    virtualHistory.value &&
    !historyRow(viewport, position.anchor)
  ) {
    await historyList.value?.mountMessage(position.anchor);
    if (viewport !== historyViewport.value) return;
  }
  const anchor = position.anchor && historyRow(viewport, position.anchor);
  if (anchor)
    viewport.scrollTop +=
      anchor.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top -
      position.offset;
  else viewport.scrollTop = position.top;
}

function distanceFromHistoryEnd(viewport: HTMLElement) {
  return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
}

function updateHistoryScroll(viewport: HTMLElement) {
  if (savedSearchContext.value) {
    followHistoryEnd = false;
    showScrollEnd.value = false;
    return;
  }
  const distance = distanceFromHistoryEnd(viewport);
  followHistoryEnd = distance <= 2;
  showScrollEnd.value = distance > SCROLL_END_CONTROL_DISTANCE;
  if (followHistoryEnd) newIncoming.clear();
}

function scrollHistoryToEnd(viewport: HTMLElement, smooth = false) {
  if (virtualHistory.value && historyList.value?.scrollToEnd(smooth)) return;
  viewport.scrollTo({
    top: viewport.scrollHeight,
    behavior: smooth ? "smooth" : "instant",
  });
}

function goToHistoryEnd() {
  const viewport = historyViewport.value;
  if (!viewport) return;
  scrollHistoryToEnd(
    viewport,
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
      (!virtualHistory.value ||
        distanceFromHistoryEnd(viewport) < 2 * viewport.clientHeight),
  );
}

let readFrame: number | undefined;
function scheduleVisibleRead() {
  if (readFrame !== undefined) return;
  readFrame = window.requestAnimationFrame(() => {
    readFrame = undefined;
    const viewport = historyViewport.value;
    const feed = activeFeed.value;
    if (
      !viewport ||
      viewport.dataset.dialogId !== activeId.value ||
      !feed?.loaded ||
      activeChat.value?.kind === "SAVED" ||
      document.hidden ||
      modal.value ||
      deletion.value ||
      readers.value ||
      menuMessage.value ||
      (isMobile.value && panel.value)
    )
      return;
    const bounds = viewport.getBoundingClientRect();
    const visual = window.visualViewport;
    const top = Math.max(
      bounds.top,
      visual?.offsetTop ?? 0,
      conversationHeader.value?.getBoundingClientRect().bottom ?? bounds.top,
    );
    const bottom = Math.min(
      bounds.bottom,
      chatFooter.value?.getBoundingClientRect().top ?? bounds.bottom,
      visual ? visual.offsetTop + visual.height : window.innerHeight,
    );
    if (bottom <= top) return;
    const rows = viewport.querySelectorAll<HTMLElement>("[data-incoming]");
    for (let index = rows.length - 1; index >= 0; index--) {
      const row = rows[index];
      const bubble = row
        .querySelector(".message-bubble")
        ?.getBoundingClientRect();
      if (!bubble || bubble.left < 0 || bubble.right > window.innerWidth)
        continue;
      const visibleHeight =
        Math.min(bottom, bubble.bottom) - Math.max(top, bubble.top);
      if (visibleHeight < Math.min(bottom - top, bubble.height) - 1) continue;
      const message = feed.messages.get(row.dataset.historyMessage ?? "");
      if (message) {
        messaging.markRead(message);
        break;
      }
    }
  });
}
watch([modal, panel, deletion, menuMessage, readers], scheduleVisibleRead, {
  flush: "post",
});

const historyResize = new ResizeObserver(() => {
  chatFooterHeight.value = chatFooter.value?.offsetHeight ?? 0;
  const viewport = historyViewport.value;
  if (!viewport || !restoredHistory) return;
  if (followHistoryEnd) scrollHistoryToEnd(viewport);
  updateHistoryScroll(viewport);
  scheduleVisibleRead();
});
watch(
  [historyViewport, chatFooter],
  ([viewport, footer]) => {
    historyResize.disconnect();
    chatFooterHeight.value = footer?.offsetHeight ?? 0;
    if (viewport) historyResize.observe(viewport);
    if (footer) historyResize.observe(footer);
  },
  { flush: "post" },
);

function onHistoryScroll(event: Event) {
  const viewport = event.currentTarget as HTMLElement;
  if (restoredHistory && restoredHistory === viewport.dataset.dialogId)
    updateHistoryScroll(viewport);
  cancelMessageHold();
  if (menuMessage.value) closeMessageMenu();
  scheduleVisibleRead();
}

function dismissMessageMenu(event: PointerEvent) {
  ignoreMessageHoldClick = false;
  if (messageHold && messageHold.pointerId !== event.pointerId)
    cancelMessageHold();
  if (
    menuMessage.value &&
    event.target instanceof Node &&
    !messageMenu.value?.contains(event.target)
  )
    closeMessageMenu();
}

function onMessageMenuClick(event: MouseEvent) {
  if (!ignoreMessageHoldClick || event.detail === 0) return;
  event.preventDefault();
  event.stopPropagation();
}

function onMessageMenuKey(event: KeyboardEvent) {
  if (event.key === "Escape" || event.key === "Tab") {
    if (event.key === "Escape") event.preventDefault();
    closeMessageMenu(true);
    return;
  }
  const buttons = Array.from(
    messageMenu.value?.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ) ?? [],
  );
  if (!buttons.length) return;
  const current = buttons.findIndex(
    (button) => button === document.activeElement,
  );
  const last = buttons.length - 1;
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = current === last ? 0 : current + 1;
      break;
    case "ArrowUp":
      next = current <= 0 ? last : current - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    default:
      return;
  }
  event.preventDefault();
  buttons[next]?.focus();
}

async function copyMessage(message: ConfirmedMessage) {
  const text = message.text;
  if (!text) return;
  copyError.value = false;
  try {
    await navigator.clipboard.writeText(text);
    if (menuMessage.value === message) closeMessageMenu(true);
  } catch {
    if (menuMessage.value === message) copyError.value = true;
  }
}

function focusComposer() {
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches)
    void nextTick(() => composerInput.value?.focus({ preventScroll: true }));
}

function startEdit(message: ConfirmedMessage) {
  if (editing.value) return;
  editing.value = {
    message,
    text: message.text ?? "",
    busy: false,
    problem: "",
    conflict: false,
  };
  closeMessageMenu();
  focusComposer();
}

function stopEdit() {
  editing.value = undefined;
  focusComposer();
}

async function saveEdit(edit: EditState, text: string) {
  const { dialogId, messageId, version } = edit.message;
  if (edit.busy || !activeFeed.value?.messages.has(messageId)) return;
  if (edit.command?.text !== text || edit.command.version !== version)
    edit.command = { text, version, key: newCommandId() };
  edit.busy = true;
  edit.problem = "";
  try {
    const outcome = await messaging.changeMessage(
      { type: "edit", dialogId, messageId, text: text || null, version },
      edit.command.key,
    );
    if (!outcome || editing.value !== edit) return;
    if (outcome.type === "done") stopEdit();
    else if (outcome.current) {
      edit.message = outcome.current;
      edit.conflict = true;
      focusComposer();
    } else stopEdit();
  } catch (cause) {
    edit.problem = messagesError(cause);
    if (editing.value === edit) focusComposer();
  } finally {
    edit.busy = false;
  }
}

function askDelete(message: ConfirmedMessage) {
  closeMessageMenu();
  deletion.value = { message, key: newCommandId(), busy: false, problem: "" };
  void nextTick(() => {
    if (deletion.value?.message === message) deleteDialog.value?.showModal();
  });
}

function closeDelete(restoreFocus = true) {
  deleteDialog.value?.close();
  deletion.value = undefined;
  if (restoreFocus) {
    if (messageMenuTrigger?.isConnected) messageMenuTrigger.focus();
    else focusComposer();
  }
}

async function confirmDelete() {
  const attempt = deletion.value;
  if (!attempt || attempt.busy) return;
  const { dialogId, messageId } = attempt.message;
  attempt.busy = true;
  attempt.problem = "";
  try {
    const outcome = await messaging.changeMessage(
      { type: "delete", dialogId, messageId },
      attempt.key,
    );
    if (outcome?.type === "done" && deletion.value === attempt) {
      if (editing.value?.message.messageId === messageId) stopEdit();
      closeDelete(false);
      focusComposer();
    }
  } catch (cause) {
    attempt.problem = messagesError(cause);
  } finally {
    attempt.busy = false;
  }
}

function submitMessage() {
  const text = composerText.value.trim();
  const dialogId = activeId.value;
  if (
    !hasComposerContent.value ||
    !dialogId ||
    !activeFeed.value ||
    messageTooLong.value
  )
    return;
  if (editing.value) {
    void saveEdit(editing.value, text);
    return;
  }
  savedSearchContext.value = undefined;
  const clientMessageId = messaging.send(dialogId, text);
  const plane = sendPlane.value;
  if (clientMessageId && plane && !isMobile.value && !reducedMotion.matches) {
    plane
      .getAnimations()
      .find((animation) => animation.id === "send-plane")
      ?.cancel();
    plane.animate(
      [
        { transform: "none" },
        { transform: "translate(5px, -4px) rotate(-8deg)", offset: 0.42 },
        { transform: "translate(-1px, 1px)", offset: 0.82 },
        { transform: "none" },
      ],
      {
        id: "send-plane",
        duration: 190,
        easing: "cubic-bezier(0.2, 0.8, 0.22, 1)",
      },
    );
  }
  followHistoryEnd = true;
  void nextTick(() => {
    const viewport = historyViewport.value;
    if (!viewport || dialogId !== activeId.value) return;
    scrollHistoryToEnd(viewport);
    if (!clientMessageId || reducedMotion.matches) return;
    const key = CSS.escape("send:" + clientMessageId);
    requestAnimationFrame(() => {
      if (viewport !== historyViewport.value || reducedMotion.matches) return;
      viewport
        .querySelector(`[data-history-entry="${key}"] .message-bubble`)
        ?.animate(
          [
            { opacity: 0.6, transform: "translateY(10px) scale(0.97)" },
            { opacity: 1, transform: "translateY(-2px)", offset: 0.78 },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ],
          { duration: 230, easing: "cubic-bezier(0.2, 0.85, 0.25, 1)" },
        );
    });
  });
}

async function showOlderMessages() {
  const viewport = historyViewport.value;
  const id = activeId.value;
  if (!id || !viewport) return;
  const history = confirmedHistory.value;
  const older = history.filter(
    (message) => message.position < historyStart.value,
  );
  if (!older.length) return;
  const position = historyPosition(viewport);
  followHistoryEnd = false;
  historyStarts.set(
    id,
    older[Math.max(0, older.length - VISIBLE_HISTORY_SIZE)].position,
  );
  await nextTick();
  if (id === activeId.value) {
    await restoreHistoryPosition(viewport, { ...position, atEnd: false });
    updateHistoryScroll(viewport);
  }
}

async function openSavedSearchHit(messageId: string) {
  const viewport = historyViewport.value;
  const chat = activeChat.value;
  const history = confirmedHistory.value;
  const index = history.findIndex((message) => message.messageId === messageId);
  if (!viewport || chat?.kind !== "SAVED" || index < 0) return;

  const first = Math.max(
    0,
    Math.min(
      index - VISIBLE_HISTORY_SIZE / 2,
      history.length - VISIBLE_HISTORY_SIZE,
    ),
  );
  const last = Math.min(first + VISIBLE_HISTORY_SIZE, history.length) - 1;
  savedSearchContext.value = {
    messageId,
    start: history[first].position,
    end: history[last].position,
    previous: savedSearchContext.value?.previous ?? historyPosition(viewport),
  };
  followHistoryEnd = false;
  previousFocus = null;
  closeModal();
  await nextTick();
  if (virtualHistory.value) await historyList.value?.mountMessage(messageId);
  if (
    activeId.value !== chat.id ||
    savedSearchContext.value?.messageId !== messageId
  )
    return;
  const match = historyRow(viewport, messageId);
  match?.scrollIntoView({ block: "center", behavior: "instant" });
  (match?.querySelector<HTMLElement>(".message-bubble") ?? viewport).focus({
    preventScroll: true,
  });
}

async function returnFromSavedSearch() {
  const viewport = historyViewport.value;
  const context = savedSearchContext.value;
  if (!viewport || !context) return;
  savedSearchContext.value = undefined;
  await nextTick();
  if (viewport !== historyViewport.value) return;
  await restoreHistoryPosition(viewport, context.previous);
  updateHistoryScroll(viewport);
  viewport.focus({ preventScroll: true });
}

function openProfile() {
  editName.value = profile.value?.display_name ?? "";
  editUsername.value = profile.value?.username ?? "";
  editBio.value = profile.value?.bio ?? "";
  saveError.value = "";
  modal.value = "profile";
}
function closeModal() {
  if (modal.value === "profile" && saveBusy.value) return;
  modal.value = null;
  saveError.value = "";
}

function chooseAppearance(next: Theme, option: HTMLInputElement) {
  if (saveBusy.value || next === selectedAppearance.value) return;
  const { left, top, width, height } = option.getBoundingClientRect();
  appearanceOrigin = { x: left + width / 2, y: top + height / 2 };
  appearanceDraft.value = next === appearance.value ? undefined : next;
}

async function showAppearance(next: Theme) {
  const change = ++appearanceChange;
  const origin = appearanceOrigin;
  appearanceOrigin = undefined;
  async function apply() {
    if (change !== appearanceChange || screen.signal.aborted) return;
    displayedAppearance.value = next;
    await nextTick();
  }
  const nextTheme =
    next === "system" ? (systemDark.value ? "dark" : "light") : next;
  if (
    !origin ||
    modal.value !== "profile" ||
    !canAnimateView() ||
    nextTheme === theme.value
  ) {
    if (shiftingAppearance.value) viewTransition?.skipTransition();
    await apply();
    return;
  }
  const style = document.documentElement.style;
  const radius = Math.hypot(
    Math.max(origin.x, window.innerWidth - origin.x),
    Math.max(origin.y, window.innerHeight - origin.y),
  );
  style.setProperty("--chat-theme-origin", `${origin.x}px ${origin.y}px`);
  style.setProperty("--chat-theme-radius", `${Math.ceil(radius)}px`);
  shiftingAppearance.value = true;
  try {
    await nextTick();
    if (change === appearanceChange) await animateView(apply);
  } finally {
    shiftingAppearance.value = false;
    style.removeProperty("--chat-theme-origin");
    style.removeProperty("--chat-theme-radius");
  }
}

function canAnimateView() {
  return (
    !document.hidden &&
    !isMobile.value &&
    !touchPointer.matches &&
    !!document.startViewTransition &&
    !reducedMotion.matches &&
    !viewTransition &&
    !shiftingAppearance.value
  );
}

async function animateView(update: () => Promise<void>) {
  let transition: ViewTransition | undefined;
  try {
    transition = document.startViewTransition(update);
    viewTransition = transition;
    void transition.ready.catch(() => {});
    await transition.finished;
  } catch {
    await update();
  } finally {
    if (viewTransition === transition) viewTransition = undefined;
  }
}

function chatListRow(chatId: string) {
  return chatList.value?.querySelector<HTMLButtonElement>(
    `[data-dialog-id="${CSS.escape(chatId)}"]`,
  );
}

function avatarIn(container: HTMLElement | undefined | null) {
  return container?.querySelector<HTMLElement>(".chat-avatar");
}

function prepareAvatarTransition(source: HTMLElement | undefined | null) {
  cancelAvatarTransition?.();
  const workspace = messengerViewport.value;
  if (
    !source ||
    !workspace ||
    !isMobile.value ||
    reducedMotion.matches ||
    document.hidden ||
    typeof source.animate !== "function"
  )
    return;

  const from = source.getBoundingClientRect();
  if (!from.width || !from.height) return;
  const workspaceBounds = workspace.getBoundingClientRect();
  const clone = source.cloneNode(true) as HTMLElement;
  clone.classList.add("chat-avatar-transition");
  Object.assign(clone.style, {
    left: `${from.left - workspaceBounds.left}px`,
    top: `${from.top - workspaceBounds.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    fontSize: getComputedStyle(source).fontSize,
  });

  return (
    destination: HTMLElement | undefined | null,
    timing: "page" | "panel",
  ) => {
    if (!destination || destination === source || !workspace.isConnected)
      return;
    const to = destination.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const panel = destination.closest(
      ".chat-main, .chat-sidebar, .chat-info-sheet",
    );
    const transform = panel ? getComputedStyle(panel).transform : "none";
    const offset = new DOMMatrixReadOnly(
      transform === "none" ? undefined : transform,
    );
    const x = to.left - offset.m41 - from.left;
    const y = to.top - offset.m42 - from.top;
    const style = getComputedStyle(workspace);
    const time = style.getPropertyValue(`--chat-motion-${timing}`).trim();
    const duration = Number.parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
    if (!Number.isFinite(duration) || duration <= 0) return;
    const spring =
      timing === "panel"
        ? "--chat-motion-panel-spring"
        : "--chat-motion-spring";
    workspace.append(clone);
    const animation = clone.animate(
      [
        { transform: "none" },
        {
          transform: `translate(${x}px, ${y}px) scale(${to.width / from.width}, ${to.height / from.height})`,
        },
      ],
      {
        duration,
        easing: style.getPropertyValue(spring).trim(),
        fill: "forwards",
      },
    );
    source.setAttribute("data-avatar-transition-hidden", "");
    destination.setAttribute("data-avatar-transition-hidden", "");

    function finish() {
      if (cancelAvatarTransition !== cancel) return;
      cancelAvatarTransition = undefined;
      source?.removeAttribute("data-avatar-transition-hidden");
      destination?.removeAttribute("data-avatar-transition-hidden");
      clone.remove();
    }
    function cancel() {
      animation.cancel();
      finish();
    }
    cancelAvatarTransition = cancel;
    animation.onfinish = () => {
      const panelMotion = panel
        ?.getAnimations()
        .find(
          (motion) =>
            "transitionProperty" in motion &&
            motion.transitionProperty === "transform",
        );
      if (panelMotion) void panelMotion.finished.then(finish, finish);
      else finish();
    };
    animation.oncancel = finish;
  };
}

async function navigateChat(chatId: string | null, fromKeyboard = false) {
  const previous = activeId.value;
  if (previous === chatId) return;
  if (chatId && !chats.value.some((chat) => chat.id === chatId)) return;
  const navigation = ++chatNavigation;
  infoNavigation += 1;
  const moveAvatar = prepareAvatarTransition(
    !previous && chatId
      ? avatarIn(chatListRow(chatId))
      : !chatId
        ? avatarIn(chatInfoTrigger.value)
        : undefined,
  );
  viewTransition?.skipTransition();
  viewTransition = undefined;

  messaging.select(chatId);
  await nextTick();
  if (navigation !== chatNavigation || !isMobile.value) return;
  moveAvatar?.(
    chatId
      ? avatarIn(chatInfoTrigger.value)
      : previous
        ? avatarIn(chatListRow(previous))
        : undefined,
    "page",
  );
  if (chatId && fromKeyboard)
    mobileBackButton.value?.focus({ preventScroll: true });
  if (!chatId && previous)
    (chatListRow(previous) ?? newChatButton.value)?.focus({
      preventScroll: true,
    });
  scheduleVisibleRead();
}

function selectChat(chatId: string, event: MouseEvent) {
  const row = event.currentTarget;
  if (row instanceof HTMLButtonElement) {
    if (!reducedMotion.matches) showChatRipple(row, event);
    if (event.detail > 0) row.blur();
  }
  void navigateChat(chatId, event.detail === 0);
}

function showChatRipple(row: HTMLButtonElement, event: MouseEvent) {
  const { left, top, width, height } = row.getBoundingClientRect();
  const x = event.detail ? event.clientX - left : width / 2;
  const y = event.detail ? event.clientY - top : height / 2;
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  const ripple = document.createElement("span");
  ripple.className = "chat-item-ripple";
  ripple.setAttribute("aria-hidden", "true");
  Object.assign(ripple.style, {
    left: `${x}px`,
    top: `${y}px`,
    width: `${2 * radius}px`,
  });
  row.prepend(ripple);
  const removeRipple = () => ripple.remove();
  ripple.addEventListener("animationend", removeRipple, { once: true });
  ripple.addEventListener("animationcancel", removeRipple, { once: true });
}

function onChatListKey(event: KeyboardEvent) {
  const row = event.target;
  if (
    !(row instanceof HTMLButtonElement) ||
    !row.classList.contains("chat-item") ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  if (
    !isMobile.value &&
    event.shiftKey &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")
  ) {
    event.preventDefault();
    const step =
      event.key === "ArrowLeft"
        ? -SIDEBAR_KEYBOARD_STEP
        : SIDEBAR_KEYBOARD_STEP;
    setSidebarWidth(sidebarWidth.value + step);
    saveSidebarWidth();
    return;
  }
  if (
    event.key === "ArrowRight" &&
    row.getAttribute("aria-current") === "true" &&
    composerInput.value
  ) {
    event.preventDefault();
    composerInput.value.focus({ preventScroll: true });
    return;
  }
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(".chat-item"),
  );
  const index = rows.indexOf(row);
  const next = {
    ArrowDown: Math.min(index + 1, rows.length - 1),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: rows.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  rows[next]?.focus();
}

function onEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
    return;
  if (modal.value === "profile" || modalLeaving.value) {
    event.preventDefault();
    closeModal();
    return;
  }
  if (
    modal.value ||
    panel.value ||
    deletion.value ||
    readers.value ||
    menuMessage.value
  )
    return;
  if (editing.value) {
    if (!editing.value.busy) {
      event.preventDefault();
      stopEdit();
    }
    return;
  }
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    target.closest(".composer, .chat-search, .chat-item")
  ) {
    event.preventDefault();
    target.blur();
  } else if (activeId.value) {
    event.preventDefault();
    void navigateChat(null);
  }
}
function readSidebarWidth() {
  try {
    const value = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (value >= SIDEBAR_MIN_WIDTH && value <= SIDEBAR_MAX_WIDTH) return value;
  } catch {
    // Browser storage can be unavailable in private contexts.
  }
  return null;
}
function saveSidebarWidth() {
  if (preferredSidebarWidth.value === null) return;
  try {
    localStorage.setItem(
      SIDEBAR_WIDTH_KEY,
      String(preferredSidebarWidth.value),
    );
  } catch {
    // Resizing still works for this session.
  }
}
function setSidebarWidth(width: number) {
  preferredSidebarWidth.value = Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(maxSidebarWidth.value, Math.round(width)),
  );
}
function atSidebarEdge(event: PointerEvent, sidebar: HTMLElement) {
  const distance = sidebar.getBoundingClientRect().right - event.clientX;
  return (
    !isMobile.value &&
    event.pointerType !== "touch" &&
    event.target === sidebar &&
    distance >= 0 &&
    distance <= SIDEBAR_RESIZE_EDGE
  );
}
function startSidebarResize(event: PointerEvent) {
  const sidebar = event.currentTarget as HTMLElement;
  if (!event.isPrimary || event.button !== 0 || !atSidebarEdge(event, sidebar))
    return;
  event.preventDefault();
  sidebar.setPointerCapture(event.pointerId);
  sidebarDrag = {
    pointer: event.pointerId,
    x: event.clientX,
    width: sidebarWidth.value,
  };
}
function moveSidebarResize(event: PointerEvent) {
  const sidebar = event.currentTarget as HTMLElement;
  if (sidebarDrag?.pointer === event.pointerId) {
    setSidebarWidth(sidebarDrag.width + event.clientX - sidebarDrag.x);
    return;
  }
  sidebar.style.cursor = atSidebarEdge(event, sidebar) ? "col-resize" : "";
}
function finishSidebarResize(event: PointerEvent) {
  if (sidebarDrag?.pointer !== event.pointerId) return;
  sidebarDrag = undefined;
  saveSidebarWidth();
  (event.currentTarget as HTMLElement).style.cursor = "";
}
function updateLayout() {
  cancelAvatarTransition?.();
  layoutWidth.value = window.innerWidth;
  isMobile.value = mobileLayout.matches;
  isCompact.value = compactLayout.matches;
  updateVisibleViewport();
}

function updateVisibleViewport() {
  const style = messengerViewport.value?.style;
  const viewport = window.visualViewport;
  if (style && viewport?.scale === 1 && mobileLayout.matches) {
    style.setProperty("--chat-viewport-height", `${viewport.height}px`);
    style.setProperty("--chat-viewport-top", `${viewport.offsetTop}px`);
  } else {
    style?.removeProperty("--chat-viewport-height");
    style?.removeProperty("--chat-viewport-top");
  }
  scheduleVisibleRead();
}

watch(messengerViewport, updateVisibleViewport, { flush: "post" });
onMounted(() => {
  window.addEventListener("keydown", onEscape);
  window.addEventListener("pointerdown", dismissMessageMenu, true);
  window.addEventListener("resize", updateLayout);
  document.addEventListener("visibilitychange", scheduleVisibleRead);
  document.addEventListener("selectionchange", clearMobileSelection, {
    signal: screen.signal,
  });
  window.visualViewport?.addEventListener("resize", updateVisibleViewport);
  window.visualViewport?.addEventListener("scroll", updateVisibleViewport);
});
onUnmounted(() => {
  chatNavigation++;
  cancelAvatarTransition?.();
  viewTransition?.skipTransition();
  window.removeEventListener("keydown", onEscape);
  window.removeEventListener("pointerdown", dismissMessageMenu, true);
  window.removeEventListener("resize", updateLayout);
  document.removeEventListener("visibilitychange", scheduleVisibleRead);
  window.visualViewport?.removeEventListener("resize", updateVisibleViewport);
  window.visualViewport?.removeEventListener("scroll", updateVisibleViewport);
  if (readFrame !== undefined) window.cancelAnimationFrame(readFrame);
  historyResize.disconnect();
  screen.abort();
  cancelMessageHold();
  messaging.stop();
});
async function openLive(peerId: string) {
  if (liveOpenBusy.value || openRetryAt.value > Date.now()) return;
  liveOpenBusy.value = true;
  liveOpenError.value = "";
  try {
    if (await messaging.openDirect(peerId)) closeModal();
  } catch (cause) {
    liveOpenError.value = messagesError(cause);
    openRetryAt.value = cause instanceof ApiError ? cause.retryAt : 0;
  } finally {
    liveOpenBusy.value = false;
  }
}

async function runCreate(action?: GroupAction) {
  if (!(await messaging.runGroup("create", action))) return;
  groupTitle.value = "";
  selectedMembers.value = [];
  if (modal.value === "create") closeModal();
}
function createGroup(title: string) {
  void runCreate({
    type: "create",
    title,
    memberIds: selectedMembers.value.map((person) => person.user_id),
  });
}
async function save() {
  const current = profile.value;
  if (!current || saveBusy.value) return;
  const displayName = editName.value.trim();
  const username = editUsername.value.trim();
  const bio = editBio.value.trim();
  const nextTheme = appearanceDraft.value;
  if (current.username && !username) {
    saveError.value = "ник нельзя оставить пустым.";
    return;
  }
  saveError.value = "";
  saveBusy.value = true;
  try {
    if (
      displayName !== current.display_name ||
      username !== (current.username ?? "") ||
      bio !== (current.bio ?? "")
    ) {
      profile.value = await updateMyProfile(
        current,
        { display_name: displayName, username: username || undefined, bio },
        screen.signal,
      );
    }
    if (nextTheme !== undefined) await appearanceSettings.save(nextTheme);
  } catch (cause) {
    if (!messaging.authFailure(cause)) {
      saveError.value =
        cause instanceof ApiError && cause.status === 404
          ? "не удалось сохранить изменения."
          : humanError(cause);
    }
    return;
  } finally {
    saveBusy.value = false;
  }
  closeModal();
}
async function signOut() {
  try {
    await logout();
    messaging.clearDrafts();
    messaging.stop();
    screen.abort();
    await router.push("/");
  } catch (cause) {
    if (!messaging.authFailure(cause)) saveError.value = humanError(cause);
  }
}
function retry() {
  window.location.reload();
}
async function retryChats() {
  if (retryingChats.value) return;
  const trigger = document.activeElement;
  retryingChats.value = true;
  try {
    if (listProblem.value) await messaging.refreshList();
    if (!listProblem.value && syncProblem.value) await messaging.refreshSync();
  } finally {
    retryingChats.value = false;
    await nextTick();
    if (
      trigger &&
      !trigger.isConnected &&
      document.activeElement === document.body
    )
      (
        chatList.value?.querySelector<HTMLButtonElement>(".chat-list-retry") ??
        newChatButton.value
      )?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <div v-if="sessionLoading" class="session-state" :data-theme="theme">
    <img src="/art/fox-front.webp" alt="белоснежный лис ждёт" />
    <p role="status">загрузка чатов…</p>
  </div>
  <div v-else-if="sessionError" class="session-state" :data-theme="theme">
    <img src="/art/fox-front.webp" alt="белоснежный лис ждёт" />
    <p>{{ sessionError }}</p>
    <button class="pill-button chat-glass" @click="retry">повторить</button>
  </div>
  <main
    v-else
    ref="messengerViewport"
    :class="[
      'messenger',
      {
        'has-chat': activeId,
        'has-info': panel,
        'has-empty-list': !chats.length,
        'is-appearance-transition': shiftingAppearance,
      },
    ]"
    :data-theme="theme"
    :style="{ '--chat-sidebar-width': sidebarWidth + 'px' }"
    @contextmenu="preventMobileBrowserAction"
    @copy="preventMobileBrowserAction"
  >
    <nav class="app-rail chat-glass" aria-label="разделы" :inert="modalActive">
      <RouterLink class="rail-brand" to="/" aria-label="на главную"
        ><img src="/art/fox-mark.webp" alt="" /></RouterLink
      ><span class="rail-space" /><button
        class="rail-avatar"
        aria-label="открыть свой профиль"
        @click="openProfile"
      >
        <ChatAvatar
          :name="profileName(profile)"
          :identity="user?.id ?? ''"
          :src="avatarUrl(profile?.avatar_key, avatarBase)"
        />
      </button>
    </nav>
    <aside
      class="chat-sidebar chat-glass"
      :inert="modalActive || (isMobile && !!activeId) || (isCompact && !!panel)"
      @pointerdown="startSidebarResize"
      @pointermove="moveSidebarResize"
      @lostpointercapture="finishSidebarResize"
    >
      <div class="sidebar-header">
        <div class="sidebar-title">
          <h1>чаты</h1>
          <div class="sidebar-controls">
            <button
              v-if="chats.length"
              ref="newChatButton"
              class="new-chat compose-chat"
              aria-haspopup="dialog"
              @click="modal = 'find'"
            >
              <SquarePen :size="17" aria-hidden="true" />новый чат
            </button>
            <button
              class="new-chat mobile-profile"
              aria-label="открыть свой профиль"
              @click="openProfile"
            >
              <Settings2 :size="20" />
            </button>
          </div>
        </div>
        <label v-if="chats.length" class="chat-search">
          <Search :size="18" aria-hidden="true" />
          <span class="sr-only">поиск по чатам</span>
          <input v-model="search" placeholder="поиск по чатам" />
        </label>
        <p
          v-if="!modal && !panel && liveOpenError"
          class="form-error"
          role="alert"
        >
          {{ liveOpenError }}
        </p>
        <p v-if="accessNotice" class="messaging-notice" role="status">
          {{ accessNotice }}
        </p>
      </div>
      <div
        ref="chatList"
        class="chat-list"
        :aria-busy="listLoading && !chatListProblem"
        @keydown="onChatListKey"
      >
        <div v-if="!chats.length" class="chat-list-state">
          <p
            v-if="listLoading && !chatListProblem"
            class="chat-list-progress"
            role="status"
          >
            <LoaderCircle :size="18" aria-hidden="true" />
            загружаем чаты…
          </p>
          <div v-else class="chat-state-card">
            <p v-if="chatListProblem" class="chat-state-message" role="status">
              {{ chatListProblem.text }}
            </p>
            <h2 v-else>чатов пока нет</h2>
            <button
              v-if="chatListProblem"
              type="button"
              class="chat-action chat-list-retry chat-state-primary"
              :aria-disabled="retryingChats"
              @click="retryChats"
            >
              {{ retryingChats ? "проверяем…" : "повторить" }}
            </button>
            <button
              v-else
              ref="newChatButton"
              type="button"
              class="chat-action chat-state-primary"
              aria-haspopup="dialog"
              @click="modal = 'find'"
            >
              новый чат
            </button>
          </div>
        </div>
        <div v-else-if="chatListProblem" class="chat-update-note">
          <span role="status">обновления задерживаются</span>
          <button
            type="button"
            class="chat-action chat-list-retry"
            :aria-disabled="retryingChats"
            @click="retryChats"
          >
            {{ retryingChats ? "проверяем…" : "повторить" }}
          </button>
        </div>
        <TransitionGroup
          :move-class="
            !isMobile && !search.trim() ? 'chat-item-move' : undefined
          "
        >
          <button
            v-for="chat in filtered"
            :key="chat.id"
            :data-dialog-id="chat.id"
            :class="['chat-item', { active: activeId === chat.id }]"
            :tabindex="tabChatId === chat.id ? 0 : -1"
            :aria-current="activeId === chat.id ? 'true' : undefined"
            :aria-busy="chat.namePending || undefined"
            :aria-keyshortcuts="
              !isMobile ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined
            "
            @focus="focusedChatId = chat.id"
            @click="selectChat(chat.id, $event)"
          >
            <ChatAvatar
              :name="chat.name"
              :class="{ 'chat-item-avatar-pending': chat.namePending }"
              :identity="chat.personId ?? chat.id"
              :kind="
                chat.kind === 'GROUP'
                  ? 'group'
                  : chat.kind === 'SAVED'
                    ? 'saved'
                    : undefined
              "
              :src="avatarUrl(chat.person?.avatar_key, avatarBase)"
            />
            <span class="chat-item-copy"
              ><span class="chat-item-top"
                ><strong>
                  <span
                    v-if="chat.namePending"
                    class="chat-item-name-placeholder"
                    aria-hidden="true"
                  ></span>
                  <ProfileName
                    v-else
                    :name="chat.name"
                    :verified="chat.person?.is_verified"
                  /> </strong
                ><small v-if="chat.time">{{ chat.time }}</small></span
              ><span
                v-if="chat.preview || chat.newCount"
                class="chat-item-bottom"
              >
                <span class="chat-item-preview">{{ chat.preview }}</span>
                <span
                  v-if="chat.newCount"
                  class="chat-item-count"
                  :aria-label="`новых сообщений: ${chat.newCount}`"
                  >{{ chat.newCount > 999 ? "999+" : chat.newCount }}</span
                >
              </span></span
            >
          </button>
        </TransitionGroup>
        <p v-if="!filtered.length && chats.length" class="no-results">
          чаты не найдены.
        </p>
      </div>
    </aside>
    <section
      v-show="chats.length"
      class="chat-main"
      :class="{ 'has-saved-search-context': savedSearchContext }"
      @transitionend.self="scheduleVisibleRead"
      :style="{ '--chat-footer-height': chatFooterHeight + 'px' }"
      :inert="modalActive || (isMobile && (!activeId || !!panel))"
    >
      <template v-if="activeChat"
        ><header
          ref="conversationHeader"
          class="conversation-header chat-glass"
        >
          <button
            ref="mobileBackButton"
            class="mobile-back"
            aria-label="назад к чатам"
            @click="navigateChat(null)"
          >
            <ArrowLeft :size="22" />
          </button>
          <component
            :is="activeChat.group || activeChat.personId ? 'button' : 'div'"
            ref="chatInfoTrigger"
            class="chat-summary"
            :aria-expanded="
              activeChat.group || activeChat.personId ? !!panel : undefined
            "
            @click="openHeaderInfo"
          >
            <ChatAvatar
              :name="activeChat.name"
              :identity="activeChat.personId ?? activeChat.id"
              :kind="
                activeChat.group
                  ? 'group'
                  : activeChat.kind === 'SAVED'
                    ? 'saved'
                    : undefined
              "
              :src="avatarUrl(activeChat.person?.avatar_key, avatarBase)"
            />
            <span class="summary-copy"
              ><strong
                ><ProfileName
                  :name="activeChat.name"
                  :verified="activeChat.person?.is_verified" /></strong
              ><small
                role="status"
                :class="{ 'sr-only': !peerTyping && !activeChat.subtitle }"
                >{{ peerTyping ? "пишет…" : activeChat.subtitle }}</small
              ></span
            >
          </component>
          <button
            v-if="activeChat.kind === 'SAVED'"
            class="conversation-search"
            type="button"
            aria-label="поиск в избранном"
            aria-haspopup="dialog"
            @click="modal = 'saved-search'"
          >
            <Search :size="20" />
          </button>
        </header>
        <div v-if="savedSearchContext" class="saved-search-context chat-glass">
          <button
            type="button"
            class="chat-action"
            @click="returnFromSavedSearch"
          >
            <ArrowLeft :size="16" aria-hidden="true" />
            назад к месту чтения
          </button>
        </div>
        <div
          :key="activeChat.id"
          ref="historyViewport"
          class="conversation-messages"
          :class="{ 'conversation-messages-virtual': virtualHistory }"
          :data-dialog-id="activeChat.id"
          :aria-busy="!!activeFeed?.busy"
          tabindex="-1"
          @scroll.passive="onHistoryScroll"
        >
          <template v-if="activeFeed">
            <p
              v-if="activeFeed?.busy && !activeFeed.loaded"
              class="chat-day"
              role="status"
            >
              загружаем историю…
            </p>
            <div v-if="activeFeed?.problem" class="messaging-list-error">
              <p class="form-error" role="alert">
                {{ activeFeed.problem.text }}
              </p>
              <button
                class="chat-action"
                @click="messaging.readHistory(activeFeed.retryCursor)"
              >
                повторить загрузку истории
              </button>
            </div>
            <p
              v-if="activeFeed?.loaded && !messages.length && !hasOlderMessages"
              class="chat-day"
            >
              сообщений пока нет.
            </p>
          </template>
          <button
            v-if="hasOlderMessages"
            class="chat-action history-action"
            @click="showOlderMessages"
          >
            более ранние сообщения
          </button>
          <ConversationHistoryList
            ref="historyList"
            :messages="messages"
            :viewport="historyViewport"
            :virtual="virtualHistory"
            :group="activeChat.kind === 'GROUP'"
            :context-id="savedSearchContext?.messageId"
            :menu-message-id="menuMessage?.messageId"
            @rendered="scheduleVisibleRead"
          >
            <template #default="{ message, time, startsRun, endsRun }">
              <div
                :class="[
                  'message-row',
                  {
                    mine: message.mine,
                    'group-incoming':
                      activeChat.group && message.senderId && !message.mine,
                    'run-continued': !startsRun,
                    'run-continues': !endsRun,
                    'saved-search-match':
                      savedSearchContext?.messageId === message.id,
                  },
                ]"
                :data-history-message="message.id"
                :data-confirmed="message.confirmed ? '' : undefined"
                :data-incoming="
                  message.confirmed && !message.mine ? '' : undefined
                "
              >
                <button
                  v-if="activeChat.group && message.senderId && !message.mine"
                  class="sender-avatar"
                  :class="{ 'sender-avatar-continued': !endsRun }"
                  :aria-label="'профиль: ' + participantName(message.senderId)"
                  @click="openInfo($event, message.senderId)"
                >
                  <ChatAvatar
                    :name="participantName(message.senderId)"
                    :identity="message.senderId"
                    :src="
                      avatarUrl(
                        messaging.profiles.get(message.senderId)?.avatar_key,
                        avatarBase,
                      )
                    "
                  />
                </button>
                <div
                  class="message-bubble"
                  :tabindex="
                    hasMessageActions(message.confirmed) ? 0 : undefined
                  "
                  :aria-haspopup="
                    hasMessageActions(message.confirmed) ? 'menu' : undefined
                  "
                  @contextmenu="showContextMenu($event, message.confirmed)"
                  @keydown="showKeyboardMenu($event, message.confirmed)"
                  @pointerdown.passive="
                    startMessageHold($event, message.confirmed)
                  "
                  @pointermove.passive="moveMessageHold"
                  @pointerup.passive="cancelMessageHold"
                  @pointercancel.passive="cancelMessageHold"
                  @pointerleave.passive="cancelMessageHold"
                >
                  <span
                    v-if="activeChat.group && message.senderId && !message.mine"
                    class="message-author"
                    :class="{ 'sr-only': !startsRun }"
                  >
                    {{ participantName(message.senderId) }}
                  </span>
                  <span class="message-text">{{ message.text }}</span>
                  <div
                    v-if="
                      message.confirmed ||
                      message.pending?.status === 'sending' ||
                      message.pending?.status === 'queued'
                    "
                    class="message-meta"
                    :class="{
                      'sr-only':
                        !endsRun &&
                        !message.mine &&
                        !message.confirmed?.isEdited,
                    }"
                  >
                    <time v-if="message.confirmed" :datetime="message.sentAt">
                      <span v-if="message.confirmed.isEdited">изменено</span>
                      {{ time }}
                    </time>
                    <span v-if="message.mine" class="message-receipt">
                      <Transition name="receipt-icon">
                        <span
                          v-if="message.pending"
                          key="pending"
                          class="message-pending"
                          role="status"
                        >
                          <Clock :size="13" aria-hidden="true" />
                          <span class="sr-only">{{
                            message.pending.status === "queued"
                              ? "в очереди…"
                              : "отправляется…"
                          }}</span>
                        </span>
                        <component
                          v-else-if="message.receiptStatus"
                          :is="
                            message.receiptStatus === 'sent'
                              ? Check
                              : CheckCheck
                          "
                          :key="message.receiptStatus"
                          :size="13"
                          role="img"
                          :aria-label="RECEIPT_LABELS[message.receiptStatus]"
                          :class="{
                            'receipt-read': message.receiptStatus === 'read',
                          }"
                        >
                          <title>
                            {{ RECEIPT_LABELS[message.receiptStatus] }}
                          </title>
                        </component>
                      </Transition>
                    </span>
                  </div>
                  <template v-else-if="message.pending">
                    <p class="send-status form-error" role="alert">
                      {{ message.pending.problem?.text }}
                    </p>
                    <button
                      v-if="message.pending.status === 'retry'"
                      class="chat-action send-action"
                      @click="messaging.retrySend(activeChat.id, message.id)"
                    >
                      повторить отправку
                    </button>
                    <button
                      v-if="message.pending.status === 'failed'"
                      class="chat-action send-action"
                      :disabled="!!draft.trim()"
                      @click="
                        messaging.editFailedSend(activeChat.id, message.id)
                      "
                    >
                      исправить текст
                    </button>
                  </template>
                </div>
              </div>
            </template>
          </ConversationHistoryList>
        </div>
        <div ref="chatFooter" class="chat-footer">
          <div
            v-if="!savedSearchContext && (showScrollEnd || newIncoming.size)"
            class="history-end-control"
          >
            <button
              class="chat-action history-end-button chat-glass"
              type="button"
              :aria-label="
                newIncoming.size
                  ? `прокрутить в конец. новых сообщений: ${newIncoming.size}`
                  : 'прокрутить в конец'
              "
              title="прокрутить в конец"
              @click="goToHistoryEnd"
            >
              <ArrowDown :size="22" aria-hidden="true" />
              <span
                v-if="newIncoming.size"
                class="history-new-count"
                aria-hidden="true"
                >{{ newIncoming.size > 99 ? "99+" : newIncoming.size }}</span
              >
            </button>
          </div>
          <p
            v-if="!editing && messageTooLong"
            class="composer-error form-error"
            role="alert"
          >
            в сообщении может быть до {{ MAX_MESSAGE_LENGTH }} символов.
          </p>
          <form
            v-if="activeFeed"
            class="composer chat-glass"
            :class="{ 'composer-editing': editing }"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            writingsuggestions="false"
            @submit.prevent="submitMessage"
          >
            <template v-if="editing">
              <div class="edit-header">
                <div class="edit-preview">
                  <label for="message-input">редактирование</label>
                  <p
                    v-if="editing.conflict"
                    id="edit-conflict"
                    class="edit-conflict"
                    role="status"
                  >
                    <strong>текст на сервере</strong>
                    <span>{{
                      activeFeed?.messages.get(editing.message.messageId)?.text
                    }}</span>
                  </p>
                  <p v-else-if="editing.message.text" class="edit-quote">
                    {{ editing.message.text }}
                  </p>
                </div>
                <button
                  type="button"
                  class="edit-cancel"
                  aria-label="отменить правку"
                  :disabled="editing.busy"
                  @click="stopEdit"
                >
                  <X :size="18" aria-hidden="true" />
                </button>
              </div>
              <p
                v-if="editing.problem"
                class="edit-error form-error"
                role="alert"
              >
                {{ editing.problem }}
              </p>
              <textarea
                id="message-input"
                ref="composerInput"
                v-model="composerText"
                autocomplete="off"
                rows="3"
                :readonly="editing.busy"
                :aria-describedby="
                  editing.conflict ? 'edit-conflict' : undefined
                "
                @keydown.ctrl.enter.prevent="submitMessage"
                @keydown.meta.enter.prevent="submitMessage"
              />
            </template>
            <template v-else>
              <label class="sr-only" for="message-input">сообщение</label>
              <input
                id="message-input"
                ref="composerInput"
                v-model="composerText"
                autocomplete="off"
                placeholder="написать сообщение…"
                @blur="messaging.stopTyping"
              />
            </template>
            <button
              type="submit"
              :aria-label="editing ? 'сохранить правку' : 'отправить сообщение'"
              :disabled="
                !hasComposerContent ||
                messageTooLong ||
                (editing &&
                  (editing.busy ||
                    !activeFeed?.messages.has(editing.message.messageId)))
              "
            >
              <Check v-if="editing" :size="20" aria-hidden="true" />
              <svg
                v-else
                ref="sendPlane"
                class="composer-send-plane"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M21 3.5 10.4 13.6 3.2 9.7 21 3.5Z"
                  fill="currentColor"
                  opacity=".8"
                />
                <path
                  d="M21 3.5 14.7 21 10.4 13.6 21 3.5Z"
                  fill="currentColor"
                  opacity=".35"
                />
                <path
                  d="M21 3.5 14.7 21 10.4 13.6 3.2 9.7 21 3.5ZM21 3.5 10.4 13.6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
            <p
              v-if="editing && messageTooLong"
              class="edit-error form-error"
              role="alert"
            >
              в сообщении может быть до {{ MAX_MESSAGE_LENGTH }} символов.
            </p>
          </form>
        </div>
      </template>
      <div v-else class="empty-conversation">
        <div class="empty-center">
          <img
            src="/art/fox-plane.webp"
            srcset="/art/fox-plane-480.webp 480w, /art/fox-plane.webp 960w"
            sizes="(max-width: 780px) 240px, 300px"
            alt="белоснежный лис на бумажном самолётике"
          />
          <h2>выбери чат</h2>
        </div>
      </div>
    </section>
    <div
      id="message-actions"
      ref="messageMenu"
      class="message-actions chat-glass"
      role="menu"
      aria-label="действия с сообщением"
      popover="manual"
      @click.capture="onMessageMenuClick"
      @keydown="onMessageMenuKey"
      @toggle="
        !messageMenu?.matches(':popover-open') && (menuMessage = undefined)
      "
    >
      <template v-if="menuMessage">
        <button
          v-if="menuMessage.senderId === user?.id"
          type="button"
          role="menuitem"
          tabindex="-1"
          :disabled="!!editing"
          @click="startEdit(menuMessage)"
        >
          <Pencil :size="17" aria-hidden="true" /> редактировать
        </button>
        <button
          v-if="menuMessage.text"
          type="button"
          role="menuitem"
          tabindex="-1"
          @click="copyMessage(menuMessage)"
        >
          <Copy :size="17" aria-hidden="true" /> копировать текст
        </button>
        <button
          v-if="canShowReaders(menuMessage)"
          type="button"
          role="menuitem"
          tabindex="-1"
          @click="showReaders(menuMessage)"
        >
          <Users :size="17" aria-hidden="true" /> кто прочитал
        </button>
        <button
          v-if="canDelete(menuMessage)"
          type="button"
          role="menuitem"
          tabindex="-1"
          class="delete-action"
          @click="askDelete(menuMessage)"
        >
          <Trash2 :size="17" aria-hidden="true" /> удалить
        </button>
        <p v-if="copyError" class="form-error" role="alert">
          не удалось скопировать текст.
        </p>
      </template>
    </div>
    <dialog
      ref="readersDialog"
      class="modal-card confirmation-dialog readers-dialog chat-glass"
      aria-labelledby="message-readers-title"
      @cancel.prevent="closeReaders()"
    >
      <h2 id="message-readers-title">кто прочитал</h2>
      <template v-if="readers">
        <ul v-if="readers.items.size" class="message-readers">
          <li v-for="[, reader] in readers.items" :key="reader.readerId">
            <ChatAvatar
              :name="participantName(reader.readerId)"
              :identity="reader.readerId"
              :src="
                avatarUrl(
                  messaging.profiles.get(reader.readerId)?.avatar_key,
                  avatarBase,
                )
              "
            />
            <span>{{ participantName(reader.readerId) }}</span>
          </li>
        </ul>
        <p v-if="readers.busy" role="status">загружаем читателей…</p>
        <p v-else-if="readers.problem" class="form-error" role="alert">
          {{ readers.problem }}
        </p>
        <p v-else-if="!readers.items.size && !readers.cursor">
          пока никто не прочитал.
        </p>
        <div class="confirmation-actions">
          <button
            v-if="readers.cursor || readers.problem"
            class="chat-action"
            type="button"
            :disabled="readers.busy"
            @click="loadReaders"
          >
            {{ readers.problem ? "повторить" : "показать ещё" }}
          </button>
          <button
            class="chat-action"
            type="button"
            autofocus
            @click="closeReaders()"
          >
            закрыть
          </button>
        </div>
      </template>
    </dialog>
    <dialog
      ref="deleteDialog"
      class="modal-card confirmation-dialog chat-glass"
      aria-labelledby="delete-message-title"
      aria-describedby="delete-message-description"
      @cancel.prevent="!deletion?.busy && closeDelete()"
    >
      <h2 id="delete-message-title">удалить сообщение?</h2>
      <p id="delete-message-description">
        сообщение исчезнет у всех участников.
      </p>
      <p v-if="deletion?.problem" class="form-error" role="alert">
        {{ deletion.problem }}
      </p>
      <div class="confirmation-actions">
        <button
          type="button"
          class="chat-action"
          autofocus
          :disabled="deletion?.busy"
          @click="closeDelete()"
        >
          отмена
        </button>
        <button
          type="button"
          class="chat-action confirm-danger"
          :disabled="deletion?.busy"
          @click="confirmDelete"
        >
          {{ deletion?.busy ? "удаляем…" : "удалить у всех" }}
        </button>
      </div>
    </dialog>
    <div class="chat-info-column" :inert="!panel || modalActive">
      <Transition :name="isMobile ? 'chat-info' : 'chat-info-desktop'">
        <div
          v-if="panel && activeDialog && user"
          ref="chatInfoSheet"
          class="chat-info-sheet"
        >
          <ChatInfoPanel
            :key="activeDialog.dialogId + '/' + (panel.personId ?? '')"
            :dialog="activeDialog"
            :person-id="panel.personId"
            :self-id="user.id"
            :own-profile="profile"
            :messaging="messaging"
            :find="findProfile"
            :read="getPublicProfile"
            :avatar-base="avatarBase"
            :open-chat="openLive"
            :opening="liveOpenBusy"
            :open-error="liveOpenError"
            @close="closeInfo"
          />
        </div>
      </Transition>
    </div>
    <SavedSearchDialog
      v-if="modal === 'saved-search'"
      :messages="activeFeed?.loaded ? confirmedHistory : []"
      :ready="!!activeFeed?.loaded"
      :history-problem="!!activeFeed?.problem"
      @close="closeModal"
      @select="openSavedSearchHit"
    />
    <Transition
      name="chat-modal"
      :css="!isMobile"
      @before-leave="startModalLeave"
      @after-leave="finishModalLeave"
    >
      <NewChatDialog
        v-if="user && (modal === 'find' || modal === 'create')"
        :mode="modal"
        v-model:title="groupTitle"
        v-model:members="selectedMembers"
        :people="knownPeople"
        :self-id="user.id"
        :avatar-base="avatarBase"
        :find="findProfile"
        :auth-failure="messaging.authFailure"
        :opening="liveOpenBusy"
        :open-error="liveOpenError"
        :open-retry-at="openRetryAt"
        :operation="groupOperation"
        @mode="modal = $event"
        @close="closeModal"
        @found="messaging.rememberProfile"
        @direct="openLive"
        @create="createGroup"
        @retry="runCreate()"
      />
      <div
        v-else-if="modal === 'profile'"
        class="modal-backdrop"
        @mousedown.self="closeModal"
      >
        <section
          ref="modalCard"
          class="modal-card chat-glass"
          role="dialog"
          aria-modal="true"
          aria-label="мой профиль"
          tabindex="-1"
        >
          <button
            class="modal-close"
            aria-label="закрыть"
            :disabled="saveBusy"
            @click="closeModal"
          >
            <X :size="20" />
          </button>
          <ChatAvatar
            v-if="profile"
            class="own-avatar"
            :name="profileName(profile)"
            :identity="profile.user_id"
            :src="avatarUrl(profile.avatar_key, avatarBase)"
          />
          <h2>
            <ProfileName
              :name="profile?.display_name || 'мой профиль'"
              :verified="profile?.is_verified"
            />
          </h2>
          <p class="profile-email">{{ user?.email }}</p>
          <form v-if="profile" class="profile-form" @submit.prevent="save">
            <fieldset class="appearance-options">
              <legend>тема оформления</legend>
              <SegmentedControl
                class="appearance-choices"
                label="тема оформления"
                :options="APPEARANCES"
                :model-value="selectedAppearance"
                :disabled="saveBusy"
                @update:model-value="chooseAppearance"
              />
            </fieldset>
            <label class="field-label"
              >имя<input
                v-model="editName"
                :readonly="saveBusy"
                required
                minlength="1"
                maxlength="64" /></label
            ><label class="field-label"
              >ник<input
                v-model="editUsername"
                :readonly="saveBusy"
                minlength="3"
                maxlength="32" /></label
            ><label class="field-label"
              >о себе<textarea
                v-model="editBio"
                :readonly="saveBusy"
                maxlength="255"
              />
            </label>
            <p v-if="saveError" class="form-error" role="alert">
              {{ saveError }}
            </p>
            <button class="form-submit" :disabled="saveBusy">
              {{ saveBusy ? "сохраняем…" : "сохранить" }}
            </button>
          </form>
          <p v-else class="form-pending">не удалось загрузить профиль.</p>
          <button class="logout-button" :disabled="saveBusy" @click="signOut">
            выйти из аккаунта
          </button>
        </section>
      </div>
    </Transition>
  </main>
</template>
