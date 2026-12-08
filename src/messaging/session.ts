import { computed, reactive, ref } from "vue";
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
  type Message,
  type MessageAction,
  type MessageSnapshot,
  type ReceiptKind,
  type ReceiptWatermark,
  type SendRequest,
  type SyncEntry,
} from "./http";
import { createRealtime } from "./realtime";
import { createTyping } from "./typing";

const SYNC_INTERVAL = 5000;
const MAX_SYNC_INTERVAL = 60000;
const LIST_REFRESH_INTERVAL = 30000;
const RECEIPT_BATCH_DELAY = 150;
const SEND_RESULT_TIMEOUT = 25000;
const RECEIPT_PRECEDENCE = { SENT: 0, DELIVERED: 1, READ: 2 };

type PendingReceipts = Partial<Record<ReceiptKind, Message>> & {
  retryAt: number;
};

type Problem = { text: string; retryAt: number };
type Attempt = { status: "sending" | "retry" | "failed"; problem?: Problem };
export type PendingMessage = Omit<Attempt, "status"> & {
  status: Attempt["status"] | "queued";
  request: SendRequest;
  createdAt: string;
  transport?: "http" | "ws";
};
export type ReceiptStatus = "sent" | "delivered" | "read";
export type GroupOperation = Attempt & { action: GroupAction; key: string };
type Feed = {
  messages: Map<string, Message>;
  historyStatuses: Map<string, NonNullable<Message["deliveryStatus"]>>;
  refreshStatuses: boolean;
  pending: Map<string, PendingMessage>;
  loaded: boolean;
  busy: boolean;
  problem: Problem | null;
  retryCursor: string | null;
};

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
  const http = messagingHttp(controller.signal);
  const activeId = ref<string | null>(null);
  const cards = reactive(new Map<string, Dialog>());
  const order = ref<string[]>([]);
  const groups = reactive(new Map<string, Group>());
  const feeds = reactive(new Map<string, Feed>());
  const receipts = reactive(new Map<string, Map<string, ReceiptWatermark>>());
  const pendingReceipts = new Map<string, PendingReceipts>();
  const submittedReceipts = new Map<string, Record<ReceiptKind, number>>();
  const settlingSends = new Set<string>();
  const sendTimers = new Map<string, number>();
  const deleted = new Map<
    string,
    Map<string, Extract<MessageSnapshot, { isDeleted: true }>>
  >();
  const profiles = reactive(new Map<string, PublicProfile>());
  const drafts = reactive(new Map<string, string>());
  const newByDialog = reactive(new Map<string, Map<string, number>>());
  const visibleThrough = new Map<string, number>();
  const groupOperations = reactive(new Map<string, GroupOperation>());
  const listLoading = ref(false);
  const listProblem = ref<Problem | null>(null);
  const syncProblem = ref<Problem | null>(null);
  const accessNotice = ref("");
  const events = new Set<string>();
  const revoked = new Set<string>();
  const requestedProfiles = reactive(new Set<string>());
  const dialogList = computed(() =>
    order.value
      .map((id) => cards.get(id)!)
      .sort((a, b) => {
        if (!a.lastMessage) return b.lastMessage ? 1 : 0;
        if (!b.lastMessage) return -1;
        return (
          Date.parse(b.lastMessage.sentAt) - Date.parse(a.lastMessage.sentAt)
        );
      }),
  );
  const activeFeed = computed(() =>
    activeId.value ? feeds.get(activeId.value) : undefined,
  );
  let ownerId = "";
  let accessRevision = 0;
  let listTask: Promise<void> | null = null;
  const lastProfileAttempt = new Map<string, number>();
  let cursor: string | null = null;
  let needsList = false;
  let recovery: "replay" | "snapshot" | null = null;
  let syncTask: Promise<boolean> | null = null;
  let syncRequested = false;
  let socketLost = false;
  let syncTimer: number | undefined;
  let receiptTimer: number | undefined;
  let receiptDue = 0;
  let sendingReceipts = false;
  let syncInterval = SYNC_INTERVAL;
  let selection = 0;
  const realtime = createRealtime({
    ready() {
      watchTyping();
      void sync();
      scheduleReceipts();
    },
    disconnected() {
      typing.select(null);
      if (!navigator.onLine && !syncProblem.value)
        syncProblem.value = { text: "нет подключения к сети.", retryAt: 0 };
      socketLost = true;
      void sync();
    },
    notice(frame) {
      if (frame.type === "typing.changed.v1") {
        const dialog = activeId.value && cards.get(activeId.value);
        const payload = frame.payload;
        if (
          dialog &&
          dialog.kind === "DIRECT" &&
          payload?.userId &&
          payload.userId !== ownerId &&
          dialog.participantIds.includes(payload.userId)
        ) {
          typing.receive(payload);
        }
        return;
      }
      if (frame.type === "sync.required.v1") {
        if (frame.eventId && events.has(frame.eventId)) return;
        void sync();
        return;
      }
      const clientId = frame.payload?.clientMessageId;
      if (!clientId) return;
      for (const [id, feed] of feeds) {
        const entry = feed.pending.get(clientId);
        if (!entry) continue;
        if (frame.type === "message.persisted.v1" && frame.payload?.messageId) {
          void settleSend(id, entry, frame.payload.messageId);
        } else if (frame.type === "message.rejected.v1") {
          applySendRejection(
            id,
            clientId,
            frame.payload?.code,
            frame.payload?.retryable,
          );
        }
        return;
      }
      if (
        frame.type === "message.persisted.v1" &&
        (!frame.eventId || !events.has(frame.eventId))
      )
        void sync();
    },
    authFailure,
  });
  const typing = createTyping(realtime.typing);

  function watchTyping() {
    const id = activeId.value;
    typing.select(
      realtime.canType &&
        !document.hidden &&
        id &&
        cards.get(id)?.kind === "DIRECT"
        ? id
        : null,
    );
  }

  function live() {
    return !!ownerId && !controller.signal.aborted;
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
      stop();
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
        if (!live() || document.hidden || !navigator.onLine) break;
        if (pendingReceipts.get(id) !== pending || pending.retryAt > Date.now())
          continue;
        const kind = pending.READ ? "READ" : "DELIVERED";
        const message = pending[kind];
        if (!message) continue;
        try {
          let watermark: ReceiptWatermark | undefined;
          if (realtime.canSendReceipts) {
            await realtime.command("receipt.advance.v1", {
              dialogId: id,
              kind,
              throughMessageId: message.messageId,
            });
          } else {
            ({ watermark } = await http.advanceReceipt(
              id,
              kind,
              message.messageId,
            ));
          }
          if (!live() || pendingReceipts.get(id) !== pending) continue;
          if (watermark) mergeReceipt(watermark);
          const submitted = submittedReceipts.get(id) ?? {
            DELIVERED: 0,
            READ: 0,
          };
          submitted[kind] = Math.max(submitted[kind], message.position);
          submitted.DELIVERED = Math.max(submitted.DELIVERED, submitted.READ);
          submittedReceipts.set(id, submitted);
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
              Date.now() + SYNC_INTERVAL,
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
            profiles.set(id, profile);
            lastProfileAttempt.delete(id);
          } else {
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
    if (live()) profiles.set(profile.user_id, profile);
  }

  function mergeCard(dialog: DialogSnapshot) {
    if (dialog.group) {
      const known = groups.get(dialog.dialogId);
      const group =
        known && known.version > dialog.group.version ? known : dialog.group;
      groups.set(dialog.dialogId, group);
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
      const incoming = newByDialog.get(dialogId);
      incoming?.delete(messageId);
      if (incoming && !incoming.size) newByDialog.delete(dialogId);
      if (previous?.senderId === ownerId)
        feed?.pending.delete(previous.clientMessageId);
      feed?.messages.delete(messageId);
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
      feed?.pending.delete(clientMessageId);
    }
    if (deleted.get(dialogId)?.has(messageId)) return;
    if (senderId !== ownerId && message.deliveryStatus === "READ")
      clearNewThrough(dialogId, message.position);
    if (feed) {
      if (!previous || message.version > previous.version)
        feed.messages.set(messageId, message);
    }
    if (dialog)
      cards.set(dialogId, withPreview(dialog, message.position, message));
    queueReceipt(message, "DELIVERED");
  }

  function revoke(id: string) {
    revoked.add(id);
    accessRevision++;
    cards.delete(id);
    order.value = order.value.filter((dialogId) => dialogId !== id);
    groups.delete(id);
    for (const clientId of feeds.get(id)?.pending.keys() ?? [])
      clearSendTimer(clientId);
    feeds.delete(id);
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
      if (!live()) return;
      // A membership change can invalidate any page in this snapshot.
      if (startedAt !== accessRevision) continue;
      for (const id of cards.keys()) if (!snapshot.has(id)) revoke(id);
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
        if (!authFailure(cause)) listProblem.value = problem(cause);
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
    const previous = activeFeed.value;
    if (previous) previous.busy = false;
    selection++;
    activeId.value = id;
    watchTyping();
    if (!id) return;
    accessNotice.value = "";
    if (!cards.has(id)) return;
    if (!feeds.has(id))
      feeds.set(id, {
        messages: new Map(),
        historyStatuses: new Map(),
        refreshStatuses: false,
        pending: new Map(),
        loaded: false,
        busy: false,
        problem: null,
        retryCursor: null,
      });
    const feed = feeds.get(id)!;
    if (
      !feed.loaded ||
      feed.refreshStatuses ||
      feed.retryCursor ||
      feed.problem
    )
      void readHistory(feed.retryCursor);
    else if (cards.get(id)?.kind === "GROUP") void refreshGroupDetails(id);
  }

  async function openDirect(peerId: string) {
    if (!live()) return false;
    try {
      const { dialog } = await http.direct(peerId);
      if (!live()) return false;
      rememberCard(dialog);
      select(dialog.dialogId);
      void refreshList();
      return true;
    } catch (cause) {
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
    const current = ++selection;
    const relevant = () =>
      live() && current === selection && feeds.get(id) === feed;
    feed.busy = true;
    feed.problem = null;
    const seen = new Set<string>();
    try {
      do {
        feed.retryCursor = next;
        if (next) seen.add(next);
        const [page, detail] = await Promise.all([
          http.history(id, next),
          next ? null : http.detail(id),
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
      } while (next);
      feed.loaded = true;
      feed.retryCursor = null;
      return true;
    } catch (cause) {
      if (!relevant() || authFailure(cause)) return false;
      if (accessLost(cause)) revoke(id);
      else if (next && !restart && staleCursor(cause))
        return readHistory(null, true);
      else feed.problem = problem(cause);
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
    feed.pending.delete(entry.request.clientMessageId);
    mergeMessage(message);
  }

  async function settleSend(
    id: string,
    entry: PendingMessage,
    messageId: string,
  ) {
    const clientId = entry.request.clientMessageId;
    if (settlingSends.has(clientId)) return;
    settlingSends.add(clientId);
    try {
      const message = await http.readMessage(id, messageId);
      applySendResult(id, entry, message);
    } catch (cause) {
      if (!authFailure(cause)) void sync();
    } finally {
      settlingSends.delete(clientId);
    }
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
    try {
      const transport =
        entry.transport === "http" || !realtime.canSend ? "http" : "ws";
      if (transport === "http" && entry.transport === "ws") {
        if (syncTask) await syncTask;
        if (!relevant() || entry.status !== "sending") return;
        const reconciled = await sync();
        if (!relevant() || entry.status !== "sending") return;
        if (!reconciled) {
          entry.status = "retry";
          entry.problem = syncProblem.value ?? {
            text: "не удалось проверить исход отправки.",
            retryAt: 0,
          };
          return;
        }
      }
      entry.transport = transport;
      if (transport === "http") {
        const { message } = await http.send(id, entry.request);
        applySendResult(id, entry, message);
        return;
      }
      await realtime.command("message.send.v1", {
        dialogId: id,
        ...entry.request,
        attachmentIds: [],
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

  function send(id: string, text: string) {
    const feed = feeds.get(id);
    if (!feed || !live()) return;
    if (activeId.value === id) typing.stop();
    const request = Object.freeze({ clientMessageId: newCommandId(), text });
    const pending = reactive<PendingMessage>({
      request,
      status: "sending",
      createdAt: new Date().toISOString(),
    });
    feed.pending.set(request.clientMessageId, pending);
    setDraft(id, "");
    void attemptSend(id, pending);
    return request.clientMessageId;
  }

  function retrySend(id: string, clientMessageId: string) {
    const entry = feeds.get(id)?.pending.get(clientMessageId);
    if (entry?.status === "retry") void attemptSend(id, entry);
  }

  function editFailedSend(id: string, clientMessageId: string) {
    const feed = feeds.get(id);
    const entry = feed?.pending.get(clientMessageId);
    if (!feed || entry?.status !== "failed" || drafts.get(id)?.trim()) return;
    setDraft(id, entry.request.text);
    feed.pending.delete(clientMessageId);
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

  async function runGroup(scope: string, action?: GroupAction) {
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

  function applyEvents(items: SyncEntry[], countIncoming: boolean) {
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
              newByDialog
                .get(event.dialogId)!
                .set(event.message.messageId, event.message.position);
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

  async function drainSync() {
    const countIncoming = cursor !== null && recovery !== "replay";
    let more: boolean;
    do {
      const page = await http.sync(cursor);
      if (!live()) return;
      if (page.hasMore && page.cursor === cursor)
        throw new Error("sync cursor did not advance");
      applyEvents(page.items, countIncoming);
      cursor = page.cursor;
      more = page.hasMore;
    } while (more);
  }

  function sync(): Promise<boolean> {
    if (!live() || !navigator.onLine) return Promise.resolve(false);
    if (syncTask) {
      syncRequested = true;
      return syncTask;
    }
    window.clearTimeout(syncTimer);
    syncTimer = undefined;
    syncRequested = false;
    syncTask = runSync().then((success) => {
      syncTask = null;
      if (!live() || !navigator.onLine) return success;
      if (success && syncRequested) void sync();
      else if (!success || (!realtime.canSend && !document.hidden)) {
        const delay = Math.max(
          syncInterval,
          (syncProblem.value?.retryAt ?? 0) - Date.now(),
        );
        syncTimer = window.setTimeout(
          () => {
            if (!success || !document.hidden) void sync();
          },
          Math.min(delay, 2_147_483_647),
        );
      }
      return success;
    });
    return syncTask;
  }

  async function runSync() {
    if (!canRetry(syncProblem.value)) return false;
    try {
      let restarted = false;
      while (live()) {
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
          await drainSync();
        } catch (cause) {
          if (!cursor || restarted || !staleCursor(cause)) throw cause;
          restarted = true;
          cursor = null;
          recovery = "replay";
          continue;
        }
        if (!live()) return false;
        if (recovery === "replay") {
          recovery = "snapshot";
          continue;
        }
        if (needsList || socketLost) {
          needsList = false;
          socketLost = false;
          await refreshList();
          if (listProblem.value) {
            needsList = true;
            throw listProblem.value;
          }
        }
        if (activeFeed.value?.refreshStatuses && !activeFeed.value.busy)
          await readHistory(null);
        break;
      }
      syncProblem.value = null;
      syncInterval = SYNC_INTERVAL;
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
      syncInterval = Math.min(MAX_SYNC_INTERVAL, syncInterval * 2);
      return false;
    }
  }

  function refreshOnReturn() {
    watchTyping();
    if (document.hidden || !navigator.onLine) return;
    realtime.connect();
    void sync();
    scheduleReceipts();
  }

  function start(userId: string) {
    if (ownerId || controller.signal.aborted) return;
    ownerId = userId;
    loadDrafts();
    document.addEventListener("visibilitychange", refreshOnReturn);
    window.addEventListener("online", refreshOnReturn);
    void refreshList();
    void sync();
    realtime.connect();
  }

  function stop() {
    controller.abort();
    realtime.stop();
    window.clearTimeout(syncTimer);
    window.clearTimeout(receiptTimer);
    for (const id of sendTimers.keys()) clearSendTimer(id);
    document.removeEventListener("visibilitychange", refreshOnReturn);
    window.removeEventListener("online", refreshOnReturn);
    select(null);
    cards.clear();
    order.value = [];
    groups.clear();
    feeds.clear();
    receipts.clear();
    pendingReceipts.clear();
    submittedReceipts.clear();
    settlingSends.clear();
    deleted.clear();
    profiles.clear();
    drafts.clear();
    newByDialog.clear();
    visibleThrough.clear();
    groupOperations.clear();
    events.clear();
    revoked.clear();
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
    peerTyping: typing.peerTyping,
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
    markRead(message: Message) {
      clearNewThrough(message.dialogId, message.position);
      queueReceipt(message, "READ");
    },
    refreshList,
    refreshSync: sync,
    refreshGroupDetails,
    select,
    openDirect,
    readHistory,
    send,
    retrySend,
    editFailedSend,
    rememberProfile,
    runGroup,
    authFailure,
  };
}
