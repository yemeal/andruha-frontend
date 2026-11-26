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
  RefreshCw,
  Check,
  CheckCheck,
  Copy,
  Pencil,
  SquarePen,
  Search,
  Send,
  Settings2,
  Trash2,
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
} from "../api";
import {
  MAX_MESSAGE_LENGTH,
  messagesError,
  newCommandId,
  type Dialog,
  type GroupAction,
  type Message as ConfirmedMessage,
} from "../messaging/http";
import {
  createMessagingSession,
  type PendingMessage,
  type ReceiptStatus,
} from "../messaging/session";
import ChatInfoPanel from "../components/ChatInfoPanel.vue";
import ChatAvatar from "../components/ChatAvatar.vue";
import NewChatDialog from "../components/NewChatDialog.vue";
import ProfileName from "../components/ProfileName.vue";
import { avatarUrl, memberCount, profileName } from "../messaging/presentation";

const MESSAGE_HOLD_MS = 450;
const MESSAGE_HOLD_MOVE_PX = 10;
const VISIBLE_HISTORY_SIZE = 80;
const SCROLL_END_CONTROL_DISTANCE = 72;
const SIDEBAR_WIDTH_KEY = "andruha:chat-sidebar-width";
const SIDEBAR_MIN_WIDTH = 248;
const SIDEBAR_MAX_WIDTH = 700;
const SIDEBAR_KEYBOARD_STEP = 24;
const SIDEBAR_RESIZE_EDGE = 8;
const RECEIPT_LABELS: Record<ReceiptStatus, string> = {
  sent: "отправлено",
  delivered: "доставлено",
  read: "прочитано",
};

const router = useRouter();
type Message = {
  id: string;
  text: string;
  mine: boolean;
  time: string;
  sentAt?: string;
  day?: string;
  senderId?: string;
  pending?: PendingMessage;
  confirmed?: ConfirmedMessage;
  receiptStatus?: ReceiptStatus;
};
type Chat = {
  id: string;
  name: string;
  kind: Dialog["kind"];
  personId?: string;
  person?: PublicProfile;
  preview: string;
  time?: string;
  subtitle?: string;
  group?: boolean;
};
const user = ref<CurrentUser | null>(null);
const profile = ref<Profile | null>(null);
const sessionLoading = ref(true);
const sessionError = ref("");
const screen = new AbortController();
const mobileLayout = window.matchMedia("(max-width: 780px)");
const compactLayout = window.matchMedia("(max-width: 1080px)");
const isMobile = ref(mobileLayout.matches);
const isCompact = ref(compactLayout.matches);
const messaging = createMessagingSession(expireSession);
const {
  activeId,
  activeFeed,
  dialogList,
  groups,
  groupOperations,
  accessNotice,
  listLoading,
  listProblem,
  syncProblem,
} = messaging;
const timeFormat = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
});
const dateFormat = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const activeGroup = computed(() =>
  dialogList.value.find(
    (dialog) => dialog.dialogId === activeId.value && dialog.kind === "GROUP",
  ),
);
const chats = computed<Chat[]>(() =>
  dialogList.value.map((dialog) => {
    const name = dialogName(dialog);
    return {
      id: dialog.dialogId,
      name,
      kind: dialog.kind,
      personId:
        dialog.kind === "DIRECT"
          ? dialog.participantIds.find((id) => id !== user.value?.id)
          : undefined,
      person: dialog.kind === "DIRECT" ? peerProfile(dialog) : undefined,
      preview:
        dialog.lastMessage?.text ??
        (dialog.kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
          : ""),
      time: dialog.lastMessage
        ? timeFormat.format(new Date(dialog.lastMessage.sentAt))
        : undefined,
      group: dialog.kind === "GROUP",
      subtitle:
        dialog.kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
          : peerProfile(dialog)?.username
            ? "@" + peerProfile(dialog)?.username
            : undefined,
    };
  }),
);
const confirmedHistory = computed(() =>
  [...(activeFeed.value?.messages.values() ?? [])].sort(
    (a, b) => a.position - b.position,
  ),
);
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
    (confirmedHistory.value[0]?.position ?? 0) < historyStart.value,
);
const messages = computed<Message[]>(() => {
  const feed = activeFeed.value;
  if (!feed) return [];
  const confirmed = (feed.loaded ? confirmedHistory.value : [])
    .filter((message) => message.position >= historyStart.value)
    .map((message) => ({
      id: message.messageId,
      text: message.text ?? "",
      mine: message.senderId === user.value?.id,
      senderId: message.senderId,
      time: timeFormat.format(new Date(message.sentAt)),
      day: dateFormat.format(new Date(message.sentAt)),
      sentAt: message.sentAt,
      confirmed: message,
      receiptStatus:
        message.senderId === user.value?.id
          ? messaging.receiptStatus(message)
          : undefined,
    }));
  return [
    ...confirmed,
    ...[...feed.pending.values()].map((pending) => ({
      id: pending.request.clientMessageId,
      text: pending.request.text,
      mine: true,
      time: "",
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
  const peer = dialog.participantIds.find((id) => id !== user.value?.id);
  return peer ? participantName(peer) : "собеседник";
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
const draft = computed({
  get: () => messaging.drafts.get(activeId.value ?? "") ?? "",
  set: (text: string) => {
    if (activeId.value) messaging.drafts.set(activeId.value, text);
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
const composerText = computed({
  get: () => editing.value?.text ?? draft.value,
  set: (text: string) => {
    if (editing.value) editing.value.text = text;
    else draft.value = text;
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
let restoredHistory: string | null = null;
let followHistoryEnd = true;
const modal = ref<"profile" | "find" | "create" | null>(null);
const modalCard = ref<HTMLElement | null>(null);
const liveOpenBusy = ref(false);
const liveOpenError = ref("");
const openRetryAt = ref(0);
const panel = ref<{ personId?: string } | null>(null);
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
let panelTrigger: HTMLElement | null = null;
const activeDialog = computed(() =>
  dialogList.value.find((dialog) => dialog.dialogId === activeId.value),
);
const avatarBase = import.meta.env.VITE_PROFILE_AVATAR_BASE_URL;
function openInfo(personId?: string) {
  if (!activeDialog.value || (activeDialog.value.kind !== "GROUP" && !personId))
    return;
  panelTrigger =
    document.activeElement instanceof HTMLButtonElement
      ? document.activeElement
      : null;
  panel.value = { personId };
  liveOpenError.value = "";
  if (activeGroup.value && !personId)
    void messaging.refreshGroupDetails(activeGroup.value.dialogId);
}
function closeInfo() {
  panel.value = null;
  liveOpenError.value = "";
  void nextTick(() =>
    (panelTrigger?.isConnected ? panelTrigger : chatInfoTrigger.value)?.focus({
      preventScroll: true,
    }),
  );
}
watch(activeId, () => {
  panel.value = null;
  editing.value = undefined;
  cancelMessageHold();
  closeMessageMenu();
  if (deleteDialog.value?.open) closeDelete(false);
});
watch(
  activeId,
  (_id, previousId) => {
    const viewport = historyViewport.value;
    if (previousId && restoredHistory === previousId && viewport)
      historyPositions.set(previousId, historyPosition(viewport));
    restoredHistory = null;
    followHistoryEnd = true;
    showScrollEnd.value = false;
  },
  { flush: "sync" },
);
watch(
  [historyViewport, messages, () => activeFeed.value?.loaded],
  ([viewport]) => {
    const id = activeId.value;
    if (!id || viewport?.dataset.dialogId !== id || !activeFeed.value?.loaded)
      return;
    if (restoredHistory !== id) {
      restoredHistory = id;
      if (!historyStarts.has(id)) historyStarts.set(id, historyStart.value);
      restoreHistoryPosition(viewport, historyPositions.get(id));
    } else if (followHistoryEnd) scrollHistoryToEnd(viewport);
    updateHistoryScroll(viewport);
    scheduleVisibleRead();
  },
  { flush: "post" },
);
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
  if (next) {
    panel.value = null;
    if (openRetryAt.value <= Date.now()) liveOpenError.value = "";
  }
  if (next && !previous)
    previousFocus = document.activeElement as HTMLElement | null;
  await nextTick();
  if (next === "profile" && modal.value === next) modalCard.value?.focus();
  else if (!modal.value) previousFocus?.focus();
});
const editName = ref("");
const editUsername = ref("");
const editBio = ref("");
const saveError = ref("");
const saveBusy = ref(false);

onMounted(async () => {
  try {
    user.value = await getCurrentUser(screen.signal);
    if (screen.signal.aborted) return;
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
  return !!message && (!!message.text || canDelete(message));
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
    if (activeFeed.value?.messages.has(message.messageId))
      openMessageMenu(message, trigger, x, y);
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
  const anchor = Array.from(
    viewport.querySelectorAll<HTMLElement>("[data-history-message]"),
  ).find((row) => row.getBoundingClientRect().bottom > top);
  return {
    atEnd: distanceFromHistoryEnd(viewport) <= 2,
    top: viewport.scrollTop,
    anchor: anchor?.dataset.historyMessage,
    offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
  };
}

function restoreHistoryPosition(
  viewport: HTMLElement,
  position?: HistoryPosition,
) {
  if (!position || position.atEnd) {
    scrollHistoryToEnd(viewport);
    return;
  }
  const anchor =
    position.anchor &&
    viewport.querySelector(
      `[data-history-message="${CSS.escape(position.anchor)}"]`,
    );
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
  const distance = distanceFromHistoryEnd(viewport);
  followHistoryEnd = distance <= 2;
  showScrollEnd.value = distance > SCROLL_END_CONTROL_DISTANCE;
}

function scrollHistoryToEnd(viewport: HTMLElement, smooth = false) {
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
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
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
      activeChat.value?.kind !== "DIRECT" ||
      document.hidden ||
      modal.value ||
      deletion.value ||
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
watch([modal, panel, deletion, menuMessage], scheduleVisibleRead, {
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
  if (messageHold && messageHold.pointerId !== event.pointerId)
    cancelMessageHold();
  if (
    menuMessage.value &&
    event.target instanceof Node &&
    !messageMenu.value?.contains(event.target)
  )
    closeMessageMenu();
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
  if (
    !hasComposerContent.value ||
    !activeId.value ||
    !activeFeed.value ||
    messageTooLong.value
  )
    return;
  if (editing.value) {
    void saveEdit(editing.value, text);
    return;
  }
  messaging.send(activeId.value, text);
  followHistoryEnd = true;
  void nextTick(() => {
    if (historyViewport.value) scrollHistoryToEnd(historyViewport.value);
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
    restoreHistoryPosition(viewport, { ...position, atEnd: false });
    updateHistoryScroll(viewport);
  }
}
function openProfile() {
  editName.value = profile.value?.display_name ?? "";
  editUsername.value = profile.value?.username ?? "";
  editBio.value = profile.value?.bio ?? "";
  saveError.value = "";
  modal.value = "profile";
}
function closeModal() {
  modal.value = null;
  saveError.value = "";
}

function selectChat(chatId: string, event: MouseEvent) {
  if (event.detail > 0 && event.currentTarget instanceof HTMLButtonElement)
    event.currentTarget.blur();
  messaging.select(chatId);
  if (event.detail === 0 && isMobile.value)
    void nextTick(() => mobileBackButton.value?.focus({ preventScroll: true }));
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
  if (modal.value === "profile") {
    event.preventDefault();
    closeModal();
    return;
  }
  if (modal.value || panel.value || deletion.value || menuMessage.value) return;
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
    messaging.select(null);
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
  layoutWidth.value = window.innerWidth;
  isMobile.value = mobileLayout.matches;
  isCompact.value = compactLayout.matches;
}

onMounted(() => {
  window.addEventListener("keydown", onEscape);
  window.addEventListener("pointerdown", dismissMessageMenu, true);
  window.addEventListener("resize", updateLayout);
  document.addEventListener("visibilitychange", scheduleVisibleRead);
  window.visualViewport?.addEventListener("resize", scheduleVisibleRead);
});
onUnmounted(() => {
  window.removeEventListener("keydown", onEscape);
  window.removeEventListener("pointerdown", dismissMessageMenu, true);
  window.removeEventListener("resize", updateLayout);
  document.removeEventListener("visibilitychange", scheduleVisibleRead);
  window.visualViewport?.removeEventListener("resize", scheduleVisibleRead);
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
  if (!profile.value) return;
  if (profile.value.username && !editUsername.value.trim()) {
    saveError.value = "ник нельзя оставить пустым.";
    return;
  }
  saveError.value = "";
  saveBusy.value = true;
  try {
    profile.value = await updateMyProfile(
      profile.value,
      {
        display_name: editName.value.trim(),
        username: editUsername.value.trim() || undefined,
        bio: editBio.value.trim(),
      },
      screen.signal,
    );
    closeModal();
  } catch (cause) {
    if (!messaging.authFailure(cause)) saveError.value = humanError(cause);
  } finally {
    saveBusy.value = false;
  }
}
async function signOut() {
  try {
    await logout();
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
</script>

<template>
  <div v-if="sessionLoading" class="session-state">
    <img src="/fox-front.png" alt="белоснежный лис ждёт" />
    <p role="status">загрузка чатов…</p>
  </div>
  <div v-else-if="sessionError" class="session-state">
    <img src="/fox-front.png" alt="белоснежный лис ждёт" />
    <p>{{ sessionError }}</p>
    <button class="pill-button" @click="retry">повторить</button>
  </div>
  <main
    v-else
    :class="['messenger', { 'has-chat': activeId, 'has-info': panel }]"
    :data-chat-kind="activeChat?.kind"
    :style="{ '--chat-sidebar-width': sidebarWidth + 'px' }"
  >
    <nav class="app-rail" aria-label="разделы" :inert="!!modal">
      <RouterLink class="rail-brand" to="/" aria-label="на главную"
        ><img src="/fox-front.png" alt="" /></RouterLink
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
      class="chat-sidebar"
      :inert="!!modal || (isMobile && !!activeId) || (isCompact && !!panel)"
      @pointerdown="startSidebarResize"
      @pointermove="moveSidebarResize"
      @lostpointercapture="finishSidebarResize"
    >
      <div class="sidebar-header">
        <div class="sidebar-title">
          <h1>чаты</h1>
          <div class="sidebar-controls">
            <button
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
        <div class="sidebar-search">
          <label class="chat-search">
            <Search :size="18" aria-hidden="true" />
            <span class="sr-only">поиск по чатам</span>
            <input v-model="search" placeholder="поиск по чатам" />
          </label>
          <button
            class="chat-action"
            aria-label="обновить список чатов"
            :disabled="listLoading"
            @click="
              messaging.refreshList();
              messaging.sync();
            "
          >
            <RefreshCw :size="16" aria-hidden="true" />
          </button>
        </div>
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
      <div class="chat-list" :aria-busy="listLoading" @keydown="onChatListKey">
        <p v-if="listLoading && !chats.length" class="no-results" role="status">
          загружаем чаты…
        </p>
        <div v-if="listProblem" class="messaging-list-error">
          <p class="form-error" role="alert">{{ listProblem.text }}</p>
          <button class="chat-action" @click="messaging.refreshList">
            повторить загрузку
          </button>
        </div>
        <div v-if="syncProblem" class="messaging-list-error">
          <p class="form-error" role="alert">{{ syncProblem.text }}</p>
          <button class="chat-action" @click="messaging.sync">
            повторить синхронизацию
          </button>
        </div>
        <button
          v-for="chat in filtered"
          :key="chat.id"
          :class="['chat-item', { active: activeId === chat.id }]"
          :tabindex="tabChatId === chat.id ? 0 : -1"
          :aria-current="activeId === chat.id ? 'true' : undefined"
          :aria-keyshortcuts="
            !isMobile ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined
          "
          @focus="focusedChatId = chat.id"
          @click="selectChat(chat.id, $event)"
        >
          <ChatAvatar
            :name="chat.name"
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
              ><strong
                ><ProfileName
                  :name="chat.name"
                  :verified="chat.person?.is_verified" /></strong
              ><small v-if="chat.time">{{ chat.time }}</small></span
            ><span v-if="chat.preview" class="chat-item-preview">{{
              chat.preview
            }}</span></span
          >
        </button>
        <p v-if="!filtered.length && chats.length" class="no-results">
          чаты не найдены.
        </p>
        <p
          v-if="!chats.length && !listLoading && !listProblem"
          class="no-results"
        >
          чатов пока нет.
        </p>
      </div>
    </aside>
    <section
      class="chat-main"
      @transitionend.self="scheduleVisibleRead"
      :style="{ '--chat-footer-height': chatFooterHeight + 'px' }"
      :inert="!!modal || (isMobile && (!activeId || !!panel))"
    >
      <template v-if="activeChat"
        ><header ref="conversationHeader" class="conversation-header">
          <button
            ref="mobileBackButton"
            class="mobile-back"
            aria-label="назад к чатам"
            @click="messaging.select(null)"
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
            @click="openInfo(activeChat.personId)"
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
              ><small v-if="activeChat.subtitle">{{
                activeChat.subtitle
              }}</small></span
            >
          </component>
          <button
            v-if="activeChat.kind === 'SAVED'"
            class="conversation-search"
            aria-label="открыть поиск"
            @click="modal = 'find'"
          >
            <Search :size="20" />
          </button>
        </header>
        <div
          :key="activeChat.id"
          ref="historyViewport"
          class="conversation-messages"
          :data-dialog-id="activeChat.id"
          :aria-busy="!!activeFeed?.busy"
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
          <TransitionGroup name="message-remove">
            <template v-for="(message, index) in messages" :key="message.id">
              <time
                v-if="message.day && message.day !== messages[index - 1]?.day"
                class="history-date"
                :datetime="message.sentAt"
                >{{ message.day }}</time
              >
              <div
                :class="['message-row', { mine: message.mine }]"
                :data-history-message="message.id"
                :data-confirmed="message.confirmed ? '' : undefined"
                :data-incoming="
                  message.confirmed && !message.mine ? '' : undefined
                "
              >
                <button
                  v-if="activeChat.group && message.senderId && !message.mine"
                  class="sender-avatar"
                  :aria-label="'профиль: ' + participantName(message.senderId)"
                  @click="openInfo(message.senderId)"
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
                  >
                    {{ participantName(message.senderId) }}
                  </span>
                  <span class="message-text">{{ message.text }}</span>
                  <template v-if="message.pending">
                    <small
                      v-if="message.pending.status === 'sending'"
                      class="send-status"
                      role="status"
                      >отправляется…</small
                    >
                    <p v-else class="send-status form-error" role="alert">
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
                  <time v-else :datetime="message.sentAt">
                    <span
                      v-if="message.confirmed?.isEdited"
                      class="message-edited"
                      >изменено</span
                    >
                    {{ message.time
                    }}<component
                      v-if="message.receiptStatus"
                      :is="
                        message.receiptStatus === 'sent' ? Check : CheckCheck
                      "
                      :size="13"
                      role="img"
                      :aria-label="RECEIPT_LABELS[message.receiptStatus]"
                      :class="{
                        'receipt-read': message.receiptStatus === 'read',
                      }"
                      ><title>
                        {{ RECEIPT_LABELS[message.receiptStatus] }}
                      </title></component
                    >
                  </time>
                </div>
              </div>
            </template>
          </TransitionGroup>
        </div>
        <div ref="chatFooter" class="chat-footer">
          <div v-if="showScrollEnd" class="history-end-control">
            <button
              class="chat-action history-end-button"
              type="button"
              aria-label="прокрутить в конец"
              title="прокрутить в конец"
              @click="goToHistoryEnd"
            >
              <ArrowDown :size="22" aria-hidden="true" />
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
            class="composer"
            :class="{ 'composer-editing': editing }"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            writingsuggestions="false"
            @submit.prevent="submitMessage"
          >
            <template v-if="editing">
              <div class="edit-header">
                <Pencil :size="18" aria-hidden="true" />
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
              <Send v-else :size="20" />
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
            src="/fox-plane.png"
            alt="белоснежный лис ждёт первого сообщения с бумажным самолётиком"
          />
          <h2 v-if="chats.length">выбери чат</h2>
          <template v-else>
            <h2>начни переписку</h2>
            <button class="pill-button" @click="modal = 'find'">
              найти по нику
            </button>
          </template>
        </div>
      </div>
    </section>
    <div
      id="message-actions"
      ref="messageMenu"
      class="message-actions"
      role="menu"
      aria-label="действия с сообщением"
      popover="manual"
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
      ref="deleteDialog"
      class="modal-card confirmation-dialog"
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
    <div class="chat-info-column" :inert="!panel || !!modal">
      <Transition name="chat-info">
        <div v-if="panel && activeDialog && user" class="chat-info-sheet">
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
      v-if="modal === 'profile'"
      class="modal-backdrop"
      @mousedown.self="closeModal"
    >
      <section
        ref="modalCard"
        class="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="мой профиль"
        tabindex="-1"
      >
        <button class="modal-close" aria-label="закрыть" @click="closeModal">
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
          <label class="field-label"
            >имя<input
              v-model="editName"
              required
              minlength="1"
              maxlength="64" /></label
          ><label class="field-label"
            >ник<input
              v-model="editUsername"
              minlength="3"
              maxlength="32" /></label
          ><label class="field-label"
            >о себе<textarea v-model="editBio" maxlength="255" />
          </label>
          <p v-if="saveError" class="form-error" role="alert">
            {{ saveError }}
          </p>
          <button class="form-submit" :disabled="saveBusy">
            {{ saveBusy ? "сохраняем…" : "сохранить" }}
          </button>
        </form>
        <p v-else class="form-pending">не удалось загрузить профиль.</p>
        <button class="logout-button" @click="signOut">
          выйти из аккаунта
        </button>
      </section>
    </div>
  </main>
</template>
