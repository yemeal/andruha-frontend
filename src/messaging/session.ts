import { computed, reactive, ref, shallowRef, toRaw } from "vue";
import { ApiError, type PublicProfile } from "../api";
import {
  accessLost,
  messagesError,
  messagingHttp,
  newCommandId,
  PROFILE_BATCH_SIZE,
  staleCursor,
  temporary,
  type Dialog,
  type DialogSnapshot,
  type Group,
  type GroupAction,
  type GroupProfileChange,
  type LinkPreview,
  type Message,
  type MessageAction,
  type MessageSnapshot,
  type ReceiptKind,
  type ReceiptWatermark,
  type SendRequest,
  type SharedItem,
  type SharedKind,
  type SyncEntry,
} from "./http";
import { createRealtime } from "./realtime";
import { createTyping } from "./typing";
import {
  createBrowserCache,
  type BrowserCache,
  type CachedHistory,
} from "./browserCache";
import { createMediaCache } from "./mediaCache";
import { createProfileMediaCache, PROFILE_PREFIX } from "./profileAvatars";
import {
  fetchMedia,
  MediaUploadError,
  type Attachment,
  type AttachmentSource,
  type MediaVariant,
} from "./media";
import { createMediaDownloads } from "./mediaDownloads";
import {
  uploadAttachments,
  uploadBatch,
  type UploadBatch,
  type UploadChoice,
} from "./uploads";
import {
  createListPresence,
  createPresence,
  MAX_VISIBLE_MEMBERS,
  type PresenceActivity,
} from "./presence";

const RECEIPT_RETRY_DELAY = 5000;
const INITIAL_RETRY_DELAY = 1000;
const MAX_RETRY_DELAY = 30000;
const LIST_REFRESH_INTERVAL = 30000;
const RECEIPT_BATCH_DELAY = 150;
const SEND_RESULT_TIMEOUT = 25000;
const MAX_CACHED_DIALOGS = 30;
const MAX_CACHED_MESSAGES = 10000;
const RECEIPT_PRECEDENCE = { SENT: 0, DELIVERED: 1, READ: 2 };

type PendingReceipts = Partial<Record<ReceiptKind, Message>> & {
  retryAt: number;
};

type Problem = { text: string; retryAt: number };
type Attempt = { status: "sending" | "retry" | "failed"; problem?: Problem };
export type PendingMessage = Omit<Attempt, "status"> & {
  status: Attempt["status"] | "queued";
  request: SendRequest;
  attachments: readonly Attachment[];
  upload?: UploadBatch;
  files?: Blob[];
  createdAt: string;
};
export type ReceiptStatus = "sent" | "delivered" | "read";
export type GroupOperation = Attempt & { action: GroupAction; key: string };
type Feed = {
  used: number;
  readVersion: number;
  messages: Map<string, Message>;
  historyStatuses: Map<string, NonNullable<Message["deliveryStatus"]>>;
  refreshStatuses: boolean;
  pending: Map<string, PendingMessage>;
  loaded: boolean;
  busy: boolean;
  problem: Problem | null;
  retryCursor: string | null;
};

function emptyFeed(): Feed {
  return {
    used: Date.now(),
    readVersion: 0,
    messages: new Map(),
    historyStatuses: new Map(),
    refreshStatuses: false,
    pending: new Map(),
    loaded: false,
    busy: false,
    problem: null,
    retryCursor: null,
  };
}

function problem(cause: unknown): Problem {
  return {
    text: messagesError(cause),
    retryAt: cause instanceof ApiError ? cause.retryAt : 0,
  };
}

function canRetry(error?: Problem | null) {
  return !error || error.retryAt <= Date.now();
}

function withPreview(
  dialog: Dialog,
  position: number,
  message: Message | null,
): Dialog {
  const previous = dialog.lastMessage;
  const newer =
    message &&
    (!previous ||
      message.position > previous.position ||
      (message.messageId === previous.messageId &&
        message.version > previous.version));
  return {
    ...dialog,
    lastPosition: Math.max(position, dialog.lastPosition),
    lastMessage: newer ? message : previous,
  };
}

export function createMessagingSession(sessionExpired: () => void) {
  const controller = new AbortController();
  const profileMedia = createProfileMediaCache(
    controller.signal,
    () => ownerId,
    () => storage,
  );
  const http = messagingHttp(controller.signal);
  const downloadMedia = createMediaDownloads(http);
  const activeId = ref<string | null>(null);
  const cards = reactive(new Map<string, Dialog>());
  const order = ref<string[]>([]);
  const groups = reactive(new Map<string, Group>());
  const feeds = reactive(new Map<string, Feed>());
  const receipts = reactive(new Map<string, Map<string, ReceiptWatermark>>());
  const pendingReceipts = new Map<string, PendingReceipts>();
  const submittedReceipts = new Map<string, Record<ReceiptKind, number>>();
  const sendTimers = new Map<string, number>();
  const deleted = new Map<
    string,
    Map<string, Extract<MessageSnapshot, { isDeleted: true }>>
  >();
  const profiles = reactive(new Map<string, PublicProfile>());
  const drafts = reactive(new Map<string, string>());
  const newByDialog = reactive(new Map<string, Map<string, number>>());
  const incomingMessages = shallowRef<ReadonlyMap<string, string>>(new Map());
  let caughtUp = false;
  const visibleThrough = new Map<string, number>();
  const groupOperations = reactive(new Map<string, GroupOperation>());
  const pendingProfiles = new Map<string, { body: string; key: string }>();
  const listLoading = ref(false);
  const listProblem = ref<Problem | null>(null);
  const syncProblem = ref<Problem | null>(null);
  const connecting = ref(true);
  const syncing = ref(false);
  const accessNotice = ref("");
  const events = new Set<string>();
  const revoked = new Set<string>();
  const sharedChanges = new Set<(message: MessageSnapshot) => void>();
  const sharedSources = new WeakMap<SharedItem, string>();
  const previews = new Map<string, { data: LinkPreview; expires: number }>();
  function clearPreviews(id: string, messageId?: string) {
    const prefix = messageId ? id + "/" + messageId + "/" : id + "/";
    for (const key of previews.keys())
      if (key.startsWith(prefix)) previews.delete(key);
  }
  async function linkPreview(
    id: string,
    messageId: string,
    version: number,
    ordinal: number,
    signal: AbortSignal,
  ) {
    const key = [id, messageId, version, ordinal].join("/");
    const cached = previews.get(key);
    if (cached && cached.expires > Date.now()) return cached.data;
    const result = await http.linkPreview(
      id,
      messageId,
      version,
      ordinal,
      AbortSignal.any([signal, controller.signal]),
    );
    signal.throwIfAborted();
    if (
      live() &&
      cards.has(id) &&
      feeds.get(id)?.messages.get(messageId)?.version === version
    ) {
      if (previews.size >= 40) previews.delete(previews.keys().next().value!);
      previews.set(key, { data: result, expires: Date.now() + 15 * 60_000 });
    }
    return result;
  }
  const requestedProfiles = reactive(new Set<string>());
  const dialogList = computed(() =>
    order.value
      .map((id) => {
        const dialog = cards.get(id)!;
        const pinned = dialog.kind === "SAVED";
        const activity = Math.max(
          pinned ? 0 : Date.parse(dialog.createdAt),
          dialog.lastMessage ? Date.parse(dialog.lastMessage.sentAt) : 0,
          dialog.group?.lastMemberAddedAt
            ? Date.parse(dialog.group.lastMemberAddedAt)
            : 0,
        );
        return { dialog, activity, pinned };
      })
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) || b.activity - a.activity,
      )
      .map(({ dialog }) => dialog),
  );
  const activeFeed = computed(() =>
    activeId.value ? feeds.get(activeId.value) : undefined,
  );
  let ownerId = "";
  let storage: BrowserCache;
  let media: ReturnType<typeof createMediaCache>;
  let restoring: Promise<void> | undefined;
  let startup: Promise<void> | undefined;
  const restored = new Map<string, number | undefined>();
  const persisted = new Set<string>();
  const dirty = new Set<string>();
  let savedCursor: string | null = null;
  let saving = false;
  let accessRevision = 0;
  let listTask: Promise<void> | null = null;
  const lastProfileAttempt = new Map<string, number>();
  let cursor: string | null = null;
  let needsList = false;
  let recovery: "replay" | "snapshot" | null = null;
  let syncTask: Promise<boolean> | null = null;
  let syncRequested = false;
  let initialSync: ((success: boolean) => void) | undefined;
  let retryTimer: number | undefined;
  let retryDelay = INITIAL_RETRY_DELAY;
  const notices = new Set<string>();
  let receiptTimer: number | undefined;
  let receiptDue = 0;
  let sendingReceipts = false;
  const presenceAvailable = ref(false);
  const selfPresence = shallowRef<PresenceActivity>();
  const listPresenceAvailable = ref(false);
  let visibleDirects: readonly string[] = [];
  let groupPresence: { dialogId: string; users: string[] } | null = null;
  const realtime = createRealtime({
    ready() {
      connecting.value = false;
      selfPresence.value = { online: true, lastSeenAt: null };
      watchTyping();
      presenceAvailable.value = realtime.canWatchPresence;
      listPresenceAvailable.value = realtime.canWatchListPresence;
      watchPresence();
      watchListPresence(visibleDirects);
      if (!realtime.canSync) {
        syncProblem.value = {
          text: "шлюз не поддерживает обновления чатов.",
          retryAt: 0,
        };
        initialSync?.(false);
      } else void sync().then((success) => initialSync?.(success));
      scheduleReceipts();
    },
    disconnected() {
      caughtUp = false;
      connecting.value = true;
      if (selfPresence.value?.online)
        selfPresence.value = { online: false, lastSeenAt: Date.now() };
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
      notices.clear();
      typing.select(null);
      presenceAvailable.value = false;
      presence.select(null);
      listPresenceAvailable.value = false;
      listPresence.select(new Map());
      syncProblem.value ??= {
        text: "соединение потеряно. подключаемся…",
        retryAt: 0,
      };
      initialSync?.(false);
    },
    notice(frame) {
      if (
        frame.type === "presence.list.snapshot.v1" ||
        frame.type === "presence.list.changed.v1"
      ) {
        listPresence.receive(frame);
        return;
      }
      if (
        frame.type === "presence.snapshot.v1" ||
        frame.type === "presence.changed.v1"
      ) {
        presence.receive(frame);
        return;
      }
      if (frame.type === "typing.changed.v1") {
        const payload = frame.payload;
        const dialog = payload?.dialogId && cards.get(payload.dialogId);
        if (
          dialog &&
          (dialog.kind === "DIRECT" ||
            (dialog.kind === "GROUP" && dialog.dialogId === activeId.value)) &&
          payload?.userId &&
          payload.userId !== ownerId &&
          dialog.participantIds.includes(payload.userId)
        ) {
          typing.receive({ ...payload, userId: payload.userId });
        }
        return;
      }
      if (
        frame.type === "sync.required.v1" ||
        frame.type === "message.persisted.v1"
      ) {
        if (frame.eventId) {
          if (events.has(frame.eventId) || notices.has(frame.eventId)) return;
          notices.add(frame.eventId);
        }
        if (retryTimer === undefined) void sync();
        return;
      }
      const clientId = frame.payload?.clientMessageId;
      if (!clientId) return;
      for (const [id, feed] of feeds) {
        const entry = feed.pending.get(clientId);
        if (!entry) continue;
        if (frame.type === "message.rejected.v1") {
          applySendRejection(
            id,
            clientId,
            frame.payload?.code,
            frame.payload?.retryable,
          );
        }
        return;
      }
    },
    authFailure,
  });
  const typing = createTyping(realtime.typing);
  const presence = createPresence(realtime.presence);
  const listPresence = createListPresence(realtime.listPresence);

  function watchListPresence(ids: readonly string[]) {
    visibleDirects = ids;
    const visible = new Map<string, string>();
    if (realtime.canWatchListPresence && !document.hidden) {
      for (const id of ids.slice(0, MAX_VISIBLE_MEMBERS)) {
        const dialog = cards.get(id);
        const peer =
          dialog?.kind === "DIRECT" &&
          dialog.participantIds.find((user) => user !== ownerId);
        if (peer) visible.set(id, peer);
      }
    }
    listPresence.select(visible);
  }

  function watchTyping() {
    const id = activeId.value;
    const dialog = id ? cards.get(id) : undefined;
    const group =
      id && dialog?.kind === "GROUP" && realtime.canTypeInGroups
        ? groups.get(id)
        : undefined;
    typing.select(
      realtime.canType &&
        !document.hidden &&
        (dialog?.kind === "DIRECT" || group)
        ? id
        : null,
      realtime.canWatchTypingList && !document.hidden,
      document.hidden ? undefined : group?.version,
    );
  }

  function watchPresence() {
    const dialogId = activeId.value;
    const dialog = dialogId ? cards.get(dialogId) : undefined;
    if (!realtime.canWatchPresence || document.hidden || !dialogId || !dialog) {
      presence.select(null);
      return;
    }
    const users =
      dialog.kind === "DIRECT"
        ? dialog.participantIds.filter((id) => id !== ownerId)
        : dialog.kind === "GROUP" && groupPresence?.dialogId === dialogId
          ? groupPresence.users.filter((id) =>
              dialog.participantIds.includes(id),
            )
          : [];
    presence.select(
      users.length ? { dialogId, users, group: dialog.kind === "GROUP" } : null,
    );
  }

  function watchGroupPresence(dialogId: string, visible: string[]) {
    if (activeId.value !== dialogId) return;
    const users = [...new Set(visible)]
      .filter((id) => id !== ownerId)
      .slice(0, MAX_VISIBLE_MEMBERS);
    groupPresence = users.length ? { dialogId, users } : null;
    watchPresence();
  }

  function live() {
    return !!ownerId && !controller.signal.aborted;
  }

  async function restoreHistory() {
    const snapshot = await storage.load();
    if (!live() || !snapshot) return;
    cursor = savedCursor = snapshot.cursor;
    for (const history of snapshot.histories) {
      const { id, used, messages, statuses, groupVersion } = history;
      persisted.add(id);
      if (!(messages instanceof Map) || !(statuses instanceof Map)) {
        dirty.add(id);
        continue;
      }
      restored.set(id, groupVersion);
      // Нельзя показывать старый снимок до проверки доступа и дочитывания sync.
      feeds.set(id, {
        ...emptyFeed(),
        used,
        messages,
        historyStatuses: statuses,
      });
      if (history.deleted) deleted.set(id, history.deleted);
      if (history.receipts) receipts.set(id, history.receipts);
      if (history.submitted) submittedReceipts.set(id, history.submitted);
    }
  }

  function finishRestore(success: boolean) {
    if (!live()) return;
    for (const [id, version] of restored) {
      const feed = feeds.get(id);
      const card = cards.get(id);
      if (!feed) continue;
      const last = card?.lastMessage;
      const count = feed.messages.size + (deleted.get(id)?.size ?? 0);
      if (
        success &&
        card &&
        card.group?.version === version &&
        count >= card.lastPosition &&
        (!last ||
          (feed.messages.get(last.messageId)?.version ?? 0) >= last.version)
      ) {
        feed.loaded = true;
      } else {
        dirty.add(id);
        feed.messages.clear();
        feed.historyStatuses.clear();
        deleted.delete(id);
        receipts.delete(id);
        submittedReceipts.delete(id);
      }
    }
    restored.clear();
    initialSync = undefined;
    startup = undefined;
    saveHistory();
  }

  function saveHistory(id?: string) {
    if (id) {
      if (!feeds.get(id)?.loaded && !persisted.has(id)) return;
      dirty.add(id);
    }
    if (saving || startup || recovery || !live() || !cursor) return;
    saving = true;
    queueMicrotask(() => {
      saving = false;
      if (
        !live() ||
        !cursor ||
        recovery ||
        (!dirty.size && savedCursor === cursor)
      )
        return;
      const histories: CachedHistory[] = [];
      let remaining = MAX_CACHED_MESSAGES;
      // Поиск в избранном и прокрутка используют полную историю. Нельзя
      // выдавать частично загруженный или вытесненный чат за полный снимок.
      for (const [id, feed] of [...feeds].sort(
        (a, b) => b[1].used - a[1].used,
      )) {
        if (histories.length === MAX_CACHED_DIALOGS) break;
        const size = feed.messages.size + (deleted.get(id)?.size ?? 0);
        if (
          !feed.loaded ||
          feed.retryCursor ||
          feed.refreshStatuses ||
          feed.problem ||
          size > remaining
        )
          continue;
        remaining -= size;
        histories.push({
          id,
          used: feed.used,
          groupVersion: groups.get(id)?.version,
          messages: toRaw(feed.messages),
          statuses: toRaw(feed.historyStatuses),
          deleted: deleted.get(id),
          receipts: toRaw(receipts.get(id)),
          submitted: submittedReceipts.get(id),
        });
      }
      const next = new Set(histories.map((history) => history.id));
      for (const id of persisted) if (!next.has(id)) dirty.add(id);
      for (const id of next) if (!persisted.has(id)) dirty.add(id);
      persisted.clear();
      for (const id of next) persisted.add(id);
      savedCursor = cursor;
      void storage.save(cursor, histories, new Set(dirty));
      dirty.clear();
    });
  }

  function draftPrefix() {
    return `andruha:draft:${ownerId}:`;
  }

  function loadDrafts() {
    try {
      const prefix = draftPrefix();
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const text = localStorage.getItem(key);
        if (text) drafts.set(key.slice(prefix.length), text);
      }
    } catch {
      // The in-memory draft is still available when storage is blocked.
    }
  }

  function setDraft(id: string, text: string) {
    if (text) drafts.set(id, text);
    else drafts.delete(id);
    try {
      const key = draftPrefix() + id;
      if (text) localStorage.setItem(key, text);
      else localStorage.removeItem(key);
    } catch {
      // Storage is optional and must not interrupt typing or sending.
    }
  }

  function clearDrafts() {
    if (!ownerId) return;
    loadDrafts();
    for (const id of drafts.keys()) setDraft(id, "");
  }

  function authFailure(cause: unknown) {
    if (live() && cause instanceof ApiError && cause.status === 401) {
      stop(true);
      sessionExpired();
      return true;
    }
    return !live();
  }

  function mergeReceipt(watermark: ReceiptWatermark) {
    const { dialogId, readerId, statusVersion } = watermark;
    if (revoked.has(dialogId)) return;
    const readers = receipts.get(dialogId);
    if (!readers) receipts.set(dialogId, new Map([[readerId, watermark]]));
    else if (statusVersion > (readers.get(readerId)?.statusVersion ?? -1))
      readers.set(readerId, watermark);
    else return;
    saveHistory(dialogId);
  }

  function receiptStatus(message: Message): ReceiptStatus {
    const dialog = cards.get(message.dialogId);
    const history = feeds
      .get(message.dialogId)
      ?.historyStatuses.get(message.messageId);
    if (history === "READ") return "read";
    const watermarks = receipts.get(message.dialogId);
    let status: ReceiptStatus = history === "DELIVERED" ? "delivered" : "sent";
    if (!watermarks || dialog?.kind === "SAVED") return status;
    for (const id of dialog?.participantIds ?? []) {
      if (id === ownerId) continue;
      const receipt = watermarks.get(id);
      if ((receipt?.readThrough?.position ?? 0) >= message.position)
        return "read";
      if ((receipt?.deliveredThrough?.position ?? 0) >= message.position)
        status = "delivered";
    }
    return status;
  }

  function receiptPosition(id: string, kind: ReceiptKind) {
    const receipt = receipts.get(id)?.get(ownerId);
    return Math.max(
      submittedReceipts.get(id)?.[kind] ?? 0,
      (kind === "READ" ? receipt?.readThrough : receipt?.deliveredThrough)
        ?.position ?? 0,
    );
  }

  function scheduleReceipts(delay = RECEIPT_BATCH_DELAY) {
    if (
      !live() ||
      !realtime.canSendReceipts ||
      sendingReceipts ||
      !pendingReceipts.size ||
      document.hidden ||
      !navigator.onLine
    )
      return;
    const due = Date.now() + delay;
    if (receiptTimer !== undefined && receiptDue <= due) return;
    window.clearTimeout(receiptTimer);
    receiptDue = due;
    receiptTimer = window.setTimeout(() => {
      receiptTimer = undefined;
      void flushReceipts();
    }, delay);
  }

  function queueReceipt(message: Message, kind: ReceiptKind) {
    const id = message.dialogId;
    const dialog = cards.get(id);
    if (
      !live() ||
      message.senderId === ownerId ||
      !dialog ||
      dialog.kind === "SAVED" ||
      revoked.has(id) ||
      deleted.get(id)?.has(message.messageId)
    )
      return;
    if (
      message.deliveryStatus === "READ" ||
      (kind === "DELIVERED" && message.deliveryStatus === "DELIVERED")
    )
      return;
    if (message.position <= receiptPosition(id, kind)) return;
    const pending = pendingReceipts.get(id) ?? { retryAt: 0 };
    if (message.position <= (pending[kind]?.position ?? 0)) return;
    pending[kind] = message;
    pendingReceipts.set(id, pending);
    scheduleReceipts();
  }

  function clearNewThrough(id: string, position: number) {
    if (position <= (visibleThrough.get(id) ?? 0)) return;
    visibleThrough.set(id, position);
    const incoming = newByDialog.get(id);
    if (!incoming) return;
    for (const [messageId, messagePosition] of incoming) {
      if (messagePosition <= position) incoming.delete(messageId);
    }
    if (!incoming.size) newByDialog.delete(id);
  }

  async function flushReceipts() {
    if (!live() || document.hidden || !navigator.onLine) return;
    sendingReceipts = true;
    try {
      for (const [id, pending] of [...pendingReceipts]) {
        if (
          !live() ||
          document.hidden ||
          !navigator.onLine ||
          !realtime.canSendReceipts
        )
          break;
        if (pendingReceipts.get(id) !== pending || pending.retryAt > Date.now())
          continue;
        const kind = pending.READ ? "READ" : "DELIVERED";
        const message = pending[kind];
        if (!message) continue;
        try {
          await realtime.command("receipt.advance.v1", {
            dialogId: id,
            kind,
            throughMessageId: message.messageId,
          });
          if (!live() || pendingReceipts.get(id) !== pending) continue;
          const submitted = submittedReceipts.get(id) ?? {
            DELIVERED: 0,
            READ: 0,
          };
          submitted[kind] = Math.max(submitted[kind], message.position);
          submitted.DELIVERED = Math.max(submitted.DELIVERED, submitted.READ);
          submittedReceipts.set(id, submitted);
          saveHistory(id);
          for (const checkpoint of ["READ", "DELIVERED"] as const) {
            if (
              (pending[checkpoint]?.position ?? Infinity) <=
              receiptPosition(id, checkpoint)
            )
              delete pending[checkpoint];
          }
          pending.retryAt = 0;
        } catch (cause) {
          if (authFailure(cause) || pendingReceipts.get(id) !== pending)
            continue;
          if (temporary(cause))
            pending.retryAt = Math.max(
              Date.now() + RECEIPT_RETRY_DELAY,
              problem(cause).retryAt,
            );
          else if (pending[kind] === message) delete pending[kind];
        }
        if (
          !pending.READ &&
          !pending.DELIVERED &&
          pendingReceipts.get(id) === pending
        )
          pendingReceipts.delete(id);
      }
    } finally {
      sendingReceipts = false;
      if (pendingReceipts.size) {
        const retryAt = Math.min(
          ...[...pendingReceipts.values()].map((pending) => pending.retryAt),
        );
        scheduleReceipts(
          Math.max(
            RECEIPT_BATCH_DELAY,
            Math.min(retryAt - Date.now(), 2_147_483_647),
          ),
        );
      }
    }
  }

  async function loadProfiles(ids: readonly string[], refresh = false) {
    if (!live()) return;
    const now = Date.now();
    const missing = [...new Set(ids)].filter(
      (id) =>
        id !== ownerId &&
        (refresh || !profiles.has(id)) &&
        !requestedProfiles.has(id) &&
        (lastProfileAttempt.get(id) ?? 0) <= now,
    );
    for (const id of missing) requestedProfiles.add(id);
    for (
      let index = 0;
      index < missing.length && live();
      index += PROFILE_BATCH_SIZE
    ) {
      const batch = missing.slice(index, index + PROFILE_BATCH_SIZE);
      const before = new Map(batch.map((id) => [id, profiles.get(id)]));
      try {
        const found = await http.profiles(batch);
        if (!live()) return;
        const byId = new Map(
          found.map((profile) => [profile.user_id, profile]),
        );
        for (const id of batch) {
          // A newer individual read or lookup may have completed during the batch.
          if (profiles.get(id) !== before.get(id)) continue;
          const profile = byId.get(id);
          if (profile) {
            rememberProfile(profile);
            lastProfileAttempt.delete(id);
          } else {
            profileMedia.invalidate(id);
            profiles.delete(id);
            lastProfileAttempt.set(id, Date.now() + LIST_REFRESH_INTERVAL);
          }
        }
      } catch (cause) {
        if (authFailure(cause)) return;
        const retryAt = problem(cause).retryAt;
        for (const id of batch)
          lastProfileAttempt.set(
            id,
            Math.max(now + LIST_REFRESH_INTERVAL, retryAt),
          );
      } finally {
        for (const id of batch) {
          requestedProfiles.delete(id);
        }
      }
    }
  }

  function rememberProfile(profile: PublicProfile) {
    if (!live()) return;
    const previous = profiles.get(profile.user_id);
    if (previous && previous.avatar_key !== profile.avatar_key)
      profileMedia.invalidate(profile.user_id, "avatar");
    const before = previous?.banner;
    const after = profile.banner;
    if (
      before?.kind === "file" &&
      (after?.kind !== "file" ||
        after.object_id !== before.object_id ||
        after.poster_id !== before.poster_id)
    )
      profileMedia.invalidate(profile.user_id, "banner");
    profiles.set(profile.user_id, profile);
  }

  function mergeCard(dialog: DialogSnapshot) {
    let activeGroupChanged = false;
    if (dialog.group) {
      const known = groups.get(dialog.dialogId);
      const group =
        known && known.version > dialog.group.version ? known : dialog.group;
      if (
        known?.avatarObjectId &&
        known.avatarObjectId !== group.avatarObjectId
      )
        media.forget(dialog.dialogId, "");
      if (
        known?.banner?.kind === "file" &&
        (group.banner?.kind !== "file" ||
          known.banner.object_id !== group.banner.object_id ||
          known.banner.poster_id !== group.banner.poster_id)
      )
        media.forget(dialog.dialogId, "banner");
      if (known && known.version !== group.version)
        saveHistory(dialog.dialogId);
      groups.set(dialog.dialogId, group);
      activeGroupChanged =
        dialog.dialogId === activeId.value && group.version !== known?.version;
      dialog = { ...dialog, group, participantIds: group.participantIds };
    }
    const { dialogId, lastMessage } = dialog;
    if (lastMessage?.isDeleted) mergeMessage(lastMessage);
    const previous = cards.get(dialogId);
    const feed = feeds.get(dialogId);
    if (
      feed &&
      previous &&
      previous.participantIds.some((id) => !dialog.participantIds.includes(id))
    ) {
      feed.historyStatuses.clear();
      feed.refreshStatuses = true;
    }
    const visible =
      lastMessage &&
      !lastMessage.isDeleted &&
      !deleted.get(dialogId)?.has(lastMessage.messageId)
        ? lastMessage
        : null;
    const snapshot = withPreview(
      {
        ...dialog,
        lastPosition: previous?.lastPosition ?? 0,
        lastMessage: previous?.lastMessage ?? null,
      },
      dialog.lastPosition,
      visible,
    );
    cards.set(dialog.dialogId, snapshot);
    if (activeGroupChanged) watchTyping();
    const last = snapshot.lastMessage;
    if (last) queueReceipt(last, "DELIVERED");
    if (last?.senderId === ownerId) {
      if (feeds.get(dialog.dialogId)?.pending.has(last.clientMessageId))
        mergeMessage(last);
    }
  }

  function mergeMessage(message: MessageSnapshot) {
    const { dialogId, messageId } = message;
    if (revoked.has(dialogId)) return;
    const feed = feeds.get(dialogId);
    const dialog = cards.get(dialogId);
    const previous = feed?.messages.get(messageId);
    if (message.isDeleted) {
      const preview = dialog?.lastMessage;
      const knownVersion = Math.max(
        previous?.version ?? 0,
        preview?.messageId === messageId ? preview.version : 0,
      );
      if (message.version < knownVersion) return;
      const tombstones = deleted.get(dialogId) ?? new Map();
      const known = tombstones.get(messageId);
      if (known && known.version >= message.version) return;
      tombstones.set(messageId, message);
      deleted.set(dialogId, tombstones);
      saveHistory(dialogId);
      if (!previous || previous.attachmentIds.length)
        media.forget(dialogId, messageId);
      const incoming = newByDialog.get(dialogId);
      incoming?.delete(messageId);
      if (incoming && !incoming.size) newByDialog.delete(dialogId);
      if (previous?.senderId === ownerId)
        feed?.pending.delete(previous.clientMessageId);
      feed?.messages.delete(messageId);
      clearPreviews(dialogId, messageId);
      for (const listener of sharedChanges) listener(message);
      feed?.historyStatuses.delete(messageId);
      if (dialog) {
        let last = preview ?? null;
        if (preview?.messageId === messageId) {
          last = null;
          for (const candidate of feed?.messages.values() ?? []) {
            if (!last || candidate.position > last.position) last = candidate;
          }
        }
        cards.set(dialogId, {
          ...dialog,
          lastPosition: Math.max(dialog.lastPosition, message.position),
          lastMessage: last,
        });
      }
      return;
    }
    const { senderId, clientMessageId } = message;
    if (senderId === ownerId) {
      clearSendTimer(clientMessageId);
      const entry = feed?.pending.get(clientMessageId);
      if (entry?.files && !deleted.get(dialogId)?.has(messageId)) {
        for (const [index, attachment] of entry.attachments.entries()) {
          const file = entry.files[index];
          if (file && message.attachmentIds.includes(attachment.objectId))
            media.remember([dialogId, messageId, attachment.objectId], file);
        }
      }
      feed?.pending.delete(clientMessageId);
    }
    if (deleted.get(dialogId)?.has(messageId)) return;
    if (senderId !== ownerId && message.deliveryStatus === "READ")
      clearNewThrough(dialogId, message.position);
    if (feed) {
      if (!previous || message.version > previous.version) {
        feed.messages.set(messageId, message);
        if (previous) clearPreviews(dialogId, messageId);
        if (feed.loaded)
          for (const listener of sharedChanges) listener(message);
        saveHistory(dialogId);
      }
    }
    if (dialog)
      cards.set(dialogId, withPreview(dialog, message.position, message));
    queueReceipt(message, "DELIVERED");
  }

  function revoke(id: string) {
    revoked.add(id);
    clearPreviews(id);
    accessRevision++;
    cards.delete(id);
    order.value = order.value.filter((dialogId) => dialogId !== id);
    groups.delete(id);
    pendingProfiles.delete(id);
    for (const [clientId, entry] of feeds.get(id)?.pending ?? []) {
      entry.upload?.controller.abort();
      clearSendTimer(clientId);
    }
    feeds.delete(id);
    restored.delete(id);
    media.forget(id);
    saveHistory(id);
    receipts.delete(id);
    pendingReceipts.delete(id);
    submittedReceipts.delete(id);
    newByDialog.delete(id);
    visibleThrough.delete(id);
    deleted.delete(id);
    setDraft(id, "");
    groupOperations.delete(id);
    if (activeId.value === id) {
      select(null);
      accessNotice.value = "диалог больше недоступен.";
    }
    presence.forget(id);
  }

  async function readDialogList() {
    let restarted = false;
    while (live()) {
      const startedAt = accessRevision;
      const snapshot = new Map<string, DialogSnapshot>();
      let next: string | null = null;
      try {
        do {
          const page = await http.list(next);
          for (const item of page.items) snapshot.set(item.dialogId, item);
          if (page.nextCursor !== null && next === page.nextCursor)
            throw new Error("dialogue cursor did not advance");
          next = page.nextCursor;
        } while (next && live());
      } catch (cause) {
        if (next && staleCursor(cause) && !restarted) {
          restarted = true;
          continue;
        }
        throw cause;
      }
      await restoring;
      if (!live()) return;
      // A membership change can invalidate any page in this snapshot.
      if (startedAt !== accessRevision) continue;
      for (const id of cards.keys()) if (!snapshot.has(id)) revoke(id);
      for (const id of restored.keys()) if (!snapshot.has(id)) revoke(id);
      media.prune(
        ([id, messageId, objectId]) =>
          !id.startsWith(PROFILE_PREFIX) &&
          (!snapshot.has(id) ||
            (messageId === "banner" &&
              !hasBannerObject(snapshot.get(id)?.group, objectId)) ||
            (!messageId &&
              snapshot.get(id)?.group?.avatarObjectId !== objectId)),
      );
      for (const id of drafts.keys()) if (!snapshot.has(id)) setDraft(id, "");
      const dialogs = [...snapshot.values()];
      for (const dialog of dialogs) {
        revoked.delete(dialog.dialogId);
        mergeCard(dialog);
      }
      order.value = [...snapshot.keys()];
      void loadProfiles(dialogs.flatMap((dialog) => dialog.participantIds));
      if (!dialogs.some((dialog) => dialog.kind === "SAVED")) {
        const { dialog } = await http.saved();
        if (live()) rememberCard(dialog);
      }
      return;
    }
  }

  function refreshList() {
    if (listTask) return listTask;
    if (!live() || !canRetry(listProblem.value)) return Promise.resolve();
    listLoading.value = true;
    listTask = readDialogList()
      .then(() => {
        if (live()) listProblem.value = null;
      })
      .catch((cause) => {
        if (live() && !authFailure(cause)) {
          listProblem.value = problem(cause);
          needsList = true;
          scheduleRecovery();
        }
      })
      .finally(() => {
        listTask = null;
        listLoading.value = false;
      });
    return listTask;
  }

  function rememberCard(dialog: DialogSnapshot) {
    if (!cards.has(dialog.dialogId)) {
      accessRevision++;
      order.value.push(dialog.dialogId);
    }
    revoked.delete(dialog.dialogId);
    mergeCard(dialog);
    void loadProfiles(dialog.participantIds);
  }

  function select(id: string | null) {
    if (id === activeId.value) return;
    activeId.value = id;
    groupPresence = null;
    watchTyping();
    watchPresence();
    if (!id) return;
    accessNotice.value = "";
    if (!cards.has(id)) return;
    if (!feeds.has(id)) feeds.set(id, emptyFeed());
    const feed = feeds.get(id)!;
    feed.used = Date.now();
    if (!feed.busy) void showHistory(id, feed);
  }

  async function showHistory(id: string, feed: Feed) {
    if (restored.has(id)) {
      const current = feed.readVersion;
      feed.busy = true;
      await startup;
      if (current !== feed.readVersion || !live() || feeds.get(id) !== feed)
        return;
      feed.busy = false;
      if (activeId.value !== id) return;
    }
    if (
      !feed.loaded ||
      feed.refreshStatuses ||
      feed.retryCursor ||
      feed.problem
    )
      void readHistory(feed.retryCursor);
    else {
      void loadProfiles(
        [...feed.messages.values()].map((message) => message.senderId),
      );
      if (!persisted.has(id)) saveHistory(id);
    }
  }

  async function openDirect(peerId: string, signal?: AbortSignal) {
    if (!live() || signal?.aborted) return false;
    try {
      const { dialog } = await http.direct(peerId, signal);
      if (!live() || signal?.aborted) return false;
      rememberCard(dialog);
      select(dialog.dialogId);
      void refreshList();
      return true;
    } catch (cause) {
      if (signal?.aborted) return false;
      if (!authFailure(cause)) throw cause;
      return false;
    }
  }

  async function refreshGroupDetails(id: string) {
    if (!live() || cards.get(id)?.kind !== "GROUP") return;
    const startedAt = accessRevision;
    try {
      const detail = await http.detail(id);
      if (live() && startedAt === accessRevision && !revoked.has(id)) {
        mergeCard(detail);
        void loadProfiles(cards.get(id)?.participantIds ?? [], true);
      }
    } catch (cause) {
      if (authFailure(cause) || startedAt !== accessRevision) return;
      if (accessLost(cause)) revoke(id);
      else void refreshList();
    }
  }

  async function readHistory(next: string | null, restart = false) {
    const id = activeId.value;
    const feed = activeFeed.value;
    if (
      !id ||
      !feed ||
      !live() ||
      (feed.busy && !restart) ||
      !canRetry(feed.problem)
    )
      return false;
    const current = ++feed.readVersion;
    const relevant = () =>
      live() && current === feed.readVersion && feeds.get(id) === feed;
    feed.busy = true;
    feed.problem = null;
    const seen = new Set<string>();
    try {
      do {
        feed.retryCursor = next;
        if (next) seen.add(next);
        const [page, detail] = await Promise.all([
          http.history(id, next),
          !next && cards.get(id)?.kind === "GROUP" ? http.detail(id) : null,
        ]);
        if (!relevant()) return false;
        if (page.nextCursor && seen.has(page.nextCursor))
          throw new Error("history cursor did not advance");
        if (detail) {
          mergeCard(detail);
          void loadProfiles(detail.participantIds);
        }
        if (!next) feed.refreshStatuses = false;
        for (const message of page.items) {
          if (
            !message.isDeleted &&
            message.deliveryStatus &&
            message.senderId === ownerId &&
            !deleted.get(id)?.has(message.messageId)
          ) {
            const previous =
              feed.historyStatuses.get(message.messageId) ?? "SENT";
            if (
              RECEIPT_PRECEDENCE[message.deliveryStatus] >
              RECEIPT_PRECEDENCE[previous]
            )
              feed.historyStatuses.set(
                message.messageId,
                message.deliveryStatus,
              );
          }
          mergeMessage(message);
        }
        void loadProfiles(
          page.items.flatMap((message) =>
            message.isDeleted ? [] : [message.senderId],
          ),
        );
        next = page.nextCursor;
        // Сохраняем уже полученную страницу. Остальные понадобятся при возврате.
        if (next && activeId.value !== id) {
          feed.retryCursor = next;
          return false;
        }
      } while (next);
      feed.loaded = true;
      feed.retryCursor = null;
      saveHistory(id);
      return true;
    } catch (cause) {
      if (!relevant() || authFailure(cause)) return false;
      if (accessLost(cause)) revoke(id);
      else if (next && !restart && staleCursor(cause)) {
        feed.retryCursor = null;
        if (activeId.value === id) return readHistory(null, true);
      } else feed.problem = problem(cause);
      return false;
    } finally {
      if (relevant()) feed.busy = false;
    }
  }

  function clearSendTimer(clientId: string) {
    window.clearTimeout(sendTimers.get(clientId));
    sendTimers.delete(clientId);
  }

  function applySendRejection(
    id: string,
    clientId: string,
    code?: string,
    retryable = false,
  ) {
    const entry = feeds.get(id)?.pending.get(clientId);
    if (!entry || entry.status === "failed") return;
    clearSendTimer(clientId);
    entry.status = retryable ? "retry" : "failed";
    const inaccessible = code === "dialog.not_found";
    entry.problem = {
      text: inaccessible
        ? "диалог больше недоступен."
        : code === "message.invalid_content" && entry.attachments.length
          ? "сервер отклонил сообщение. проверь вложения."
          : "сервер отклонил сообщение.",
      retryAt: 0,
    };
    if (inaccessible) void refreshList();
  }

  function applySendResult(
    id: string,
    entry: PendingMessage,
    message: MessageSnapshot,
  ) {
    const feed = feeds.get(id);
    if (!live() || feed?.pending.get(entry.request.clientMessageId) !== entry)
      return;
    clearSendTimer(entry.request.clientMessageId);
    mergeMessage(message);
    feed.pending.delete(entry.request.clientMessageId);
  }

  async function attemptSend(id: string, entry: PendingMessage) {
    const feed = feeds.get(id);
    if (!live() || !feed || !canRetry(entry.problem)) return;
    entry.status = "sending";
    entry.problem = undefined;
    const relevant = () =>
      live() &&
      feeds.get(id) === feed &&
      feed.pending.get(entry.request.clientMessageId) === entry;
    if (entry.upload) {
      const batch = entry.upload;
      try {
        const attachments = await uploadAttachments(batch);
        if (!relevant() || batch.controller.signal.aborted) return;
        entry.attachments = attachments;
        entry.files = batch.items.map((item) => {
          const { file, mediaType } = item.prepared ?? item.upload;
          return file.slice(0, file.size, mediaType);
        });
        entry.request = Object.freeze({
          ...entry.request,
          attachmentIds: Object.freeze(
            attachments.map(({ objectId }) => objectId),
          ),
        });
        // С этого момента команда может быть принята сервером. Отменять уже поздно.
        entry.upload = undefined;
      } catch (cause) {
        const error = cause instanceof MediaUploadError ? cause : undefined;
        if (
          !relevant() ||
          batch.controller.signal.aborted ||
          authFailure(error?.cause)
        )
          return;
        entry.status =
          error?.retryable || batch.fallback !== undefined ? "retry" : "failed";
        entry.problem = {
          text:
            error && batch.items.length === 1
              ? error.detail
              : cause instanceof Error
                ? cause.message
                : "не удалось загрузить вложения.",
          retryAt: error?.retryAt ?? 0,
        };
        return;
      }
    }
    try {
      await realtime.command("message.send.v1", {
        dialogId: id,
        ...entry.request,
        attachmentIds: entry.request.attachmentIds ?? [],
      });
      if (!relevant() || entry.status !== "sending") return;
      entry.status = "queued";
      sendTimers.set(
        entry.request.clientMessageId,
        window.setTimeout(async () => {
          clearSendTimer(entry.request.clientMessageId);
          await sync();
          if (!relevant() || entry.status !== "queued") return;
          entry.status = "retry";
          entry.problem = { text: "подтверждение ещё не пришло.", retryAt: 0 };
        }, SEND_RESULT_TIMEOUT),
      );
    } catch (cause) {
      if (authFailure(cause) || !relevant() || entry.status !== "sending")
        return;
      if (accessLost(cause)) revoke(id);
      else {
        entry.status = temporary(cause) ? "retry" : "failed";
        entry.problem = problem(cause);
      }
    }
  }

  function send(
    id: string,
    text: string,
    attachments: readonly Attachment[] = [],
    upload?: UploadBatch,
  ) {
    const feed = feeds.get(id);
    if (!feed || !live()) return;
    if (activeId.value === id) typing.stop();
    const request: SendRequest = Object.freeze({
      clientMessageId: newCommandId(),
      text: text || null,
      ...(attachments.length
        ? {
            attachmentIds: Object.freeze(
              attachments.map(({ objectId }) => objectId),
            ),
          }
        : {}),
    });
    const pending = reactive<PendingMessage>({
      request,
      attachments,
      upload,
      status: "sending",
      createdAt: new Date().toISOString(),
    });
    feed.pending.set(request.clientMessageId, pending);
    setDraft(id, "");
    void attemptSend(id, pending);
    return request.clientMessageId;
  }

  function sendUploads(
    id: string,
    text: string,
    choices: readonly UploadChoice[],
  ) {
    if (choices.length) return send(id, text, [], uploadBatch(choices));
  }

  function cancelUpload(id: string, clientMessageId: string) {
    const feed = feeds.get(id);
    const entry = feed?.pending.get(clientMessageId);
    if (!feed || !entry?.upload) return;
    feed.pending.delete(clientMessageId);
    entry.upload.controller.abort();
    if (entry.request.text && !drafts.get(id)) setDraft(id, entry.request.text);
  }

  function retrySend(id: string, clientMessageId: string) {
    const entry = feeds.get(id)?.pending.get(clientMessageId);
    if (entry?.status !== "retry") return;
    if (entry.upload && entry.upload.fallback !== undefined) {
      entry.upload.items[entry.upload.fallback].mode = "file";
      entry.upload.fallback = undefined;
    }
    void attemptSend(id, entry);
  }

  function editFailedSend(id: string, clientMessageId: string) {
    const feed = feeds.get(id);
    const entry = feed?.pending.get(clientMessageId);
    if (
      !feed ||
      entry?.status !== "failed" ||
      (entry.request.text && drafts.get(id)?.trim())
    )
      return;
    if (entry.request.text) setDraft(id, entry.request.text);
    feed.pending.delete(clientMessageId);
  }

  async function sharedPage(
    id: string,
    kind: SharedKind,
    cursor: string | null,
    signal: AbortSignal,
  ) {
    const revision = accessRevision;
    const result = await http.shared(
      id,
      kind,
      cursor,
      AbortSignal.any([controller.signal, signal]),
    );
    if (
      !live() ||
      !cards.has(id) ||
      revision !== accessRevision ||
      revoked.has(id)
    )
      throw new ApiError(404, "not_found", "");
    result.items = result.items.filter((item) => {
      if (deleted.get(id)?.has(item.messageId)) return false;
      const current = feeds.get(id)?.messages.get(item.messageId);
      if (current && current.version > item.version) return false;
      sharedSources.set(item, id);
      return true;
    });
    return result;
  }

  function sharedReader(item: SharedItem) {
    return (
      id: string,
      messageId: string,
      objectId: string,
      signal: AbortSignal,
      variant?: MediaVariant,
      onSource?: (source: AttachmentSource) => void,
    ) =>
      attachmentBlob(id, messageId, objectId, signal, variant, onSource, item);
  }

  function canReadAttachment(
    id: string,
    messageId: string,
    objectId: string,
    shared?: SharedItem,
  ) {
    if (
      !live() ||
      !cards.has(id) ||
      revoked.has(id) ||
      deleted.get(id)?.has(messageId)
    )
      return false;
    const feed = feeds.get(id);
    const message = feed?.messages.get(messageId);
    if (
      shared &&
      sharedSources.get(toRaw(shared)) === id &&
      shared.messageId === messageId &&
      shared.objectId === objectId &&
      (!message || message.version <= shared.version)
    )
      return true;
    return !!feed?.loaded && !!message?.attachmentIds.includes(objectId);
  }

  async function attachmentBlob(
    id: string,
    messageId: string,
    objectId: string,
    signal: AbortSignal,
    variant: MediaVariant = "original",
    onSource?: (source: AttachmentSource) => void,
    shared?: SharedItem,
  ) {
    try {
      if (!canReadAttachment(id, messageId, objectId, shared))
        throw new ApiError(404, "not_found", "");
      const key: [string, string, string] = [id, messageId, objectId];
      return await media.read(
        variant === "original" ? key : [...key, variant],
        signal,
        async (request) => {
          if (variant === "thumbnail") {
            const legacy = await media.cached([...key, "thumb320-v1"], request);
            if (legacy) return legacy;
          }
          return downloadMedia(
            { id, messageId, objectId, signal: request },
            variant,
          );
        },
        onSource,
      );
    } catch (cause) {
      if (!signal.aborted) authFailure(cause);
      throw cause;
    }
  }

  async function avatarBlob(id: string, signal: AbortSignal) {
    try {
      const objectId = groups.get(id)?.avatarObjectId;
      if (!live() || !objectId) throw new ApiError(404, "not_found", "");
      return await media.read([id, "", objectId], signal, async (request) =>
        fetchMedia(await http.avatarDownload(id, request), request),
      );
    } catch (cause) {
      if (!signal.aborted) authFailure(cause);
      throw cause;
    }
  }

  function hasBannerObject(group: Group | undefined, objectId: string) {
    const banner = group?.banner;
    return (
      banner?.kind === "file" &&
      (banner.object_id === objectId || banner.poster_id === objectId)
    );
  }

  function groupAvatarBlob(id: string, objectId: string, signal: AbortSignal) {
    if (groups.get(id)?.avatarObjectId !== objectId)
      throw new ApiError(404, "not_found", "");
    return avatarBlob(id, signal);
  }

  async function groupBannerBlob(
    id: string,
    objectId: string,
    _poster: boolean,
    signal: AbortSignal,
  ) {
    if (!live() || !hasBannerObject(groups.get(id), objectId))
      throw new ApiError(404, "not_found", "");
    try {
      return await media.read(
        [id, "banner", objectId],
        signal,
        async (request) =>
          fetchMedia(
            await http.groupBannerDownload(id, objectId, request),
            request,
          ),
      );
    } catch (cause) {
      if (!signal.aborted) authFailure(cause);
      throw cause;
    }
  }

  async function groupSource(
    id: string,
    kind: "avatar" | "banner",
    signal: AbortSignal,
  ) {
    if (!live() || groups.get(id)?.ownerId !== ownerId)
      throw new ApiError(403, "forbidden", "");
    try {
      // Исходник с областью за кадром не попадает в кэш участников.
      return await fetchMedia(
        await http.groupSourceDownload(id, kind, signal),
        signal,
      );
    } catch (cause) {
      if (!signal.aborted) authFailure(cause);
      throw cause;
    }
  }

  async function saveGroupProfile(
    id: string,
    patch: GroupProfileChange,
    signal: AbortSignal,
  ) {
    const known = groups.get(id);
    if (!live() || !known || revoked.has(id))
      throw new ApiError(404, "not_found", "");
    const body = JSON.stringify([known.version, patch]);
    const previous = pendingProfiles.get(id);
    const command =
      previous?.body === body ? previous : { body, key: newCommandId() };
    pendingProfiles.set(id, command);
    try {
      const group = await http.saveGroupProfile(id, patch, command.key, signal);
      const card = cards.get(id);
      if (!live() || !card || revoked.has(id) || signal.aborted) return;
      accessRevision++;
      pendingProfiles.delete(id);
      rememberCard({ ...card, group, participantIds: group.participantIds });
    } catch (cause) {
      if (!signal.aborted && !authFailure(cause)) {
        if (!temporary(cause)) pendingProfiles.delete(id);
        if (accessLost(cause)) void refreshList();
      }
      throw cause;
    }
  }

  async function changeMessage(action: MessageAction, key: string) {
    const { dialogId, messageId } = action;
    const feed = feeds.get(dialogId);
    const relevant = () => live() && feeds.get(dialogId) === feed;
    if (!feed || !relevant()) return;
    try {
      const snapshot = await http.changeMessage(action, key);
      if (!relevant()) return;
      mergeMessage(snapshot);
      return { type: "done" } as const;
    } catch (cause) {
      if (authFailure(cause) || !relevant()) return;
      if (!(
        cause instanceof ApiError &&
        ((cause.status === 412 && cause.code === "message_version_conflict") ||
          (cause.status === 409 && cause.code === "message_deleted")) &&
        action.type === "edit"
      )) {
        if (accessLost(cause)) void refreshList();
        throw cause;
      }
    }
    try {
      const snapshot = await http.readMessage(dialogId, messageId);
      if (!relevant()) return;
      mergeMessage(snapshot);
      return {
        type: "conflict",
        current: feed.messages.get(messageId),
      } as const;
    } catch (cause) {
      if (authFailure(cause) || !relevant()) return;
      if (accessLost(cause)) void refreshList();
      throw cause;
    }
  }

  async function runGroup(
    scope: string,
    action?: GroupAction,
    avatarFile?: Blob,
  ) {
    if (!live()) return false;
    let operation = groupOperations.get(scope);
    if (operation?.status === "sending" || !canRetry(operation?.problem))
      return false;
    if (operation?.status !== "retry") {
      if (!action) return false;
      operation = reactive<GroupOperation>({
        action,
        status: "sending",
        key: newCommandId(),
      });
      groupOperations.set(scope, operation);
    }
    operation.status = "sending";
    operation.problem = undefined;
    const relevant = () => live() && groupOperations.get(scope) === operation;
    try {
      const group = await http.group(operation.action, operation.key);
      if (!relevant()) return false;
      accessRevision++;
      if (group && !revoked.has(group.dialogId)) {
        const card = cards.get(group.dialogId);
        rememberCard({
          dialogId: group.dialogId,
          createdAt: group.createdAt,
          kind: "GROUP",
          lastPosition: card?.lastPosition ?? 0,
          lastMessage: card?.lastMessage ?? null,
          group,
          participantIds: group.participantIds,
        });
        if (
          action?.type === "avatar" &&
          avatarFile &&
          group.avatarObjectId &&
          action.objectId === group.avatarObjectId
        )
          media.remember(
            [group.dialogId, "", group.avatarObjectId],
            avatarFile,
          );
        if (operation.action.type === "create") select(group.dialogId);
      } else if (operation.action.type === "leave") {
        revoke(scope);
        accessNotice.value = "ты вышел из группы.";
      }
      groupOperations.delete(scope);
      // DELETE returns 204, so the list supplies the authoritative membership.
      await refreshList();
      return live();
    } catch (cause) {
      if (authFailure(cause) || !relevant()) return false;
      operation.status = temporary(cause) ? "retry" : "failed";
      operation.problem = problem(cause);
      if (accessLost(cause)) void refreshList();
      return false;
    }
  }

  function applyEvents(
    items: SyncEntry[],
    countIncoming: boolean,
    incoming: Map<string, string>,
  ) {
    const authors: string[] = [];
    for (const event of items) {
      const seen = events.has(event.eventId);
      if (seen && !event.message && !event.receipt) continue;
      switch (event.type) {
        case "receipt.watermark_advanced.v1":
        case "receipt.watermark_advanced.v2":
          if (event.receipt?.dialogId === event.dialogId)
            mergeReceipt(event.receipt);
          break;
        case "dialog.created":
        case "group.created":
        case "group.members_changed":
        case "group.renamed":
        case "group.ownership_transferred":
          accessRevision++;
          needsList = true;
          break;
        case "group.member_removed":
        case "group.member_left":
          revoke(event.dialogId);
          needsList = true;
          break;
        case "message.created.v1":
        case "message.persisted.v1":
        case "message.edited.v1":
        case "message.deleted.v1":
          if (
            event.message?.dialogId === event.dialogId &&
            !revoked.has(event.dialogId)
          ) {
            const confirmation = event.sendConfirmation;
            const pending =
              event.type === "message.persisted.v1" &&
              event.message.isDeleted &&
              confirmation
                ? feeds
                    .get(event.dialogId)
                    ?.pending.get(confirmation.clientMessageId)
                : undefined;
            if (pending)
              applySendResult(event.dialogId, pending, event.message);
            else mergeMessage(event.message);
            if (!event.message.isDeleted) authors.push(event.message.senderId);
            if (
              countIncoming &&
              !seen &&
              event.type === "message.created.v1" &&
              !event.message.isDeleted &&
              event.message.senderId !== ownerId &&
              event.message.position >
                (visibleThrough.get(event.dialogId) ?? 0) &&
              !deleted.get(event.dialogId)?.has(event.message.messageId)
            ) {
              if (!newByDialog.has(event.dialogId))
                newByDialog.set(event.dialogId, new Map());
              const unread = newByDialog.get(event.dialogId)!;
              if (!unread.has(event.message.messageId))
                incoming.set(event.dialogId, event.message.messageId);
              unread.set(event.message.messageId, event.message.position);
            }
            if (!cards.has(event.dialogId)) {
              if (!needsList) accessRevision++;
              needsList = true;
            }
          }
          break;
        case "message.rejected.v1":
          if (event.sendRejection)
            applySendRejection(
              event.dialogId,
              event.sendRejection.clientMessageId,
              event.sendRejection.code,
            );
          break;
      }
      events.add(event.eventId);
    }
    void loadProfiles(authors);
  }

  async function drainSync(incoming: Map<string, string>) {
    const countIncoming = cursor !== null && recovery !== "replay";
    let more: boolean;
    do {
      const page = await realtime.sync(cursor);
      if (!live()) return;
      if (page.hasMore && page.cursor === cursor)
        throw new Error("sync cursor did not advance");
      applyEvents(page.items, countIncoming, incoming);
      cursor = page.cursor;
      more = page.hasMore;
    } while (more);
  }

  function scheduleRecovery() {
    if (!live() || !realtime.canSync || retryTimer !== undefined) return;
    const delay = Math.max(
      retryDelay,
      (syncProblem.value?.retryAt ?? 0) - Date.now(),
      (listProblem.value?.retryAt ?? 0) - Date.now(),
    );
    retryDelay = Math.min(MAX_RETRY_DELAY, retryDelay * 2);
    retryTimer = window.setTimeout(
      () => {
        retryTimer = undefined;
        void sync();
      },
      Math.min(delay, 2_147_483_647),
    );
  }

  function sync(): Promise<boolean> {
    if (!live() || !navigator.onLine || !realtime.canSync)
      return Promise.resolve(false);
    if (syncTask) {
      syncRequested = true;
      return syncTask;
    }
    window.clearTimeout(retryTimer);
    retryTimer = undefined;
    syncRequested = false;
    syncing.value = true;
    syncTask = runSync().then((success) => {
      syncTask = null;
      syncing.value = false;
      notices.clear();
      if (!success) scheduleRecovery();
      else {
        retryDelay = INITIAL_RETRY_DELAY;
        if (syncRequested) void sync();
      }
      return success;
    });
    return syncTask;
  }

  async function runSync() {
    if (!canRetry(syncProblem.value)) return false;
    try {
      if (restoring) await restoring;
      let restarted = false;
      while (live()) {
        const incoming = new Map<string, string>();
        if (recovery === "snapshot") {
          await refreshList();
          if (!live()) return false;
          if (listProblem.value) throw listProblem.value;
          if (activeFeed.value) {
            await readHistory(null, true);
            if (activeFeed.value?.problem) throw activeFeed.value.problem;
          }
          recovery = null;
        }
        try {
          await drainSync(incoming);
        } catch (cause) {
          if (!cursor || restarted || !staleCursor(cause)) throw cause;
          restarted = true;
          caughtUp = false;
          cursor = null;
          recovery = "replay";
          restored.clear();
          for (const id of persisted) dirty.add(id);
          for (const [id, feed] of feeds) {
            feed.readVersion++;
            feed.busy = false;
            feed.loaded = false;
            feed.messages.clear();
            feed.historyStatuses.clear();
            feed.retryCursor = null;
            deleted.delete(id);
            receipts.delete(id);
            submittedReceipts.delete(id);
          }
          continue;
        }
        if (!live()) return false;
        if (recovery === "replay") {
          recovery = "snapshot";
          continue;
        }
        if (needsList) {
          needsList = false;
          await refreshList();
          if (listProblem.value) {
            needsList = true;
            throw listProblem.value;
          }
        }
        if (activeFeed.value?.refreshStatuses && !activeFeed.value.busy)
          await readHistory(null);
        // При входе и восстановлении соединения обновляем счётчики без звука.
        if (live() && !connecting.value) {
          if (caughtUp && incoming.size) incomingMessages.value = incoming;
          caughtUp = true;
        }
        break;
      }
      syncProblem.value = null;
      saveHistory();
      return live();
    } catch (cause) {
      if (!live() || authFailure(cause)) return false;
      syncProblem.value =
        typeof cause === "object" &&
        cause !== null &&
        "retryAt" in cause &&
        "text" in cause
          ? (cause as Problem)
          : problem(cause);
      return false;
    }
  }

  function refreshOnReturn(event: Event) {
    watchTyping();
    watchPresence();
    watchListPresence(visibleDirects);
    if (document.hidden || !navigator.onLine) return;
    profileMedia.retryAvatars(event.type === "online");
    realtime.connect();
    if (
      realtime.canSync &&
      (syncProblem.value || listProblem.value) &&
      retryTimer === undefined
    )
      void sync();
    scheduleReceipts();
  }

  function start(userId: string) {
    if (ownerId || controller.signal.aborted) return;
    ownerId = userId;
    storage = createBrowserCache(userId, () => {
      if (!live()) return;
      stop();
      sessionExpired();
    });
    media = createMediaCache(storage);
    restoring = restoreHistory().finally(() => {
      restoring = undefined;
    });
    loadDrafts();
    document.addEventListener("visibilitychange", refreshOnReturn);
    window.addEventListener("online", refreshOnReturn);
    const firstPage = new Promise<boolean>((resolve) => {
      initialSync = resolve;
      if (!navigator.onLine) resolve(false);
    });
    startup = Promise.all([refreshList(), firstPage, restoring]).then(
      ([, success]) => finishRestore(success && !listProblem.value),
    );
    realtime.connect();
  }

  function stop(clearCache = false) {
    if (controller.signal.aborted) return;
    controller.abort();
    selfPresence.value = undefined;
    media?.close();
    storage?.close(clearCache);
    persisted.clear();
    restored.clear();
    dirty.clear();
    realtime.stop();
    window.clearTimeout(retryTimer);
    notices.clear();
    presenceAvailable.value = false;
    listPresenceAvailable.value = false;
    listPresence.select(new Map());
    initialSync?.(false);
    initialSync = undefined;
    window.clearTimeout(receiptTimer);
    for (const id of sendTimers.keys()) clearSendTimer(id);
    document.removeEventListener("visibilitychange", refreshOnReturn);
    window.removeEventListener("online", refreshOnReturn);
    select(null);
    presence.clear();
    cards.clear();
    order.value = [];
    groups.clear();
    pendingProfiles.clear();
    for (const feed of feeds.values()) {
      for (const entry of feed.pending.values())
        entry.upload?.controller.abort();
    }
    feeds.clear();
    receipts.clear();
    pendingReceipts.clear();
    submittedReceipts.clear();
    deleted.clear();
    profiles.clear();
    drafts.clear();
    newByDialog.clear();
    incomingMessages.value = new Map();
    visibleThrough.clear();
    groupOperations.clear();
    events.clear();
    revoked.clear();
    sharedChanges.clear();
    previews.clear();
    requestedProfiles.clear();
    lastProfileAttempt.clear();
    cursor = null;
    accessNotice.value = "";
  }

  return {
    start,
    stop,
    activeId,
    activeFeed,
    dialogList,
    peerTyping: computed(() =>
      activeId.value ? typing.usersByDialog.has(activeId.value) : false,
    ),
    typingUsers: typing.usersByDialog,
    presenceAvailable,
    selfPresence,
    presenceActivities: presence.activities,
    presencePending: presence.pending,
    presenceClock: presence.clock,
    listPresenceAvailable,
    onlinePeers: listPresence.online,
    watchListPresence,
    watchGroupPresence,
    composerTyping: (text: string) => typing.input(!!text.trim()),
    stopTyping: typing.stop,
    profilePending: (userId: string) => requestedProfiles.has(userId),
    groups,
    profiles,
    drafts,
    setDraft,
    clearDrafts,
    groupOperations,
    listLoading,
    listProblem,
    syncProblem,
    connecting,
    syncing,
    accessNotice,
    changeMessage,
    receiptStatus,
    async readReaders(message: Message, cursor: string | null) {
      try {
        const page = await http.readers(
          message.dialogId,
          message.messageId,
          cursor,
        );
        if (live() && !revoked.has(message.dialogId)) {
          void loadProfiles(page.items.map((item) => item.readerId));
          return page;
        }
      } catch (cause) {
        if (!authFailure(cause)) throw cause;
      }
    },
    newMessageCount: (id: string) => newByDialog.get(id)?.size ?? 0,
    incomingMessages,
    isNewMessage: (id: string, messageId: string) =>
      newByDialog.get(id)?.has(messageId) ?? false,
    claimNotifications: (ids: string[]) => storage.claimNotifications(ids),
    markRead(message: Message) {
      clearNewThrough(message.dialogId, message.position);
      queueReceipt(message, "READ");
    },
    refreshList,
    refreshGroupDetails,
    select,
    openDirect,
    readHistory,
    send,
    sendUploads,
    cancelUpload,
    retrySend,
    editFailedSend,
    attachmentBlob,
    sharedPage,
    sharedReader,
    async thumbnail(id: string, item: SharedItem, signal: AbortSignal) {
      const { objectId, messageId } = item;
      if (!objectId || !canReadAttachment(id, messageId, objectId, item))
        return;
      return attachmentBlob(
        id,
        messageId,
        objectId,
        signal,
        "thumbnail",
        undefined,
        item,
      );
    },
    linkPreview,
    onSharedChange(listener: (message: MessageSnapshot) => void) {
      sharedChanges.add(listener);
      return () => sharedChanges.delete(listener);
    },
    avatarBlob,
    groupAvatarBlob,
    groupBannerBlob,
    groupSource,
    saveGroupProfile,
    profileAvatarBlob: profileMedia.readAvatar,
    profileBannerBlob: profileMedia.readBanner,
    rememberProfile,
    runGroup,
    authFailure,
  };
}
