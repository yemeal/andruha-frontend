import {
  ApiError,
  authenticated,
  type Banner,
  type PublicProfile,
} from "../api";
import type {
  Attachment,
  BannerCrop,
  DownloadTicket,
  MediaVariant,
} from "./media";

const prefix = "/api/v1/dialogues";
const view = "groups-v1";
const messageView = "tombstones-v1";
const receiptView = "watermarks-v1";
const READERS_PAGE_SIZE = 20;
const HISTORY_PAGE_SIZE = 100;
export const MAX_MESSAGE_LENGTH = 4096;
export const MAX_GROUP_TITLE_LENGTH = 128;
export const MAX_GROUP_DESCRIPTION_LENGTH = 500;
export const MAX_INITIAL_MEMBERS = 999;
export const PROFILE_BATCH_SIZE = 100;

export type Message = {
  isDeleted?: false;
  messageId: string;
  dialogId: string;
  senderId: string;
  clientMessageId: string;
  text: string | null;
  attachmentIds: string[];
  attachments?: Attachment[];
  position: number;
  version: number;
  sentAt: string;
  editedAt: string | null;
  isEdited: boolean;
  deliveryStatus?: "SENT" | "DELIVERED" | "READ";
};

type MessageTombstone = Pick<
  Message,
  "messageId" | "dialogId" | "position" | "version"
> & { isDeleted: true };

export type MessageSnapshot = Message | MessageTombstone;

export type Dialog = {
  dialogId: string;
  kind: "DIRECT" | "SAVED" | "GROUP";
  participantIds: string[];
  createdAt: string;
  lastPosition: number;
  lastMessage: Message | null;
  group?: Group;
};

export type DialogSnapshot = Omit<Dialog, "lastMessage"> & {
  lastMessage: MessageSnapshot | null;
};

export type GroupProfileChange = {
  title?: string;
  description?: string | null;
  avatarObjectId?: string | null;
  avatarSourceId?: string | null;
  avatarCrop?: BannerCrop | null;
  banner?: Banner | null;
  bannerSourceId?: string | null;
  bannerCrop?: BannerCrop | null;
};

export type Group = GroupProfileChange &
  Pick<Dialog, "dialogId" | "createdAt" | "participantIds"> & {
    kind: "GROUP";
    title: string;
    ownerId: string;
    version: number;
    avatarObjectId: string | null;
    lastMemberAddedAt?: string;
  };

type Page<T> = { items: T[]; nextCursor: string | null };

export type SharedKind = "media" | "file" | "link";
export type SharedItem = Pick<
  Message,
  "messageId" | "position" | "version" | "senderId" | "sentAt"
> & {
  kind: SharedKind;
  ordinal: number;
  objectId: string | null;
  attachment: Attachment | null;
  url: string | null;
};
export type LinkPreview = {
  publisher?: string;
  player?: string;
  embedded?: boolean;
  site: string;
  title: string;
  description: string;
  cover: string | null;
};
export type ReceiptKind = "DELIVERED" | "READ";
export type MessageReader = { readerId: string; statusVersion: number };
export type ReceiptCheckpoint = { messageId: string; position: number };
export type ReceiptWatermark = {
  dialogId: string;
  readerId: string;
  statusVersion: number;
  deliveredThrough: ReceiptCheckpoint | null;
  readThrough: ReceiptCheckpoint | null;
};
export type SyncEntry = {
  sequence: number;
  eventId: string;
  type: string;
  dialogId: string;
  message: MessageSnapshot | null;
  receipt?: ReceiptWatermark | null;
  sendRejection?: { clientMessageId: string; code: string } | null;
  sendConfirmation?: { clientMessageId: string };
};
export type SyncPage = { items: SyncEntry[]; cursor: string; hasMore: boolean };

export type SendRequest = Readonly<{
  clientMessageId: string;
  text: string | null;
  attachmentIds?: readonly string[];
}>;
export type MessageAction = Readonly<
  { dialogId: string; messageId: string } & (
    { type: "edit"; text: string | null; version: number } | { type: "delete" }
  )
>;

type MembershipAction =
  | Readonly<{ type: "create"; title: string; memberIds: readonly string[] }>
  | Readonly<{ type: "add" | "remove"; dialogId: string; userId: string }>
  | Readonly<{ type: "leave"; dialogId: string }>;

type GroupMetadataAction =
  | Readonly<{ type: "rename"; dialogId: string; title: string }>
  | Readonly<{ type: "avatar"; dialogId: string; objectId: string | null }>
  | Readonly<{ type: "transfer"; dialogId: string; userId: string }>;

export type GroupAction = MembershipAction | GroupMetadataAction;

function messagePath(id: string, messageId: string) {
  return `${prefix}/${id}/messages/${messageId}`;
}

function query(cursor: string | null, includeView = false) {
  const params = new URLSearchParams({ messageView });
  if (includeView) params.set("view", view);
  if (cursor) params.set("cursor", cursor);
  return params.size ? "?" + params.toString() : "";
}

export function messagingHttp(signal: AbortSignal) {
  function call(path: string, init?: RequestInit) {
    return authenticated(path, { ...init, signal: init?.signal ?? signal });
  }

  async function json<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await call(path, init);
    return response.json();
  }

  return {
    list: (cursor: string | null) =>
      json<Page<DialogSnapshot>>(prefix + "/" + query(cursor, true)),
    detail: (id: string) =>
      json<DialogSnapshot>(
        prefix + "/" + id + query(null, true) + "&includeProfiles=false",
      ),
    history: (id: string, cursor: string | null) => {
      const params = new URLSearchParams({
        limit: String(HISTORY_PAGE_SIZE),
        messageView,
        receiptView,
      });
      if (cursor) params.set("cursor", cursor);
      return json<Page<MessageSnapshot>>(
        prefix + "/" + id + "/messages?" + params.toString(),
      );
    },
    shared: (
      id: string,
      type: SharedKind,
      cursor: string | null,
      signal: AbortSignal,
    ) => {
      const params = new URLSearchParams({ type, limit: "30" });
      if (cursor) params.set("cursor", cursor);
      return json<Page<SharedItem>>(`${prefix}/${id}/shared?${params}`, {
        signal,
        cache: "no-store",
      });
    },
    linkPreview: (
      id: string,
      messageId: string,
      version: number,
      ordinal: number,
      signal: AbortSignal,
    ) =>
      json<LinkPreview>(`${prefix}/${id}/link-previews/request`, {
        method: "POST",
        body: JSON.stringify({ messageId, version, ordinal }),
        signal,
        cache: "no-store",
      }),
    direct: (peerId: string, signal?: AbortSignal) =>
      json<{ dialog: DialogSnapshot; created: boolean }>(
        prefix + "/direct" + query(null),
        {
          method: "POST",
          body: JSON.stringify({ peerId }),
          signal,
        },
      ),
    saved: () =>
      json<{ dialog: DialogSnapshot; created: boolean }>(
        prefix + "/saved" + query(null),
        {
          method: "POST",
        },
      ),
    readMessage: (id: string, messageId: string) =>
      json<MessageSnapshot>(messagePath(id, messageId) + query(null)),
    attachmentDownload: (
      id: string,
      messageId: string,
      objectId: string,
      signal: AbortSignal,
      variant: MediaVariant = "original",
    ) =>
      json<DownloadTicket>(
        messagePath(id, messageId) +
          `/attachments/${objectId}/download` +
          (variant === "original" ? "" : `?variant=${variant}`),
        { signal, cache: "no-store" },
      ),
    thumbnailTickets: (
      id: string,
      items: { messageId: string; objectId: string }[],
    ) =>
      json<(DownloadTicket | { code: string })[]>(
        `${prefix}/${id}/attachments/thumbnails`,
        {
          method: "POST",
          body: JSON.stringify(items),
          cache: "no-store",
        },
      ),
    avatarDownload: (id: string, signal: AbortSignal) =>
      json<DownloadTicket>(`${prefix}/${id}/avatar/download`, {
        signal,
        cache: "no-store",
      }),
    groupBannerDownload: (id: string, objectId: string, signal: AbortSignal) =>
      json<DownloadTicket>(
        `${prefix}/${id}/banner/download?objectId=${encodeURIComponent(objectId)}`,
        { signal, cache: "no-store" },
      ),
    groupSourceDownload: (
      id: string,
      kind: "avatar" | "banner",
      signal: AbortSignal,
    ) =>
      json<DownloadTicket>(`${prefix}/${id}/${kind}/source/download`, {
        signal,
        cache: "no-store",
      }),
    saveGroupProfile: (
      id: string,
      patch: GroupProfileChange,
      key: string,
      signal: AbortSignal,
    ) =>
      json<Group>(`${prefix}/${id}/group`, {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify(patch),
        signal,
      }),
    readers: (id: string, messageId: string, cursor: string | null) => {
      const params = new URLSearchParams({ limit: String(READERS_PAGE_SIZE) });
      if (cursor) params.set("cursor", cursor);
      return json<Page<MessageReader>>(
        messagePath(id, messageId) + "/readers?" + params.toString(),
      );
    },
    changeMessage(action: MessageAction, key: string) {
      const path = messagePath(action.dialogId, action.messageId);
      const headers = { "Idempotency-Key": key };
      if (action.type === "delete")
        return json<MessageTombstone>(path, { method: "DELETE", headers });
      return json<MessageSnapshot>(path, {
        method: "PATCH",
        headers: { ...headers, "If-Match": `"${action.version}"` },
        body: JSON.stringify({ text: action.text }),
      });
    },
    profiles: (ids: string[]) =>
      json<PublicProfile[]>("/api/v1/profiles/batch", {
        method: "POST",
        body: JSON.stringify({ user_ids: ids }),
      }),
    async group(action: GroupAction, key: string): Promise<Group | null> {
      const headers = { "Idempotency-Key": key };
      if (action.type === "create") {
        return json<Group>(prefix + "/groups", {
          method: "POST",
          headers,
          body: JSON.stringify({
            title: action.title,
            initialMemberIds: action.memberIds,
          }),
        });
      }
      const path = prefix + "/" + action.dialogId;
      if (action.type === "avatar") {
        return json<Group>(
          path + "/avatar",
          action.objectId
            ? {
                method: "PUT",
                headers,
                body: JSON.stringify({ objectId: action.objectId }),
              }
            : { method: "DELETE", headers },
        );
      }
      if (action.type === "rename") {
        return json<Group>(path + "/group", {
          method: "PATCH",
          headers,
          body: JSON.stringify({ title: action.title }),
        });
      }
      if (action.type === "transfer") {
        return json<Group>(path + "/ownership", {
          method: "POST",
          headers,
          body: JSON.stringify({ newOwnerId: action.userId }),
        });
      }
      if (action.type === "add") {
        return json<Group>(path + "/members", {
          method: "POST",
          headers,
          body: JSON.stringify({ userId: action.userId }),
        });
      }
      if (action.type === "remove") {
        await call(path + "/members/" + action.userId, {
          method: "DELETE",
          headers,
        });
      } else {
        await call(path + "/leave", { method: "POST", headers });
      }
      return null;
    },
  };
}

export function newCommandId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = Date.now();
  for (let index = 5; index >= 0; index--) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function staleCursor(cause: unknown) {
  return (
    cause instanceof ApiError &&
    ((cause.status === 400 && cause.code === "invalid_cursor") ||
      (cause.status === 410 && cause.code === "full_resync_required"))
  );
}

export function accessLost(cause: unknown) {
  return (
    cause instanceof ApiError &&
    cause.status === 404 &&
    cause.code === "not_found"
  );
}

export function temporary(cause: unknown) {
  return (
    !(cause instanceof ApiError) ||
    cause.status === 0 ||
    cause.status === 408 ||
    cause.status === 429 ||
    cause.status >= 500
  );
}

export function messagesError(cause: unknown) {
  if (!(cause instanceof ApiError))
    return "не удалось получить ответ. попробуй ещё раз.";
  if (accessLost(cause)) return "диалог больше недоступен.";
  if (cause.status === 404) return "ресурс переписки недоступен.";
  if (cause.status === 403) return "для этого действия нет доступа.";
  if (
    cause.code === "attachment_validation_unavailable" ||
    cause.code === "media_not_available"
  )
    return "вложения временно недоступны. попробуй ещё раз.";
  if (cause.code === "attachment_not_usable")
    return "вложение недоступно. выбери файл заново.";
  const conflicts: Record<string, string> = {
    owner_protected:
      "владелец может выйти после передачи владения. исключить владельца нельзя.",
    user_not_registered: "регистрация пользователя ещё не завершена.",
    send_conflict:
      "у сообщения произошёл конфликт отправки. исправь и отправь его заново.",
    membership_conflict:
      "операция с участником уже выполнена с другими данными. обнови состав.",
    group_create_conflict:
      "группа уже создана с другими данными. обнови список.",
  };
  if (cause.status === 409)
    return (
      conflicts[cause.code] ??
      "состояние изменилось. обнови данные и попробуй снова."
    );
  if (cause.status === 422) return "проверь данные в форме.";
  if (cause.retryAt > Date.now()) return "подождите перед повтором.";
  if (cause.status === 0) return cause.message;
  if (temporary(cause))
    return "переписка временно недоступна. попробуй ещё раз.";
  return "не удалось выполнить действие.";
}
