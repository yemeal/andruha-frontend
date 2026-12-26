<script setup lang="ts">
import {
  computed,
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import {
  onBeforeRouteLeave,
  RouterLink,
  useRoute,
  useRouter,
} from "vue-router";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Eye,
  FileUp,
  FolderPlus,
  LoaderCircle,
  MessageCircleCheck,
  Pencil,
  Pin,
  PinOff,
  Search,
  SquareArrowOutUpRight,
  SquarePen,
  Trash2,
  Users,
  UsersRound,
  X,
} from "@lucide/vue";
import {
  ApiError,
  findProfile,
  getCurrentUser,
  getMyProfile,
  resolveShareLink,
  getPublicProfile,
  humanError,
  logout,
  type CurrentUser,
  type Profile,
  type ProfileSettings,
  type PublicProfile,
  type Theme,
  type Wallpaper,
} from "../api";
import { createAppearanceSettings } from "../appearance";
import { createMentionProfiles } from "../messaging/mentionProfiles";
import { motionMilliseconds } from "../ui/motion";
import { useToasts } from "../ui/toasts";
import { useProfilePhotoViewer } from "../ui/profilePhotoViewer";
import { submitOnEnter } from "../ui/submitOnEnter";
import { backSwipe, mobileLayout, useMobileBack } from "../ui/mobileNavigation";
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
import {
  attachmentGroups,
  attachmentSummary,
  microPreviewUrl,
  pastedFiles,
  prepareUploads,
  type MediaUpload,
} from "../messaging/media";
import type { UploadChoice } from "../messaging/uploads";
import AttachmentPicker from "../components/AttachmentPicker.vue";
import ActionMenu, { type ActionMenuItem } from "../components/ActionMenu.vue";
import ChatInfoPanel from "../components/ChatInfoPanel.vue";
import MessageText from "../components/MessageText.vue";
import MentionPreview from "../components/MentionPreview.vue";
import ChatAvatar from "../components/ChatAvatar.vue";
import LoadingRows from "../components/LoadingRows.vue";
import ContentSkeleton from "../components/ContentSkeleton.vue";
import ConversationHistoryList from "../components/ConversationHistoryList.vue";
import MessageAttachment from "../components/MessageAttachment.vue";
import NewChatDialog from "../components/NewChatDialog.vue";
import PresenceLabel from "../components/PresenceLabel.vue";
import ProfileName from "../components/ProfileName.vue";
import SavedSearchDialog from "../components/SavedSearchDialog.vue";
import TypingBubble from "../components/TypingBubble.vue";
import UploadConfirmation from "../components/UploadConfirmation.vue";
import UploadProgress from "../components/UploadProgress.vue";
import PhotoAlbum from "../components/PhotoAlbum.vue";
import ProfilePane from "../components/profile/ProfilePane.vue";
import ProfileSkeleton from "../components/profile/ProfileSkeleton.vue";
import FlipTitle from "../components/profile/FlipTitle.vue";
import { profileTitles } from "../components/profile/titles";
import ResizeGrip from "../components/profile/ResizeGrip.vue";
import MediaViewer from "../components/MediaViewer.vue";
import ToastStack from "../components/ToastStack.vue";
import {
  memberCount,
  profileName,
  type HistoryMessage,
} from "../messaging/presentation";

const HOLD_MS = 450;
const HOLD_MOVE_PX = 10;
const PLACEHOLDER_NOTICE = "пока в разработке...";
const VISIBLE_HISTORY_SIZE = 80;
const VIRTUAL_HISTORY_MINIMUM = 4_000;
const VIRTUAL_WINDOW_MINIMUM = 2 * VISIBLE_HISTORY_SIZE;
const SCROLL_END_CONTROL_DISTANCE = 72;
const KEYBOARD_TRANSITION_MS = 500;
const SIDEBAR_WIDTH_KEY = "andruha:chat-sidebar-width";
const PEER_WIDTH_KEY = "andruha:peer-sidebar-width";
const SIDEBAR_MIN_WIDTH = 248;
const SIDEBAR_MAX_WIDTH = 700;
const SIDEBAR_KEYBOARD_STEP = 24;

const RECEIPT_LABELS: Record<ReceiptStatus, string> = {
  sent: "отправлено",
  delivered: "доставлено",
  read: "прочитано",
};
const UnreadMenuIcon = defineComponent({
  props: { size: { type: Number, default: 24 } },
  setup(props) {
    return () =>
      h(
        "svg",
        {
          xmlns: "http://www.w3.org/2000/svg",
          width: props.size,
          height: props.size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 2,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        },
        [
          h("path", {
            d: "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719",
          }),
          h("circle", {
            cx: 12,
            cy: 12,
            r: 2.4,
            fill: "currentColor",
            stroke: "none",
          }),
        ],
      );
  },
});

const router = useRouter();
const route = useRoute();
const linkedChatId = computed(() => {
  const value = route.query.chat;
  return typeof value === "string" && value ? value : null;
});
function shareQuery() {
  const { to, v } = route.query;
  return typeof to === "string" && typeof v === "string" ? { to, v } : {};
}
const shareError = ref("");
let shareRequest: AbortController | undefined;
async function openSharedLink() {
  const query = shareQuery();
  shareRequest?.abort();
  shareError.value = "";
  if (!(query.to && query.v) || !user.value || screen.signal.aborted) return;
  const request = new AbortController();
  shareRequest = request;
  try {
    const target = await resolveShareLink(query.to, query.v, request.signal);
    if (request.signal.aborted || screen.signal.aborted) return;
    if (target === user.value.id) {
      shareError.value = "это твоя ссылка";
      return;
    }
    if (
      (await messaging.openDirect(target, request.signal)) &&
      !request.signal.aborted
    ) {
      const next = { ...route.query };
      delete next.to;
      delete next.v;
      await router.replace({ path: route.path, query: next, hash: route.hash });
    }
  } catch (cause) {
    if (
      !request.signal.aborted &&
      !screen.signal.aborted &&
      !messaging.authFailure(cause)
    )
      shareError.value =
        cause instanceof ApiError && [404, 422].includes(cause.status)
          ? "ссылка больше не действует"
          : humanError(cause);
  }
}
watch(
  () => [route.query.to, route.query.v],
  () => {
    if (user.value) void openSharedLink();
  },
);
type Chat = {
  id: string;
  name: string;
  namePending?: boolean;
  kind: Dialog["kind"];
  personId?: string;
  person?: PublicProfile;
  preview: string;
  previewImages: { id: string; url: string }[];
  newCount: number;
  time?: string;
  subtitle?: string;
  group?: boolean;
  avatarObjectId?: string | null;
};
const user = ref<CurrentUser | null>(null);
const profile = ref<Profile | null>(null);
const profileSettings = ref<ProfileSettings>();
const ownProfileOpen = ref(false);
const profileOrigin = ref({
  left: 0,
  top: 0,
  size: 44,
  dx: 0,
  dy: 0,
  scale: 0.03,
});
const ownProfileTrigger = ref<HTMLButtonElement>();
const sidebarSurface = ref<HTMLElement>();
const ownProfileSlot = ref<HTMLElement>();
const ownProfilePane = ref<InstanceType<typeof ProfilePane>>();
const sidebarHeading = ref<HTMLElement>();
const headingPage = computed(() =>
  ownProfileOpen.value ? (ownProfilePane.value?.page ?? "home") : "chats",
);
const headingDirection = computed(() =>
  ownProfileOpen.value
    ? (ownProfilePane.value?.direction ?? "forward")
    : "back",
);
const headingActionFolded = computed(() =>
  ownProfileOpen.value
    ? headingPage.value !== "home"
    : !chats.value.length && !loadingList.value,
);
function updateProfile(value: Profile) {
  mentionProfiles.forget(profile.value?.username ?? null);
  mentionProfiles.forget(value.username);
  profile.value = value;
  messaging.rememberProfile(value);
}
function applyProfileSettings(value: ProfileSettings) {
  if (value.user_id !== user.value?.id) return;
  if (profileSettings.value && value.version < profileSettings.value.version)
    return;
  profileSettings.value = value;
  appearanceSettings.applyConfirmed({
    theme: value.theme,
    version: value.version,
    etag: `"${value.version}"`,
  });
}
const profileLoading = ref(true);
const profileProblem = ref("");
const sessionLoading = ref(true);
const sessionError = ref("");
const screen = new AbortController();
const mentionProfiles = createMentionProfiles(screen.signal);
const touchPointer = window.matchMedia("(pointer: coarse)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const systemDark = ref(colorScheme.matches);
const appearanceSettings = createAppearanceSettings(
  screen.signal,
  applyProfileSettings,
);
const { appearance } = appearanceSettings;
const appearanceDraft = ref<Theme>();
const wallpaperDraft = ref<Wallpaper>();
function cancelAppearanceDraft() {
  appearanceDraft.value = undefined;
  wallpaperDraft.value = undefined;
}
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
const compactLayout = window.matchMedia("(max-width: 1080px)");
const isMobile = ref(mobileLayout.matches);
const leavingChat = ref(false);
const isCompact = ref(compactLayout.matches);
const messengerViewport = ref<HTMLElement | null>(null);
const messaging = createMessagingSession(expireSession);
const {
  activeId,
  activeFeed,
  dialogList,
  peerTyping,
  typingUsers,
  listPresenceAvailable,
  onlinePeers,
  watchListPresence,
  presenceActivities,
  selfPresence,
  presencePending,
  presenceClock,
  groups,
  groupOperations,
  accessNotice,
  listLoading,
  listProblem,
  syncProblem,
  connecting,
  syncing,
} = messaging;
const chatListProblem = computed(() => listProblem.value ?? syncProblem.value);
const showChatProgress = ref(false);
const chatProgress = computed(() => {
  if (connecting.value) return "подключаемся…";
  if (syncing.value || listLoading.value) return "обновляем чаты…";
  if (chatListProblem.value) return "восстанавливаем обновления…";
  return "";
});
watch(
  () => !!chatProgress.value,
  (pending, _, onCleanup) => {
    if (!pending) {
      showChatProgress.value = false;
      return;
    }
    const timer = window.setTimeout(() => {
      showChatProgress.value = true;
    }, 350);
    onCleanup(() => window.clearTimeout(timer));
  },
  { immediate: true },
);
const retryClock = ref(Date.now());
watch(
  () =>
    [...(activeFeed.value?.pending.values() ?? [])].map(
      (entry) => entry.problem?.retryAt ?? 0,
    ),
  (deadlines, _, cleanup) => {
    let timer: number | undefined;
    function updateClock() {
      retryClock.value = Date.now();
      if (deadlines.some((deadline) => deadline > retryClock.value))
        timer = window.setTimeout(updateClock, 1000);
    }
    updateClock();
    cleanup(() => window.clearTimeout(timer));
  },
  { immediate: true },
);
function retryDelay(retryAt = 0) {
  return Math.max(0, Math.ceil((retryAt - retryClock.value) / 1000));
}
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
    const last = dialog.lastMessage;
    const attached = last?.attachmentIds.map(
      (id) => last.attachments?.find(({ objectId }) => objectId === id) ?? {},
    );
    const previewImages = [];
    for (const attachment of last?.attachments ?? []) {
      const url = microPreviewUrl(attachment);
      if (url) previewImages.push({ id: attachment.objectId, url });
      if (previewImages.length === 2) break;
    }
    return {
      id: dialog.dialogId,
      name: dialogName(dialog),
      namePending: !!personId && !person && messaging.profilePending(personId),
      kind: dialog.kind,
      personId,
      person,
      preview:
        last?.text ||
        (attached && attachmentSummary(attached)) ||
        (dialog.kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
          : ""),
      previewImages,
      newCount: messaging.newMessageCount(dialog.dialogId),
      time: dialog.lastMessage
        ? timeFormat.format(new Date(dialog.lastMessage.sentAt))
        : undefined,
      group: dialog.kind === "GROUP",
      avatarObjectId: groups.get(dialog.dialogId)?.avatarObjectId,
      subtitle:
        dialog.kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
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
      groups: attachmentGroups(message.attachmentIds, message.attachments),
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
          text: pending.request.text ?? "",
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
const typingAuthors = computed(() => {
  const chat = activeChat.value;
  if (chat?.kind !== "GROUP") return undefined;
  return typingUsers.get(chat.id)?.map((id) => {
    const author = messaging.profiles.get(id);
    return {
      id,
      name: author ? profileName(author) : "участник",
      avatarKey: author?.avatar_key,
    };
  });
});
const directPresence = computed(() => {
  const chat = activeChat.value;
  if (chat?.kind !== "DIRECT" || !chat.personId) return undefined;
  return presenceActivities.value.get(chat.personId);
});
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
const loadingList = computed(
  () =>
    sessionLoading.value ||
    (!chats.value.length && listLoading.value && !chatListProblem.value),
);
const filtered = computed(() =>
  chats.value.filter((chat) =>
    chat.name.toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
);
const mobileBackButton = ref<HTMLButtonElement>();
const chatList = ref<HTMLElement>();
watch(
  [chatList, filtered, listPresenceAvailable, isMobile, activeId],
  ([root, rows, available, mobile, active], _, cleanup) => {
    if (!root || !available || (mobile && active)) {
      watchListPresence([]);
      return;
    }
    const directs = new Set(
      rows.filter((row) => row.personId).map((row) => row.id),
    );
    if (!directs.size) {
      watchListPresence([]);
      return;
    }
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.dialogId;
          if (!id) continue;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        watchListPresence([...visible]);
      },
      { root },
    );
    for (const row of root.querySelectorAll<HTMLElement>("[data-dialog-id]")) {
      if (row.dataset.dialogId && directs.has(row.dataset.dialogId))
        observer.observe(row);
    }
    cleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
const newChatButton = ref<HTMLButtonElement>();
const emptyChatButton = ref<HTMLButtonElement>();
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
const attachmentDraft = ref<{
  dialogId: string;
  uploads: MediaUpload[];
  asFiles: boolean;
  caption: string;
}>();
const attachmentError = ref("");
const fileDragDepth = ref(0);
const composerInput = ref<HTMLTextAreaElement>();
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
const messageMenu = ref<InstanceType<typeof ActionMenu>>();
const mentionPreview = ref<InstanceType<typeof MentionPreview>>();
const menuMessage = ref<ConfirmedMessage>();
const copyError = ref(false);
let messageMenuTrigger: HTMLElement | undefined;
const chatMenu = ref<InstanceType<typeof ActionMenu>>();
const menuChat = ref<Chat>();
const chatMenuTouch = ref(false);
let chatMenuTrigger: HTMLButtonElement | undefined;
const { toasts, pushToast, removeToast } = useToasts();
let ignoreHoldClick = false;
type Hold = { timer: number; pointerId: number; x: number; y: number };
let messageHold: Hold | undefined;
let chatHold: Hold | undefined;
const deleteDialog = ref<HTMLDialogElement>();
const deletion = ref<{
  message: ConfirmedMessage;
  key: string;
  busy: boolean;
  problem: string;
}>();
const historyViewport = ref<HTMLElement | null>(null);
const historyList = ref<{
  list: HTMLElement | null;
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
const modal = ref<"find" | "create" | "saved-search" | null>(null);
const modalLeaving = ref(false);
const modalActive = computed(() => !!modal.value || modalLeaving.value);
const canAttach = computed(
  () =>
    !!activeFeed.value &&
    !editing.value &&
    !attachmentDraft.value &&
    !modalActive.value,
);
watch([activeId, activeFeed], () => {
  attachmentDraft.value = undefined;
  attachmentError.value = "";
  fileDragDepth.value = 0;
});
const liveOpenBusy = ref(false);
const liveOpenError = ref("");
const openRetryAt = ref(0);
type InfoSelection = { personId?: string; fromHeader: boolean };
const panel = ref<InfoSelection | null>(null);
const infoPanel = ref<InstanceType<typeof ChatInfoPanel>>();
const layoutWidth = ref(window.innerWidth);
const railWidth = computed(() => (isCompact.value ? 66 : 77));
const preferredSidebarWidth = ref<number | null>(readSidebarWidth());
const preferredPeerWidth = ref<number | null>(readSidebarWidth(PEER_WIDTH_KEY));
const resizePriority = ref<"left" | "right">("right");
const resizingPanels = ref(false);
const actualWidths = computed(() => {
  const width = layoutWidth.value;
  const inset = Math.min(16, Math.max(10, width * 0.012));
  const together = !isCompact.value && !!panel.value;
  const space = Math.floor(
    width -
      railWidth.value -
      (together ? 5 : 4) * inset -
      (together ? 346 : 336),
  );
  const max = Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_MIN_WIDTH, space - (together ? SIDEBAR_MIN_WIDTH : 0)),
  );
  const clamp = (value: number) =>
    Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, Math.round(value)));
  let left = clamp(
    preferredSidebarWidth.value ??
      (width > 1080 ? Math.max(360, Math.min(420, width * 0.3)) : 336),
  );
  let right = clamp(
    preferredPeerWidth.value ?? Math.max(344, Math.min(448, width * 0.29)),
  );
  if (together && left + right > space) {
    if (resizePriority.value === "right")
      left = Math.max(SIDEBAR_MIN_WIDTH, space - right);
    else right = Math.max(SIDEBAR_MIN_WIDTH, space - left);
  }
  return { left, right, max };
});
const maxSidebarWidth = computed(() => {
  return actualWidths.value.max;
});
const sidebarWidth = computed(() => actualWidths.value.left);
const peerWidth = computed(() => actualWidths.value.right);
const chatInfoTrigger = ref<HTMLElement>();
const headerPortrait = ref<HTMLButtonElement>();
const {
  photoViewer: headerViewer,
  openPhoto: showHeaderPhoto,
  closePhoto: closeHeaderPhoto,
} = useProfilePhotoViewer();
watch(
  () => activeChat.value?.person?.avatar_key,
  () => {
    headerViewer.value = undefined;
  },
);
function openHeaderPhoto(event: MouseEvent) {
  if (
    activeChat.value?.person?.avatar_key &&
    headerPortrait.value &&
    showHeaderPhoto(headerPortrait.value)
  )
    return;
  openHeaderInfo(event);
}
const chatInfoSheet = ref<HTMLElement>();
const peerMoving = ref(false);
let peerMotionTimer: number | undefined;
watch(
  panel,
  (next, previous) => {
    if (Boolean(next) === Boolean(previous)) return;
    if (!next && !isMobile.value && chatInfoSheet.value) {
      chatInfoSheet.value.style.inlineSize = `${chatInfoSheet.value.getBoundingClientRect().width}px`;
    }
    window.clearTimeout(peerMotionTimer);
    const duration = messengerViewport.value
      ? motionMilliseconds(
          getComputedStyle(messengerViewport.value),
          "--chat-motion-panel",
        )
      : 290;
    peerMoving.value = !reducedMotion.matches && duration > 0;
    if (peerMoving.value)
      peerMotionTimer = window.setTimeout(() => {
        peerMoving.value = false;
      }, duration);
  },
  { flush: "sync" },
);
let panelTrigger: HTMLButtonElement | null = null;
let cancelAvatarTransition: (() => void) | undefined;
const activeDialog = computed(() =>
  dialogList.value.find((dialog) => dialog.dialogId === activeId.value),
);
function openHeaderInfo(event: MouseEvent) {
  if (panel.value?.fromHeader) closeInfo();
  else openInfo(event, activeChat.value?.personId, true);
}

function openInfo(event: MouseEvent, personId?: string, fromHeader = false) {
  if (
    !activeDialog.value ||
    (activeDialog.value.kind === "DIRECT" && !personId)
  )
    return;
  const element = event.currentTarget;
  panelTrigger = element instanceof HTMLButtonElement ? element : null;
  void updateInfo({ personId, fromHeader });
  if (activeGroup.value && !personId)
    void messaging.refreshGroupDetails(activeGroup.value.dialogId);
}
function closeInfo() {
  void updateInfo(null);
}

function profileAvatar(selection: InfoSelection) {
  return chatInfoSheet.value?.querySelector<HTMLElement>(
    selection.personId
      ? ".profile-card .chat-avatar, .person-portrait .chat-avatar"
      : ".group-portrait .portrait-photo .chat-avatar",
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
      ? avatarIn(headerPortrait.value ?? chatInfoTrigger.value)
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
    next
      ? profileAvatar(next)
      : avatarIn(headerPortrait.value ?? chatInfoTrigger.value),
    "panel",
  );
  if (next) return;
  const target = trigger?.isConnected ? trigger : chatInfoTrigger.value;
  target?.focus({ preventScroll: true });
}
watch(activeId, () => {
  headerViewer.value = undefined;
  cancelAvatarTransition?.();
  panel.value = null;
  editing.value = undefined;
  cancelMessageHold();
  cancelChatHold();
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
  [historyViewport, messages, () => activeFeed.value?.loaded, peerTyping],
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
  if (next) {
    panel.value = null;
    if (openRetryAt.value <= Date.now()) liveOpenError.value = "";
  }
  if (next && !previous)
    previousFocus = document.activeElement as HTMLElement | null;
  await nextTick();
  if (previous === "saved-search") restoreModalFocus();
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
const saveError = ref("");
const logoutBusy = ref(false);
const saveBusy = computed(() => !!ownProfilePane.value?.busy);

async function loadOwnProfile() {
  profileLoading.value = true;
  profileProblem.value = "";
  try {
    const result = await getMyProfile(screen.signal);
    if (screen.signal.aborted) return;
    updateProfile(result);
    void openSharedLink();
  } catch (cause) {
    if (!screen.signal.aborted && !messaging.authFailure(cause))
      profileProblem.value = humanError(cause);
  } finally {
    profileLoading.value = false;
  }
}

onMounted(async () => {
  try {
    user.value = await getCurrentUser(screen.signal);
    if (screen.signal.aborted) return;
    appearanceSettings.start(user.value.id);
    messaging.start(user.value.id);
    sessionLoading.value = false;
    await loadOwnProfile();
  } catch (cause) {
    if (screen.signal.aborted) return;
    if (
      cause instanceof ApiError &&
      (cause.status === 401 || cause.status === 403)
    ) {
      await router.replace({ path: "/login", query: shareQuery() });
      return;
    }
    sessionError.value = humanError(cause);
  } finally {
    sessionLoading.value = false;
  }
});

function expireSession() {
  const pendingLink = shareQuery();
  shareRequest?.abort();
  screen.abort();
  user.value = null;
  profile.value = null;
  closeModal();
  void router.replace({ path: "/login", query: pendingLink });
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

// В iOS жест у края списка может сдвинуть страницу даже с overflow: hidden.
let touchStartY: number | undefined;
function startListTouch(event: TouchEvent) {
  touchStartY =
    event.touches.length === 1 ? event.touches[0].clientY : undefined;
}

function containListTouch(event: TouchEvent) {
  const list = event.currentTarget as HTMLElement;
  if (
    touchStartY === undefined ||
    event.touches.length !== 1 ||
    !event.cancelable ||
    !isMobile.value ||
    (window.visualViewport?.scale ?? 1) !== 1
  )
    return;
  const dy = event.touches[0].clientY - touchStartY;
  if (
    (dy > 0 && list.scrollTop <= 0) ||
    (dy < 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 1)
  )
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

function chatLink(chatId: string) {
  return router.resolve({ path: "/app", query: { chat: chatId } }).href;
}

const chatMenuItems = computed<ActionMenuItem[]>(() => {
  const chat = menuChat.value;
  if (!chat) return [];
  const unread = chat.newCount > 0;
  const pinned = chat.kind === "SAVED";
  return [
    ...(chatMenuTouch.value
      ? []
      : [
          {
            id: "new-tab",
            label: "открыть в новой вкладке",
            icon: SquareArrowOutUpRight,
            select: () => openChatInNewTab(chat),
          },
        ]),
    {
      id: "preview",
      label: "быстрое превью",
      icon: Eye,
      select: showChatPlaceholder,
    },
    {
      id: "folder",
      label: "добавить в папку",
      icon: FolderPlus,
      select: showChatPlaceholder,
    },
    {
      id: "read",
      label: unread ? "отметить как прочитанное" : "отметить как непрочитанное",
      icon: unread ? MessageCircleCheck : UnreadMenuIcon,
      select: showChatPlaceholder,
    },
    {
      id: "pin",
      label: pinned ? "открепить сверху" : "закрепить сверху",
      icon: pinned ? PinOff : Pin,
      select: showChatPlaceholder,
    },
    {
      id: "mute",
      label: "отключить уведомления…",
      icon: BellOff,
      select: showChatPlaceholder,
    },
    {
      id: "archive",
      label: "в архив",
      icon: Archive,
      select: showChatPlaceholder,
    },
    {
      id: "delete",
      label: "удалить чат",
      icon: Trash2,
      danger: true,
      select: showChatPlaceholder,
    },
  ];
});

function openChatMenu(
  chat: Chat,
  trigger: HTMLButtonElement,
  x: number,
  y: number,
  touch = false,
) {
  const menu = chatMenu.value;
  const popup = menu?.element;
  if (!menu || !popup) return;
  closeMessageMenu();
  openAttachmentMenu()?.hidePopover();
  chatMenuTouch.value = touch;
  chatMenuTrigger = trigger;
  menuChat.value = chat;
  void nextTick(() => {
    if (menuChat.value?.id !== chat.id || !trigger.isConnected) return;
    menu.show();
    const { width, height } = popup.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? window.innerWidth);
    const bottom = top + (viewport?.height ?? window.innerHeight);
    popup.style.left =
      Math.max(left + 8, Math.min(x, right - width - 8)) + "px";
    popup.style.top =
      Math.max(top + 8, Math.min(y + 4, bottom - height - 8)) + "px";
    menu.focusFirst();
  });
}

function closeChatMenu(restoreFocus = false) {
  chatMenu.value?.hide();
  menuChat.value = undefined;
  if (restoreFocus) chatMenuTrigger?.focus({ preventScroll: true });
}

function showChatNotice(text: string) {
  closeChatMenu(true);
  pushToast(text);
}
function showChatPlaceholder() {
  showChatNotice(PLACEHOLDER_NOTICE);
}

function openChatInNewTab(chat: Chat) {
  closeChatMenu(true);
  window.open(chatLink(chat.id), "_blank", "noopener");
}

function showChatContextMenu(event: MouseEvent, chat: Chat) {
  event.preventDefault();
  event.stopPropagation();
  if (isTouchContextMenu(event)) return;
  if (menuChat.value?.id === chat.id && chatMenu.value?.isOpen()) {
    closeChatMenu(true);
    return;
  }
  if (!(event.currentTarget instanceof HTMLButtonElement)) return;
  openChatMenu(chat, event.currentTarget, event.clientX, event.clientY);
}

const messageMenuItems = computed<ActionMenuItem[]>(() => {
  const message = menuMessage.value;
  if (!message) return [];
  return [
    ...(message.senderId === user.value?.id
      ? [
          {
            id: "edit",
            label: "редактировать",
            icon: Pencil,
            disabled: !!editing.value,
            select: () => startEdit(message),
          },
        ]
      : []),
    ...(message.text
      ? [
          {
            id: "copy",
            label: "копировать текст",
            icon: Copy,
            select: () => void copyMessage(message),
          },
        ]
      : []),
    ...(canShowReaders(message)
      ? [
          {
            id: "readers",
            label: "кто прочитал",
            icon: Users,
            select: () => showReaders(message),
          },
        ]
      : []),
    ...(canDelete(message)
      ? [
          {
            id: "delete",
            label: "удалить",
            icon: Trash2,
            danger: true,
            select: () => askDelete(message),
          },
        ]
      : []),
  ];
});

function openMessageMenu(
  message: ConfirmedMessage,
  trigger: HTMLElement,
  x: number,
  y: number,
) {
  const menu = messageMenu.value;
  const popup = menu?.element;
  if (!menu || !popup) return;
  mentionPreview.value?.close();
  closeChatMenu();
  messageMenuTrigger = trigger;
  menuMessage.value = message;
  copyError.value = false;
  void nextTick(() => {
    if (menuMessage.value !== message || !trigger.isConnected) return;
    clearMobileSelection();
    menu.show();
    const { width, height } = popup.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? window.innerWidth);
    const bottom = top + (viewport?.height ?? window.innerHeight);
    popup.style.left =
      Math.max(left + 8, Math.min(x, right - width - 8)) + "px";
    popup.style.top =
      Math.max(top + 8, Math.min(y + 4, bottom - height - 8)) + "px";
    menu.focusFirst();
  });
}

function closeMessageMenu(restoreFocus = false) {
  messageMenu.value?.hide();
  menuMessage.value = undefined;
  if (restoreFocus) messageMenuTrigger?.focus({ preventScroll: true });
}

function isTouchContextMenu(event: MouseEvent) {
  return (
    (event instanceof PointerEvent && event.pointerType === "touch") ||
    (
      event as MouseEvent & {
        sourceCapabilities?: { firesTouchEvents?: boolean };
      }
    ).sourceCapabilities?.firesTouchEvents === true
  );
}

function showContextMenu(event: MouseEvent, message?: ConfirmedMessage) {
  if (
    !hasMessageActions(message) ||
    !(event.currentTarget instanceof HTMLElement)
  )
    return;
  event.preventDefault();
  if (isTouchContextMenu(event)) return;
  if (
    menuMessage.value?.messageId === message.messageId &&
    messageMenu.value?.isOpen()
  ) {
    closeMessageMenu(true);
    return;
  }
  const trigger =
    event.currentTarget.querySelector<HTMLElement>(
      ":scope > .message-bubble",
    ) ?? event.currentTarget;
  openMessageMenu(message, trigger, event.clientX, event.clientY);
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
  const row = event.currentTarget;
  if (
    !event.isPrimary ||
    !hasMessageActions(message) ||
    !(row instanceof HTMLElement)
  )
    return;
  const trigger =
    row.querySelector<HTMLElement>(":scope > .message-bubble") ?? row;
  const { pointerId, clientX: x, clientY: y } = event;
  const timer = window.setTimeout(() => {
    messageHold = undefined;
    if (activeFeed.value?.messages.has(message.messageId)) {
      ignoreHoldClick = true;
      openMessageMenu(message, trigger, x, y);
    }
  }, HOLD_MS);
  messageHold = { timer, pointerId, x, y };
}

function moveMessageHold(event: PointerEvent) {
  if (messageHold?.pointerId !== event.pointerId) return;
  if (
    Math.hypot(event.clientX - messageHold.x, event.clientY - messageHold.y) >
    HOLD_MOVE_PX
  )
    cancelMessageHold();
}

function cancelMessageHold() {
  window.clearTimeout(messageHold?.timer);
  messageHold = undefined;
}

function startChatHold(event: PointerEvent, chat: Chat) {
  if (event.pointerType !== "touch") return;
  cancelChatHold();
  const trigger = event.currentTarget;
  if (!event.isPrimary || !(trigger instanceof HTMLButtonElement)) return;
  const { pointerId, clientX: x, clientY: y } = event;
  const timer = window.setTimeout(() => {
    chatHold = undefined;
    if (!trigger.isConnected) return;
    ignoreHoldClick = true;
    openChatMenu(chat, trigger, x, y, true);
  }, HOLD_MS);
  chatHold = { timer, pointerId, x, y };
}

function moveChatHold(event: PointerEvent) {
  if (chatHold?.pointerId !== event.pointerId) return;
  if (
    Math.hypot(event.clientX - chatHold.x, event.clientY - chatHold.y) >
    HOLD_MOVE_PX
  )
    cancelChatHold();
}

function cancelChatHold() {
  window.clearTimeout(chatHold?.timer);
  chatHold = undefined;
}

function onChatListScroll() {
  cancelChatHold();
  closeChatMenu();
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
  // Виртуальный список сам учитывает высоту декодированных фото.
  [
    historyViewport,
    chatFooter,
    () => (virtualHistory.value ? null : historyList.value?.list),
  ],
  ([viewport, footer, list]) => {
    historyResize.disconnect();
    chatFooterHeight.value = footer?.offsetHeight ?? 0;
    if (viewport) historyResize.observe(viewport);
    if (footer) historyResize.observe(footer);
    if (list) historyResize.observe(list);
  },
  { flush: "post" },
);

function onHistoryScroll(event: Event) {
  const viewport = event.currentTarget as HTMLElement;
  if (restoredHistory && restoredHistory === viewport.dataset.dialogId)
    updateHistoryScroll(viewport);
  cancelMessageHold();
  mentionPreview.value?.close();
  if (menuMessage.value) closeMessageMenu();
  scheduleVisibleRead();
}

let dismissedMenuOnTouch = false;
function dismissMenus(event: PointerEvent) {
  // pointerdown предшествует touchstart. Один жест закрывает только меню.
  dismissedMenuOnTouch =
    event.pointerType === "touch" &&
    !!openAttachmentMenu() &&
    !(event.target instanceof Element && event.target.closest("[popover]"));
  if (event.isPrimary) ignoreHoldClick = false;
  if (messageHold && messageHold.pointerId !== event.pointerId)
    cancelMessageHold();
  if (chatHold && chatHold.pointerId !== event.pointerId) cancelChatHold();
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (
    menuMessage.value &&
    !messageMenu.value?.element?.contains(target) &&
    !(
      event.pointerType !== "touch" &&
      (event.button === 2 || event.ctrlKey) &&
      target instanceof Element &&
      target.closest(".message-row.menu-open")
    )
  ) {
    dismissedMenuOnTouch = event.pointerType === "touch";
    closeMessageMenu();
  }
  if (
    menuChat.value &&
    !chatMenu.value?.element?.contains(target) &&
    !(
      event.pointerType !== "touch" &&
      (event.button === 2 || event.ctrlKey) &&
      target instanceof Element &&
      target.closest(".chat-item")
    )
  ) {
    closeChatMenu();
  }
}

function onHoldClick(event: MouseEvent) {
  if (!ignoreHoldClick || event.detail === 0) return;
  ignoreHoldClick = false;
  event.preventDefault();
  event.stopPropagation();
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

function pasteAttachments(event: ClipboardEvent) {
  const input = composerInput.value;
  if (
    !input ||
    !canAttach.value ||
    leavingChat.value ||
    input.closest("[inert]") ||
    document.querySelector("dialog[open]")
  )
    return;
  const target = event.target;
  if (
    target !== input &&
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select"))
  )
    return;
  prepareAttachments(pastedFiles(event));
}

function prepareAttachments(files: File[], asFiles = false) {
  const dialogId = activeId.value;
  if (!dialogId || !canAttach.value || !files.length) return;
  attachmentError.value = "";
  try {
    attachmentDraft.value = {
      dialogId,
      uploads: prepareUploads(files, "message_attachment", true),
      asFiles,
      caption: draft.value,
    };
    messaging.stopTyping();
    closeMessageMenu();
  } catch (cause) {
    if (cause instanceof Error) attachmentError.value = cause.message;
  }
}

function closeAttachments() {
  attachmentDraft.value = undefined;
  focusComposer();
}

function fileDrag(event: DragEvent) {
  return event.dataTransfer?.types.includes("Files");
}

function enterFileDrop(event: DragEvent) {
  if (fileDrag(event) && canAttach.value) fileDragDepth.value++;
}

function leaveFileDrop(event: DragEvent) {
  if (fileDrag(event))
    fileDragDepth.value = Math.max(0, fileDragDepth.value - 1);
}

function overFileDrop(event: DragEvent) {
  if (fileDrag(event) && event.dataTransfer) {
    event.preventDefault();
    event.dataTransfer.dropEffect = canAttach.value ? "copy" : "none";
  }
}

function dropAttachments(event: DragEvent) {
  if (!fileDrag(event)) return;
  event.preventDefault();
  fileDragDepth.value = 0;
  prepareAttachments(Array.from(event.dataTransfer?.files ?? []));
}

function preventFileNavigation(event: DragEvent) {
  if (fileDrag(event)) event.preventDefault();
  if (event.type === "drop") fileDragDepth.value = 0;
}

function sendAttachments(caption: string, choices: UploadChoice[]) {
  const dialogId = attachmentDraft.value?.dialogId;
  return (
    !!dialogId &&
    dialogId === activeId.value &&
    sendMessage(dialogId, caption, choices)
  );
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
  sendMessage(dialogId, text);
}

function sendMessage(dialogId: string, text: string, uploads?: UploadChoice[]) {
  const clientMessageId = uploads
    ? messaging.sendUploads(dialogId, text, uploads)
    : messaging.send(dialogId, text);
  if (!clientMessageId) return false;
  savedSearchContext.value = undefined;
  attachmentError.value = "";
  const plane = sendPlane.value;
  if (plane && !reducedMotion.matches) {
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
    if (reducedMotion.matches) return;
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
  return true;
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

function closeOwnProfile() {
  measureProfileOrigin();
  cancelAppearanceDraft();
  ownProfileOpen.value = false;
  void nextTick(() => ownProfileTrigger.value?.focus({ preventScroll: true }));
}
function measureProfileOrigin() {
  const trigger = ownProfileTrigger.value;
  const origin = trigger?.getBoundingClientRect();
  const surface = (
    trigger?.closest(".sidebar-page") ?? sidebarSurface.value
  )?.getBoundingClientRect();
  if (origin && surface) {
    const size = Math.round(Math.min(origin.width, origin.height)) || 44;
    const x = origin.left - surface.left + (origin.width - size) / 2;
    const y = origin.top - surface.top + (origin.height - size) / 2;
    const left = Math.max(0, Math.min(surface.width - size, x));
    const top = Math.max(0, Math.min(surface.height - size, y));
    const cx = left + size / 2;
    const cy = top + size / 2;
    const extent = Math.max(cx, cy, surface.width - cx, surface.height - cy);
    profileOrigin.value = {
      left,
      top,
      size,
      dx: x - left,
      dy: y - top,
      scale: size / (2 * extent),
    };
  }
}
function backFromProfile() {
  if (ownProfilePane.value) ownProfilePane.value.back();
  else closeOwnProfile();
}
function openProfile() {
  if (ownProfileOpen.value) {
    if (ownProfilePane.value) ownProfilePane.value.requestClose();
    else closeOwnProfile();
    return;
  }
  measureProfileOrigin();
  saveError.value = "";
  ownProfileOpen.value = true;
}
function closeModal() {
  modal.value = null;
  saveError.value = "";
}

function chooseAppearance(next: Theme, option: HTMLInputElement) {
  if (
    saveBusy.value ||
    shiftingAppearance.value ||
    next === selectedAppearance.value
  )
    return;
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
    !ownProfileOpen.value ||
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
    function translation(element: Element | null) {
      const transform = element ? getComputedStyle(element).transform : "none";
      return new DOMMatrixReadOnly(
        transform === "none" ? undefined : transform,
      );
    }
    const offset = translation(panel);
    const listOffset = translation(destination.closest(".chat-list"));
    const x = to.left - offset.m41 - listOffset.m41 - from.left;
    const y = to.top - offset.m42 - from.top;
    const style = getComputedStyle(workspace);
    const duration = motionMilliseconds(style, `--chat-motion-${timing}`);
    if (!duration) return;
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
  if (previous === chatId || leavingChat.value) return;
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

  // Оставляем историю на экране, пока она уезжает вслед за пальцем.
  if (!chatId && previous && isMobile.value && !reducedMotion.matches) {
    leavingChat.value = true;
    await nextTick();
    moveAvatar?.(avatarIn(chatListRow(previous)), "page");
    const slide = messengerViewport.value
      ?.querySelector(".chat-main")
      ?.getAnimations()
      .find(
        (a) =>
          "transitionProperty" in a && a.transitionProperty === "transform",
      );
    await slide?.finished.catch(() => {});
    leavingChat.value = false;
    if (navigation !== chatNavigation || previous !== activeId.value) return;
  }
  messaging.select(chatId);
  await nextTick();
  if (navigation !== chatNavigation || !isMobile.value) return;
  if (chatId) moveAvatar?.(avatarIn(chatInfoTrigger.value), "page");
  if (chatId && fromKeyboard)
    mobileBackButton.value?.focus({ preventScroll: true });
  if (!chatId && previous)
    (
      chatListRow(previous) ??
      emptyChatButton.value ??
      newChatButton.value
    )?.focus({
      preventScroll: true,
    });
  scheduleVisibleRead();
}

watch(
  [
    linkedChatId,
    () =>
      !!linkedChatId.value &&
      chats.value.some((chat) => chat.id === linkedChatId.value),
  ],
  async ([id, available]) => {
    if (!id || !available) return;
    if (activeId.value !== id) await navigateChat(id);
    if (linkedChatId.value !== id || activeId.value !== id) return;
    const query = { ...route.query };
    delete query.chat;
    await router.replace({ path: route.path, query, hash: route.hash });
  },
  { immediate: true },
);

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
  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
    event.preventDefault();
    const chat = chats.value.find((chat) => chat.id === row.dataset.dialogId);
    if (!chat) return;
    const { left, bottom } = row.getBoundingClientRect();
    openChatMenu(chat, row, left + 12, bottom - 4);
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

function openAttachmentMenu() {
  // Событие toggle (и aria-expanded) отстаёт от открытия на один цикл.
  return "showPopover" in HTMLElement.prototype
    ? messengerViewport.value?.querySelector<HTMLElement>(
        ".attachment-menu:popover-open",
      )
    : null;
}

function mobileBack() {
  if (
    leavingChat.value ||
    modalLeaving.value ||
    saveBusy.value ||
    shiftingAppearance.value
  )
    return;
  const root = messengerViewport.value;
  const dialog = root?.querySelector<HTMLDialogElement>("dialog[open]");
  if (dialog) {
    // У каждого окна своя отмена, включая запрет закрытия занятой формы.
    if (typeof dialog.requestClose === "function") dialog.requestClose();
    else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true })))
      dialog.close();
    return;
  }
  if (menuChat.value) return closeChatMenu(true);
  if (menuMessage.value) return closeMessageMenu(true);
  const popover = openAttachmentMenu();
  if (popover) return popover.hidePopover();
  if (modal.value) return closeModal();
  if (panel.value) return infoPanel.value?.back();
  if (ownProfileOpen.value) return backFromProfile();
  if (editing.value) {
    if (!editing.value.busy) stopEdit();
    return;
  }
  if (savedSearchContext.value) return void returnFromSavedSearch();
  if (activeId.value) return void navigateChat(null);
  search.value = "";
}

const hasMobileLayer = computed(
  () =>
    isMobile.value &&
    !!(
      (activeId.value && !leavingChat.value) ||
      modal.value ||
      search.value ||
      ownProfileOpen.value
    ),
);
useMobileBack(hasMobileLayer, mobileBack);
const swipe = backSwipe(
  () =>
    !leavingChat.value &&
    !modalLeaving.value &&
    !saveBusy.value &&
    !shiftingAppearance.value,
  () => {
    if (dismissedMenuOnTouch) openAttachmentMenu()?.hidePopover();
    else mobileBack();
  },
  (dx) => {
    const root = messengerViewport.value;
    if (!root) return;
    if (!dx) {
      root.style.removeProperty("--swipe-x");
      root.classList.remove("swiping-chat");
    } else if (
      !reducedMotion.matches &&
      !dismissedMenuOnTouch &&
      activeId.value &&
      !panel.value &&
      !modal.value &&
      !ownProfileOpen.value &&
      !editing.value &&
      !menuMessage.value &&
      !menuChat.value &&
      !savedSearchContext.value &&
      !root.querySelector("dialog[open]") &&
      !openAttachmentMenu()
    ) {
      root.classList.add("swiping-chat");
      root.style.setProperty("--swipe-x", dx + "px");
    }
  },
);

onBeforeRouteLeave((to, from) => {
  // При входе через форму в истории может остаться главная или её якорь.
  if (
    isMobile.value &&
    !screen.signal.aborted &&
    (sessionLoading.value || user.value) &&
    router.options.history.location !== from.fullPath &&
    ["/", "/login", "/register"].includes(to.path)
  )
    return false;
});

function onEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
    return;
  // При смене кадра фокус может уйти с плеера или отключённой стрелки
  // на body. Escape должен закрыть только верхнее окно.
  if (
    openAttachmentMenu() ||
    messengerViewport.value?.querySelector("dialog[open]")
  )
    return;
  if (modalLeaving.value) {
    event.preventDefault();
    closeModal();
    return;
  }
  if (
    ownProfileOpen.value &&
    !modal.value &&
    (!panel.value ||
      (!isCompact.value &&
        event.target instanceof Node &&
        (ownProfileSlot.value?.contains(event.target) ||
          sidebarHeading.value?.contains(event.target))))
  ) {
    event.preventDefault();
    backFromProfile();
    return;
  }
  if (menuChat.value) {
    event.preventDefault();
    closeChatMenu(true);
    return;
  }
  if (
    modal.value ||
    panel.value ||
    deletion.value ||
    readers.value ||
    attachmentDraft.value ||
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
function readSidebarWidth(key = SIDEBAR_WIDTH_KEY) {
  try {
    const value = Number(localStorage.getItem(key));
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
  resizePriority.value = "left";
  preferredSidebarWidth.value = Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(maxSidebarWidth.value, Math.round(width)),
  );
}
function changePanelWidth(side: "left" | "right", width: number | null) {
  resizePriority.value = side;
  const preferred =
    side === "left" ? preferredSidebarWidth : preferredPeerWidth;
  preferred.value =
    width === null
      ? null
      : Math.max(
          SIDEBAR_MIN_WIDTH,
          Math.min(maxSidebarWidth.value, Math.round(width)),
        );
  const key = side === "left" ? SIDEBAR_WIDTH_KEY : PEER_WIDTH_KEY;
  try {
    if (preferred.value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(preferred.value));
  } catch {
    /* The in-memory preference remains available. */
  }
}
function freezePeerWidth(element: Element) {
  if (
    !isMobile.value &&
    element instanceof HTMLElement &&
    !element.style.inlineSize
  )
    element.style.inlineSize = element.getBoundingClientRect().width + "px";
}
function releasePeerWidth(element: Element) {
  if (element instanceof HTMLElement)
    element.style.removeProperty("inline-size");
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
    const { height, offsetTop } = viewport;
    if (height <= 0) return;
    // В Safari offsetTop иногда опережает открытие клавиатуры или отстаёт
    // при закрытии. Видимая область должна оставаться внутри экрана.
    const maxTop = document.documentElement.clientHeight - height;
    const top = Math.max(0, Math.min(offsetTop, maxTop));
    style.setProperty("--chat-viewport-height", `${height}px`);
    style.setProperty("--chat-viewport-top", `${top}px`);
  } else {
    style?.removeProperty("--chat-viewport-height");
    style?.removeProperty("--chat-viewport-top");
  }
  scheduleVisibleRead();
}

function focusMobileComposer(event: MouseEvent) {
  const field = composerInput.value;
  if (
    !isMobile.value ||
    !field ||
    event.target !== field ||
    document.activeElement === field
  )
    return;

  // iOS решает, нужно ли сдвинуть страницу, по положению поля в момент
  // фокуса. Показываем ему поле в верхней части экрана до первой отрисовки.
  const viewport = window.visualViewport;
  if (
    viewport?.scale === 1 &&
    CSS.supports("-webkit-touch-callout", "none") &&
    viewport.height >= document.documentElement.clientHeight - 1
  ) {
    field.style.translate = `0 ${-field.getBoundingClientRect().top}px`;
    requestAnimationFrame(() => field.style.removeProperty("translate"));
  }
  field.focus({ preventScroll: true });
}

let keyboardFrame: number | undefined;
function trackKeyboard(event: FocusEvent) {
  const viewport = window.visualViewport;
  if (!isMobile.value || !viewport || !isEditableField(event.target)) return;
  if (keyboardFrame !== undefined) cancelAnimationFrame(keyboardFrame);

  // Safari может прислать resize/scroll только в конце анимации клавиатуры.
  const until = performance.now() + KEYBOARD_TRANSITION_MS;
  let height: number;
  let top: number;
  const sample = (time: number) => {
    if (viewport.height !== height || viewport.offsetTop !== top) {
      height = viewport.height;
      top = viewport.offsetTop;
      updateVisibleViewport();
    }
    keyboardFrame = time < until ? requestAnimationFrame(sample) : undefined;
  };
  keyboardFrame = requestAnimationFrame(sample);
}

watch(messengerViewport, updateVisibleViewport, { flush: "post" });
onMounted(() => {
  window.addEventListener("keydown", onEscape);
  window.addEventListener("pointerdown", dismissMenus, true);
  window.addEventListener("click", onHoldClick, true);
  window.addEventListener("resize", updateLayout);
  compactLayout.addEventListener("change", updateLayout);
  mobileLayout.addEventListener("change", updateLayout);
  window.addEventListener("paste", pasteAttachments, { signal: screen.signal });
  window.addEventListener("dragover", preventFileNavigation, {
    signal: screen.signal,
  });
  window.addEventListener("drop", preventFileNavigation, {
    signal: screen.signal,
  });
  document.addEventListener("visibilitychange", scheduleVisibleRead);
  document.addEventListener("selectionchange", clearMobileSelection, {
    signal: screen.signal,
  });
  window.visualViewport?.addEventListener("resize", updateVisibleViewport);
  window.visualViewport?.addEventListener("scroll", updateVisibleViewport);
});
onUnmounted(() => {
  chatNavigation++;
  shareRequest?.abort();
  window.clearTimeout(peerMotionTimer);
  cancelAvatarTransition?.();
  viewTransition?.skipTransition();
  window.removeEventListener("keydown", onEscape);
  window.removeEventListener("pointerdown", dismissMenus, true);
  window.removeEventListener("click", onHoldClick, true);
  window.removeEventListener("resize", updateLayout);
  compactLayout.removeEventListener("change", updateLayout);
  mobileLayout.removeEventListener("change", updateLayout);
  document.removeEventListener("visibilitychange", scheduleVisibleRead);
  window.visualViewport?.removeEventListener("resize", updateVisibleViewport);
  window.visualViewport?.removeEventListener("scroll", updateVisibleViewport);
  if (keyboardFrame !== undefined) cancelAnimationFrame(keyboardFrame);
  if (readFrame !== undefined) window.cancelAnimationFrame(readFrame);
  historyResize.disconnect();
  screen.abort();
  cancelMessageHold();
  cancelChatHold();
  messaging.stop();
});
async function openDirectChat(peerId: string) {
  if (liveOpenBusy.value || openRetryAt.value > Date.now()) return false;
  liveOpenBusy.value = true;
  liveOpenError.value = "";
  try {
    if (!(await messaging.openDirect(peerId))) return false;
    closeModal();
    return true;
  } catch (cause) {
    liveOpenError.value = messagesError(cause);
    openRetryAt.value = cause instanceof ApiError ? cause.retryAt : 0;
    return false;
  } finally {
    liveOpenBusy.value = false;
  }
}
async function openLive(peerId: string) {
  await openDirectChat(peerId);
}
async function openMentionProfile(profile: PublicProfile) {
  if (profile.user_id === user.value?.id) {
    showChatNotice("это твой профиль.");
    return;
  }
  messaging.rememberProfile(profile);
  if (await openDirectChat(profile.user_id)) {
    mentionPreview.value?.close();
    return;
  }
  if (liveOpenError.value) showChatNotice(liveOpenError.value);
}
async function openMention(username: string) {
  try {
    await openMentionProfile(await mentionProfiles.find(username));
  } catch (cause) {
    // Ошибку поиска показывает карточка упоминания.
    messaging.authFailure(cause);
  }
}
function handleMention(event: MouseEvent | FocusEvent, username: string) {
  if (mentionPreview.value?.handle(event, username)) void openMention(username);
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
async function signOut() {
  if (logoutBusy.value) return;
  logoutBusy.value = true;
  saveError.value = "";
  try {
    await logout();
    messaging.clearDrafts();
    messaging.stop(true);
    screen.abort();
    await router.push("/");
  } catch (cause) {
    if (!messaging.authFailure(cause)) saveError.value = humanError(cause);
  } finally {
    logoutBusy.value = false;
  }
}
function retry() {
  window.location.reload();
}
</script>

<template>
  <div v-if="sessionError" class="session-state" :data-theme="theme">
    <img src="/art/fox-front.webp" alt="белоснежный лис ждёт" />
    <p>{{ sessionError }}</p>
    <button
      tabindex="-1"
      data-ui-button="secondary"
      class="pill-button chat-glass"
      @click="retry"
    >
      повторить
    </button>
  </div>
  <main
    v-else
    ref="messengerViewport"
    v-on="swipe"
    :class="[
      'messenger',
      {
        'has-chat': activeId && !leavingChat,
        'leaving-chat': leavingChat,
        'has-info': panel,
        'is-peer-moving': peerMoving,
        'has-own-profile': ownProfileOpen,
        'resizing-panels': resizingPanels,
        'has-empty-list': !chats.length && !loadingList,
        'is-appearance-transition': shiftingAppearance,
      },
    ]"
    :data-theme="theme"
    :data-wallpaper="
      wallpaperDraft ?? profileSettings?.chat_background ?? 'auto'
    "
    :style="{
      '--chat-rail-width': railWidth + 'px',
      '--chat-sidebar-width': sidebarWidth + 'px',
      '--chat-info-width': peerWidth + 'px',
    }"
    @contextmenu="preventMobileBrowserAction"
    @copy="preventMobileBrowserAction"
    @focusin="trackKeyboard"
    @focusout="trackKeyboard"
  >
    <nav class="app-rail chat-glass" aria-label="разделы" :inert="modalActive">
      <RouterLink
        tabindex="-1"
        class="rail-brand"
        to="/"
        aria-label="на главную"
        ><img src="/art/fox-mark.webp" alt=""
      /></RouterLink>
      <span class="rail-space" />
      <Teleport defer to="#sidebar-profile" :disabled="!isMobile">
        <button
          tabindex="-1"
          class="rail-avatar"
          ref="ownProfileTrigger"
          aria-label="открыть свой профиль"
          :aria-expanded="ownProfileOpen"
          :disabled="sessionLoading"
          @click="openProfile"
        >
          <span
            v-if="profileLoading"
            class="ui-skeleton avatar-skeleton"
            aria-hidden="true"
          />
          <ChatAvatar
            v-else
            :name="profileName(profile)"
            :identity="user?.id ?? ''"
            :profile-avatar-key="profile?.avatar_key"
            :read-profile-avatar="messaging.profileAvatarBlob"
          />
        </button>
      </Teleport>
    </nav>
    <aside
      class="chat-sidebar chat-glass"
      ref="sidebarSurface"
      :inert="
        modalActive ||
        (isMobile && !!activeId && !ownProfileOpen) ||
        (isCompact && !!panel)
      "
    >
      <div class="sidebar-page" :inert="ownProfileOpen">
        <div class="sidebar-header">
          <div class="sidebar-title sidebar-title-space" aria-hidden="true" />
          <label
            v-if="chats.length || loadingList"
            class="chat-search"
            data-ui-field="search"
          >
            <Search :size="18" aria-hidden="true" />
            <span class="sr-only">поиск по чатам</span>
            <input
              v-model="search"
              :disabled="loadingList"
              placeholder="поиск по чатам"
            />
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
          <p v-if="shareError" class="form-error" role="alert">
            {{ shareError
            }}<button
              v-if="
                shareError !== 'ссылка больше не действует' &&
                shareError !== 'это твоя ссылка'
              "
              type="button"
              data-ui-button="secondary"
              @click="openSharedLink"
            >
              повторить
            </button>
          </p>
        </div>
        <div
          ref="chatList"
          class="chat-list"
          :aria-busy="loadingList"
          @touchstart.passive="startListTouch"
          @touchmove="containListTouch"
          @keydown="onChatListKey"
          @scroll.passive="onChatListScroll"
        >
          <LoadingRows
            v-if="loadingList"
            label="загружаем чаты"
            :count="10"
            class="list-skeleton"
          />
          <div v-else-if="!chats.length" class="chat-list-state">
            <div class="chat-state-card">
              <p
                v-if="chatListProblem"
                class="chat-list-progress"
                role="status"
              >
                <LoaderCircle :size="16" aria-hidden="true" />{{ chatProgress }}
              </p>
              <h2 v-else>чатов пока нет</h2>
              <button
                tabindex="-1"
                data-ui-button="primary"
                v-if="!chatListProblem"
                ref="emptyChatButton"
                type="button"
                class="chat-action chat-state-primary"
                aria-haspopup="dialog"
                @click="modal = 'find'"
              >
                новый чат
              </button>
            </div>
          </div>
          <div
            v-else-if="showChatProgress"
            class="chat-update-note chat-list-progress"
            role="status"
          >
            <LoaderCircle :size="15" aria-hidden="true" />{{ chatProgress }}
          </div>
          <TransitionGroup
            :move-class="
              !search.trim() && (!isMobile || !activeId)
                ? 'chat-item-move'
                : undefined
            "
          >
            <button
              v-for="chat in filtered"
              :key="chat.id"
              :data-dialog-id="chat.id"
              :class="['chat-item', { active: activeId === chat.id }]"
              tabindex="-1"
              :aria-current="activeId === chat.id ? 'true' : undefined"
              :aria-busy="chat.namePending || undefined"
              :aria-keyshortcuts="
                !isMobile ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined
              "
              @click="selectChat(chat.id, $event)"
              @pointerdown.capture.passive="startChatHold($event, chat)"
              @pointermove.passive="moveChatHold"
              @pointerup.passive="cancelChatHold"
              @pointercancel.passive="cancelChatHold"
              @pointerleave.passive="cancelChatHold"
              @contextmenu="showChatContextMenu($event, chat)"
            >
              <span
                v-if="chat.namePending"
                class="ui-skeleton avatar-skeleton"
                aria-hidden="true"
              />
              <ChatAvatar
                v-else
                :name="chat.name"
                :identity="chat.personId ?? chat.id"
                :kind="
                  chat.kind === 'GROUP'
                    ? 'group'
                    : chat.kind === 'SAVED'
                      ? 'saved'
                      : undefined
                "
                :profile-avatar-key="chat.person?.avatar_key"
                :profile-user-id="chat.personId"
                :read-profile-avatar="messaging.profileAvatarBlob"
                :avatar-object-id="chat.avatarObjectId"
                :read-group-avatar="messaging.avatarBlob"
                :online="!!chat.personId && onlinePeers.has(chat.personId)"
              />
              <span
                v-if="chat.personId && onlinePeers.has(chat.personId)"
                class="sr-only"
                >в сети</span
              >
              <span class="chat-item-copy"
                ><span class="chat-item-top"
                  ><strong>
                    <UsersRound
                      v-if="chat.kind === 'GROUP' && !chat.namePending"
                      class="chat-group-icon"
                      :size="15"
                      role="img"
                      aria-label="группа"
                    />
                    <span
                      v-if="chat.namePending"
                      class="ui-skeleton name-skeleton"
                      aria-hidden="true"
                    ></span>
                    <ProfileName
                      v-else
                      :name="chat.name"
                      :verified="chat.person?.is_verified"
                    /> </strong
                  ><small v-if="chat.time">{{ chat.time }}</small></span
                ><span
                  v-if="
                    (chat.kind === 'DIRECT' && typingUsers.has(chat.id)) ||
                    chat.preview ||
                    chat.newCount
                  "
                  class="chat-item-bottom"
                >
                  <span
                    v-if="chat.kind === 'DIRECT' && typingUsers.has(chat.id)"
                    class="chat-item-preview typing-list-label"
                    >пишет<span class="typing-list-dots" aria-hidden="true"
                      >...</span
                    ></span
                  >
                  <template v-else>
                    <span
                      v-if="chat.previewImages.length"
                      class="chat-item-media"
                      aria-hidden="true"
                    >
                      <img
                        v-for="item in chat.previewImages"
                        :key="item.id"
                        :src="item.url"
                        alt=""
                        decoding="async"
                        loading="lazy"
                        draggable="false"
                      />
                    </span>
                    <span class="chat-item-preview">{{ chat.preview }}</span>
                  </template>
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
      </div>
    </aside>
    <Transition
      name="profile-entrance"
      @before-leave="(el) => ((el as HTMLElement).inert = true)"
    >
      <div
        v-if="ownProfileOpen && user"
        ref="ownProfileSlot"
        class="profile-slot"
        :inert="modalActive || (isCompact && !!panel)"
        :style="{
          '--profile-origin-left': profileOrigin.left + 'px',
          '--profile-origin-top': profileOrigin.top + 'px',
          '--profile-origin-size': profileOrigin.size + 'px',
          '--profile-origin-dx': profileOrigin.dx + 'px',
          '--profile-origin-dy': profileOrigin.dy + 'px',
          '--profile-origin-scale': profileOrigin.scale,
        }"
      >
        <div v-if="!profile" class="profile-pane" aria-label="мой профиль">
          <div class="panel-top" aria-hidden="true" />
          <div class="page-clip">
            <div class="screen-content screen-home">
              <ProfileSkeleton v-if="profileLoading" own />
              <div v-else class="pane-section menu">
                <p class="form-error" role="alert">{{ profileProblem }}</p>
                <button
                  type="button"
                  class="chat-action"
                  data-ui-button="secondary"
                  @click="loadOwnProfile"
                >
                  повторить
                </button>
              </div>
            </div>
          </div>
        </div>
        <ProfilePane
          v-else
          ref="ownProfilePane"
          :heading="sidebarHeading"
          :profile="profile"
          :self-presence="selfPresence"
          :presence-pending="connecting"
          :user="user"
          :initial-settings="profileSettings"
          :read-avatar="messaging.profileAvatarBlob"
          :read-banner="messaging.profileBannerBlob"
          :selected-theme="selectedAppearance"
          :shifting-theme="shiftingAppearance"
          :logout-error="saveError"
          :logging-out="logoutBusy"
          @close="closeOwnProfile"
          @updated="updateProfile"
          @settings="applyProfileSettings"
          @theme="chooseAppearance"
          @wallpaper="wallpaperDraft = $event"
          @cancel-theme="cancelAppearanceDraft"
          @logout="signOut"
          @notice="pushToast"
        />
      </div>
    </Transition>
    <div
      ref="sidebarHeading"
      class="sidebar-heading"
      :data-page="headingPage"
      :inert="
        modalActive ||
        (isCompact && !!panel) ||
        (isMobile && !!activeId && !ownProfileOpen)
      "
    >
      <header class="panel-top sidebar-title">
        <div
          class="heading-back fold-control"
          :class="{ 'is-folded': !ownProfileOpen }"
        >
          <button
            data-ui-button="icon"
            class="round"
            type="button"
            aria-label="назад"
            :inert="!ownProfileOpen"
            :disabled="saveBusy"
            @click="backFromProfile"
          >
            <ArrowLeft />
          </button>
        </div>
        <FlipTitle
          :page="headingPage"
          :labels="profileTitles"
          :direction="headingDirection"
          :visible="true"
        />
        <div class="heading-controls">
          <div
            class="fold-control fold-control-end heading-action-slot"
            :class="{ 'is-folded': headingActionFolded }"
          >
            <button
              ref="newChatButton"
              :tabindex="ownProfileOpen ? 0 : -1"
              :data-ui-button="ownProfileOpen ? 'icon' : 'secondary'"
              :class="[
                'new-chat compose-chat heading-action',
                { 'edit-pencil': ownProfileOpen },
              ]"
              :aria-label="ownProfileOpen ? 'изменить профиль' : 'новый чат'"
              :aria-haspopup="ownProfileOpen ? undefined : 'dialog'"
              data-profile-focus="edit"
              :inert="headingActionFolded"
              :disabled="ownProfileOpen ? !profile : loadingList"
              type="button"
              @click="
                ownProfileOpen ? ownProfilePane?.enterEdit() : (modal = 'find')
              "
            >
              <span class="heading-compose"
                ><SquarePen :size="17" aria-hidden="true" /><span
                  >новый чат</span
                ></span
              >
              <Pencil class="heading-pencil" aria-hidden="true" />
            </button>
          </div>
          <span id="sidebar-profile" :inert="ownProfileOpen" />
        </div>
      </header>
    </div>
    <ResizeGrip
      v-if="!isMobile"
      :width="sidebarWidth"
      :min="SIDEBAR_MIN_WIDTH"
      :max="maxSidebarWidth"
      @width="changePanelWidth('left', $event)"
      @dragging="resizingPanels = $event"
    />
    <section
      v-show="chats.length"
      class="chat-main"
      :class="{ 'has-saved-search-context': savedSearchContext }"
      @transitionend.self="scheduleVisibleRead"
      @dragenter="enterFileDrop"
      @dragleave="leaveFileDrop"
      @dragover="overFileDrop"
      @drop="dropAttachments"
      :style="{ '--chat-footer-height': chatFooterHeight + 'px' }"
      :inert="
        modalActive ||
        leavingChat ||
        (isMobile && (!activeId || !!panel || ownProfileOpen))
      "
    >
      <template v-if="activeChat"
        ><header
          ref="conversationHeader"
          class="conversation-header chat-glass"
        >
          <button
            tabindex="-1"
            data-ui-button="icon"
            ref="mobileBackButton"
            class="mobile-back"
            aria-label="назад к чатам"
            @click="navigateChat(null)"
          >
            <ArrowLeft :size="22" />
          </button>
          <div class="chat-heading">
            <button
              v-if="activeChat.kind === 'DIRECT'"
              ref="headerPortrait"
              class="header-portrait"
              type="button"
              aria-label="открыть фото или профиль собеседника"
              @click="openHeaderPhoto"
            >
              <ChatAvatar
                :name="activeChat.name"
                :identity="activeChat.personId ?? activeChat.id"
                :profile-avatar-key="activeChat.person?.avatar_key"
                :profile-user-id="activeChat.personId"
                :read-profile-avatar="messaging.profileAvatarBlob"
              />
            </button>
            <component
              tabindex="-1"
              :is="activeDialog ? 'button' : 'div'"
              ref="chatInfoTrigger"
              class="chat-summary"
              :aria-expanded="activeDialog ? !!panel : undefined"
              @click="openHeaderInfo"
            >
              <span
                v-if="activeChat.kind !== 'DIRECT' && activeChat.namePending"
                class="ui-skeleton avatar-skeleton"
                aria-hidden="true"
              />
              <ChatAvatar
                v-else-if="activeChat.kind !== 'DIRECT'"
                :name="activeChat.name"
                :identity="activeChat.personId ?? activeChat.id"
                :kind="
                  activeChat.group
                    ? 'group'
                    : activeChat.kind === 'SAVED'
                      ? 'saved'
                      : undefined
                "
                :profile-avatar-key="activeChat.person?.avatar_key"
                :profile-user-id="activeChat.personId"
                :read-profile-avatar="messaging.profileAvatarBlob"
                :avatar-object-id="activeChat.avatarObjectId"
                :read-group-avatar="messaging.avatarBlob"
              />
              <span class="summary-copy"
                ><strong
                  ><span
                    v-if="activeChat.namePending"
                    class="ui-skeleton name-skeleton"
                    aria-hidden="true" />
                  <ProfileName
                    v-else
                    :name="activeChat.name"
                    :verified="activeChat.person?.is_verified" /></strong
                ><small
                  v-if="activeChat.kind === 'DIRECT' || activeChat.subtitle"
                  role="status"
                  :aria-busy="
                    activeChat.kind === 'DIRECT' &&
                    !directPresence &&
                    presencePending
                  "
                  ><PresenceLabel
                    v-if="activeChat.kind === 'DIRECT'"
                    :key="activeChat.personId"
                    :activity="directPresence"
                    :pending="presencePending"
                    :now="presenceClock"
                  />
                  <template v-else>{{ activeChat.subtitle }}</template></small
                ></span
              >
            </component>
          </div>
          <button
            tabindex="-1"
            data-ui-button="icon"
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
            tabindex="-1"
            data-ui-button="secondary"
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
          @touchstart.passive="startListTouch"
          @touchmove="containListTouch"
          @scroll.passive="onHistoryScroll"
        >
          <template v-if="activeFeed">
            <div
              v-if="activeFeed.busy && !activeFeed.loaded && !messages.length"
              class="history-skeleton"
              role="status"
            >
              <span class="sr-only">загружаем историю…</span>
              <span
                v-for="i in 5"
                :key="i"
                class="ui-skeleton"
                aria-hidden="true"
              />
            </div>
            <div v-if="activeFeed?.problem" class="messaging-list-error">
              <p class="form-error" role="alert">
                {{ activeFeed.problem.text }}
              </p>
              <button
                tabindex="-1"
                data-ui-button="secondary"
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
            tabindex="-1"
            data-ui-button="secondary"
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
                    'menu-open': menuMessage?.messageId === message.id,
                    'saved-search-match':
                      savedSearchContext?.messageId === message.id,
                  },
                ]"
                :data-history-message="message.id"
                :data-confirmed="message.confirmed ? '' : undefined"
                :data-incoming="
                  message.confirmed && !message.mine ? '' : undefined
                "
                @pointerdown.capture.passive="
                  startMessageHold($event, message.confirmed)
                "
                @pointermove.passive="moveMessageHold"
                @pointerup.passive="cancelMessageHold"
                @pointercancel.passive="cancelMessageHold"
                @pointerleave.passive="cancelMessageHold"
                @contextmenu.capture="preventMobileBrowserAction"
                @contextmenu="showContextMenu($event, message.confirmed)"
              >
                <button
                  tabindex="-1"
                  v-if="activeChat.group && message.senderId && !message.mine"
                  class="sender-avatar"
                  :class="{ 'sender-avatar-continued': !endsRun }"
                  :aria-label="'профиль: ' + participantName(message.senderId)"
                  @click="openInfo($event, message.senderId)"
                >
                  <ChatAvatar
                    :name="participantName(message.senderId)"
                    :identity="message.senderId"
                    :profile-avatar-key="
                      messaging.profiles.get(message.senderId)?.avatar_key
                    "
                    :read-profile-avatar="messaging.profileAvatarBlob"
                  />
                </button>
                <div
                  class="message-bubble"
                  :class="{
                    'album-bubble':
                      message.groups?.length === 1 && message.groups[0].photos,
                    'album-caption':
                      !!message.text &&
                      message.groups?.length === 1 &&
                      message.groups[0].photos,
                  }"
                  tabindex="-1"
                  :aria-haspopup="
                    hasMessageActions(message.confirmed) ? 'menu' : undefined
                  "
                  @keydown="showKeyboardMenu($event, message.confirmed)"
                >
                  <span
                    v-if="activeChat.group && message.senderId && !message.mine"
                    class="message-author"
                    :class="{ 'sr-only': !startsRun }"
                  >
                    {{ participantName(message.senderId) }}
                  </span>
                  <div
                    v-if="message.confirmed && message.groups?.length"
                    class="message-attachments"
                  >
                    <template
                      v-for="group in message.groups"
                      :key="group.objectId"
                    >
                      <PhotoAlbum
                        v-if="group.photos"
                        :photos="group.photos"
                        :dialog-id="activeChat.id"
                        :message-id="message.confirmed.messageId"
                        :read="messaging.attachmentBlob"
                      />
                      <MessageAttachment
                        v-else
                        :dialog-id="activeChat.id"
                        :message-id="message.confirmed.messageId"
                        :object-id="group.objectId"
                        :attachment="group.attachment"
                        :read="messaging.attachmentBlob"
                      />
                    </template>
                  </div>
                  <div
                    v-else-if="message.pending?.upload"
                    class="message-attachments"
                  >
                    <UploadProgress
                      :batch="message.pending.upload"
                      :stopped="!!message.pending.problem"
                      @cancel="
                        messaging.cancelUpload(activeChat.id, message.id)
                      "
                    />
                  </div>
                  <p
                    v-else-if="message.pending?.attachments.length"
                    class="pending-attachments"
                  >
                    {{ attachmentSummary(message.pending.attachments) }}
                  </p>
                  <div class="message-body">
                    <MessageText
                      v-if="
                        message.text &&
                        /@|https?:\/\/|www\./i.test(message.text)
                      "
                      :text="message.text"
                      :message="message.confirmed"
                      :preview="messaging.linkPreview"
                      @mention="handleMention"
                    />
                    <span v-else-if="message.text" class="message-text">{{
                      message.text
                    }}</span>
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
                          !message.groups?.some((group) => group.photos) &&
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
                        tabindex="-1"
                        data-ui-button="secondary"
                        v-if="message.pending.status === 'retry'"
                        class="chat-action send-action"
                        :disabled="
                          !!retryDelay(message.pending.problem?.retryAt)
                        "
                        @click="messaging.retrySend(activeChat.id, message.id)"
                      >
                        {{
                          retryDelay(message.pending.problem?.retryAt)
                            ? `повторить через ${retryDelay(message.pending.problem?.retryAt)} с`
                            : message.pending.upload?.fallback !== undefined
                              ? "отправить как файл"
                              : message.pending.upload
                                ? "повторить загрузку"
                                : "повторить отправку"
                        }}
                      </button>
                      <button
                        tabindex="-1"
                        data-ui-button="secondary"
                        v-if="
                          message.pending.status === 'failed' &&
                          !message.pending.upload
                        "
                        class="chat-action send-action"
                        :disabled="!!message.text && !!draft.trim()"
                        @click="
                          messaging.editFailedSend(activeChat.id, message.id)
                        "
                      >
                        {{
                          message.pending.attachments.length
                            ? message.text
                              ? "вернуть подпись"
                              : "убрать"
                            : "исправить текст"
                        }}
                      </button>
                    </template>
                  </div>
                </div>
              </div>
            </template>
          </ConversationHistoryList>
          <TypingBubble
            :active="peerTyping"
            :authors="typingAuthors"
            :read-profile-avatar="messaging.profileAvatarBlob"
          />
        </div>
        <div ref="chatFooter" class="chat-footer">
          <div
            v-if="!savedSearchContext && (showScrollEnd || newIncoming.size)"
            class="history-end-control"
          >
            <button
              tabindex="-1"
              data-ui-button="icon"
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
            class="composer-error ui-field-error"
            id="composer-length-error"
            role="alert"
          >
            в сообщении может быть до {{ MAX_MESSAGE_LENGTH }} символов.
          </p>
          <p
            v-if="attachmentError && !editing"
            class="composer-error ui-field-error"
            role="alert"
          >
            {{ attachmentError }}
          </p>
          <form
            v-if="activeFeed"
            class="composer chat-glass"
            data-ui-field="composer"
            :class="{ 'composer-editing': editing }"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            writingsuggestions="false"
            @mousedown="focusMobileComposer"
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
                  tabindex="-1"
                  data-ui-button="icon"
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
            </template>
            <template v-else>
              <AttachmentPicker @select="prepareAttachments" />
              <label class="sr-only" for="message-input">сообщение</label>
            </template>
            <textarea
              id="message-input"
              ref="composerInput"
              v-model="composerText"
              autocomplete="off"
              :rows="editing ? 3 : 1"
              :placeholder="editing ? undefined : 'написать сообщение…'"
              :readonly="editing?.busy"
              :aria-invalid="messageTooLong"
              :aria-describedby="
                [
                  editing?.conflict && 'edit-conflict',
                  messageTooLong && 'composer-length-error',
                ]
                  .filter(Boolean)
                  .join(' ') || undefined
              "
              @blur="messaging.stopTyping"
              @keydown.enter="submitOnEnter"
            />
            <button
              tabindex="-1"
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
              class="edit-error ui-field-error"
              id="composer-length-error"
              role="alert"
            >
              в сообщении может быть до {{ MAX_MESSAGE_LENGTH }} символов.
            </p>
          </form>
        </div>
        <div
          v-if="fileDragDepth && canAttach"
          class="attachment-drop chat-glass"
          role="status"
        >
          <div>
            <FileUp :size="36" aria-hidden="true" />
            <strong>перетащи файлы сюда</strong>
          </div>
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
    <MentionPreview
      v-if="activeId && !leavingChat"
      :key="activeId"
      ref="mentionPreview"
      :find="mentionProfiles.find"
      :auth-failure="messaging.authFailure"
      :read-profile-avatar="messaging.profileAvatarBlob"
      @open="openMentionProfile"
    />
    <UploadConfirmation
      v-if="attachmentDraft"
      :uploads="attachmentDraft.uploads"
      :as-files="attachmentDraft.asFiles"
      :initial-caption="attachmentDraft.caption"
      :enqueue="sendAttachments"
      :auth-failure="messaging.authFailure"
      @close="closeAttachments"
    />
    <ActionMenu
      id="message-actions"
      ref="messageMenu"
      class="message-actions"
      popover="manual"
      label="действия с сообщением"
      :items="messageMenuItems"
      @contextmenu.prevent="closeMessageMenu(true)"
      @toggle="!messageMenu?.isOpen() && (menuMessage = undefined)"
      @dismiss="closeMessageMenu(true)"
    >
      <p v-if="copyError" class="form-error" role="alert">
        не удалось скопировать текст.
      </p>
    </ActionMenu>
    <ActionMenu
      id="chat-actions"
      ref="chatMenu"
      class="chat-actions"
      popover="manual"
      label="действия с чатом"
      :items="chatMenuItems"
      @contextmenu.prevent="closeChatMenu(true)"
      @toggle="!chatMenu?.isOpen() && (menuChat = undefined)"
      @dismiss="closeChatMenu(true)"
    />
    <ToastStack :items="toasts" @dismiss="removeToast" />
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
              :profile-avatar-key="
                messaging.profiles.get(reader.readerId)?.avatar_key
              "
              :read-profile-avatar="messaging.profileAvatarBlob"
            />
            <span>{{ participantName(reader.readerId) }}</span>
          </li>
        </ul>
        <ContentSkeleton
          v-if="readers.busy"
          kind="readers"
          label="загружаем читателей"
          :count="readers.items.size ? 1 : 2"
        />
        <p v-else-if="readers.problem" class="form-error" role="alert">
          {{ readers.problem }}
        </p>
        <p v-else-if="!readers.items.size && !readers.cursor">
          пока никто не прочитал.
        </p>
        <div class="confirmation-actions">
          <button
            tabindex="-1"
            data-ui-button="secondary"
            v-if="readers.cursor || readers.problem"
            class="chat-action"
            type="button"
            :disabled="readers.busy"
            @click="loadReaders"
          >
            {{ readers.problem ? "повторить" : "показать ещё" }}
          </button>
          <button
            tabindex="-1"
            data-ui-button="secondary"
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
          tabindex="-1"
          data-ui-button="secondary"
          type="button"
          class="chat-action"
          autofocus
          :disabled="deletion?.busy"
          @click="closeDelete()"
        >
          отмена
        </button>
        <button
          tabindex="-1"
          data-ui-button="danger"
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
      <Transition
        :name="isMobile ? 'chat-info' : 'chat-info-desktop'"
        @before-leave="freezePeerWidth"
        @after-leave="releasePeerWidth"
        @leave-cancelled="releasePeerWidth"
      >
        <div
          v-if="panel && activeDialog && user"
          ref="chatInfoSheet"
          class="chat-info-sheet"
        >
          <ResizeGrip
            v-if="!isMobile"
            right
            :width="peerWidth"
            :min="SIDEBAR_MIN_WIDTH"
            :max="maxSidebarWidth"
            @width="changePanelWidth('right', $event)"
            @dragging="resizingPanels = $event"
          />
          <ChatInfoPanel
            ref="infoPanel"
            :key="activeDialog.dialogId + '/' + (panel.personId ?? '')"
            :dialog="activeDialog"
            :person-id="panel.personId"
            :self-id="user.id"
            :own-profile="profile"
            :messaging="messaging"
            :find="findProfile"
            :read="getPublicProfile"
            :open-chat="openLive"
            :opening="liveOpenBusy"
            :open-error="liveOpenError"
            @close="closeInfo"
            @notice="pushToast"
          />
        </div>
      </Transition>
    </div>
    <MediaViewer
      v-if="headerViewer"
      kind="фото"
      label="фото собеседника"
      :src="headerViewer.url"
      :thumbnail="headerViewer.thumbnail"
      @closed="closeHeaderPhoto"
    />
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
      :css="!reducedMotion.matches"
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
        :read-profile-avatar="messaging.profileAvatarBlob"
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
    </Transition>
  </main>
</template>
