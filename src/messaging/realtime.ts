import { ApiError, getCurrentUser, refreshSession } from "../api";
import type { SyncPage } from "./http";

const COMMAND_TIMEOUT = 10000;
const MAX_RECONNECT_DELAY = 15000;

export type PresencePayload = {
  userId?: string;
  online?: boolean;
  lastSeenAt?: number | null;
  expiresInMs?: number;
};

export type RealtimeFrame = {
  type: string;
  requestId?: string;
  eventId?: string;
  payload?: PresencePayload & {
    syncAvailable?: boolean;
    cursor?: string;
    hasMore?: boolean;
    sendAvailable?: boolean;
    receiptsAvailable?: boolean;
    typingAvailable?: boolean;
    typingListAvailable?: boolean;
    typingGroupAvailable?: boolean;
    presenceAvailable?: boolean;
    presenceListAvailable?: boolean;
    clientMessageId?: string;
    messageId?: string;
    code?: string;
    retryable?: boolean;
    retryAfterMs?: number;
    dialogId?: string;
    leaseId?: string;
    state?: string;
    items?: PresencePayload[];
  };
};

export type TypingFrame =
  "typing.watch.v1" | "typing.started.v1" | "typing.stopped.v1";

export function createRealtime(handlers: {
  ready: () => void;
  disconnected: () => void;
  notice: (frame: RealtimeFrame) => void;
  authFailure: (cause: unknown) => boolean;
}) {
  let socket: WebSocket | undefined;
  let ready = false;
  let syncAvailable = false;
  let sendAvailable = false;
  let receiptsAvailable = false;
  let typingAvailable = false;
  let typingListAvailable = false;
  let typingGroupAvailable = false;
  let presenceAvailable = false;
  let presenceListAvailable = false;
  let stopped = false;
  let reconnectDelay = 500;
  let reconnectTimer: number | undefined;
  let handshakeTimer: number | undefined;
  let refreshing = false;
  const commands = new Map<
    string,
    (result: RealtimeFrame | ApiError) => void
  >();

  function unavailable() {
    return new ApiError(503, "transport.unavailable", "");
  }

  function reconnect() {
    if (
      stopped ||
      refreshing ||
      !navigator.onLine ||
      reconnectTimer !== undefined
    )
      return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = undefined;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY);
  }

  async function renew() {
    if (stopped || refreshing) return;
    refreshing = true;
    try {
      await refreshSession();
      if (!stopped) socket?.close();
    } catch (cause) {
      if (!stopped) handlers.authFailure(cause);
    } finally {
      refreshing = false;
      if (!socket) reconnect();
    }
  }

  function connect() {
    if (stopped || socket || refreshing || !navigator.onLine) return;
    window.clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    const url = new URL("/ws", window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const connection = new WebSocket(url);
    socket = connection;
    handshakeTimer = window.setTimeout(
      () => connection.close(),
      COMMAND_TIMEOUT,
    );
    connection.addEventListener("message", (event) => {
      if (socket !== connection || stopped || typeof event.data !== "string")
        return;
      let frame: RealtimeFrame;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!frame || typeof frame.type !== "string") return;
      if (frame.type === "connection.ready.v1") {
        window.clearTimeout(handshakeTimer);
        ready = true;
        syncAvailable = frame.payload?.syncAvailable === true;
        sendAvailable = frame.payload?.sendAvailable === true;
        receiptsAvailable = frame.payload?.receiptsAvailable === true;
        typingAvailable = frame.payload?.typingAvailable === true;
        typingListAvailable = frame.payload?.typingListAvailable === true;
        typingGroupAvailable = frame.payload?.typingGroupAvailable === true;
        presenceAvailable = frame.payload?.presenceAvailable === true;
        presenceListAvailable = frame.payload?.presenceListAvailable === true;
        reconnectDelay = 500;
        handlers.ready();
      } else if (frame.type === "auth.expiring.v1") {
        void renew();
      } else if (
        frame.type === "sync.page.v1" ||
        frame.type === "command.accepted.v1" ||
        frame.type === "error.v1"
      ) {
        const complete = frame.requestId && commands.get(frame.requestId);
        if (complete) {
          if (frame.type !== "error.v1") return complete(frame);
          const code = frame.payload?.code ?? "command.invalid";
          const status =
            code === "invalid_cursor"
              ? 400
              : code === "full_resync_required"
                ? 410
                : frame.payload?.retryable
                  ? 503
                  : 422;
          complete(
            new ApiError(
              status,
              code,
              "",
              Date.now() + (frame.payload?.retryAfterMs ?? 0),
            ),
          );
        }
      } else handlers.notice(frame);
    });
    connection.addEventListener("close", (event) => {
      if (socket !== connection) return;
      window.clearTimeout(handshakeTimer);
      const hadSession = ready;
      socket = undefined;
      ready = false;
      for (const complete of commands.values()) complete(unavailable());
      if (stopped) return;
      handlers.disconnected();
      if (event.code === 4401) void renew();
      else if (!hadSession && event.code === 1006 && reconnectDelay === 500)
        void getCurrentUser().catch((cause) => {
          if (!stopped) handlers.authFailure(cause);
        });
      reconnect();
    });
  }

  function sendControl(frame: object, available: boolean) {
    const current = socket;
    if (!ready || !available || current?.readyState !== WebSocket.OPEN)
      return false;
    try {
      current.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  function request(
    type: string,
    payload: object,
    available: boolean,
    reply: string,
  ) {
    return new Promise<RealtimeFrame>((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = window.setTimeout(
        () => complete(unavailable()),
        COMMAND_TIMEOUT,
      );
      function complete(result: RealtimeFrame | ApiError) {
        window.clearTimeout(timeout);
        commands.delete(requestId);
        if (result instanceof ApiError) reject(result);
        else if (result.type !== reply) reject(unavailable());
        else resolve(result);
      }
      commands.set(requestId, complete);
      if (!sendControl({ type, requestId, payload }, available))
        complete(unavailable());
    });
  }

  return {
    connect,
    get ready() {
      return ready && socket?.readyState === WebSocket.OPEN;
    },
    get canSync() {
      return this.ready && syncAvailable;
    },
    get canSend() {
      return this.ready && sendAvailable;
    },
    get canSendReceipts() {
      return this.canSend && receiptsAvailable;
    },
    get canType() {
      return this.ready && typingAvailable;
    },
    get canWatchTypingList() {
      return this.canType && typingListAvailable;
    },
    get canTypeInGroups() {
      return this.canType && typingGroupAvailable;
    },
    get canWatchPresence() {
      return this.ready && presenceAvailable;
    },
    get canWatchListPresence() {
      return this.canWatchPresence && presenceListAvailable;
    },
    typing(
      type: TypingFrame,
      dialogId: string | null,
      includeList?: boolean,
      groupRevision?: number,
    ) {
      return sendControl(
        {
          type,
          payload: {
            dialogId,
            includeList: typingListAvailable ? includeList : undefined,
            groupRevision: typingGroupAvailable ? groupRevision : undefined,
          },
        },
        typingAvailable,
      );
    },
    presence(requestId: string, dialogId: string | null, memberIds?: string[]) {
      return sendControl(
        {
          type: "presence.watch.v1",
          requestId,
          payload: { dialogId, memberIds },
        },
        presenceAvailable,
      );
    },
    listPresence(requestId: string, dialogIds: readonly string[]) {
      return sendControl(
        { type: "presence.list.watch.v1", requestId, payload: { dialogIds } },
        presenceListAvailable,
      );
    },
    async sync(cursor: string | null): Promise<SyncPage> {
      const { payload } = await request(
        "sync.request.v1",
        { cursor },
        syncAvailable,
        "sync.page.v1",
      );
      if (
        !Array.isArray(payload?.items) ||
        typeof payload.cursor !== "string" ||
        !payload.cursor ||
        typeof payload.hasMore !== "boolean"
      )
        throw unavailable();
      return payload as SyncPage;
    },
    async command(
      type: "message.send.v1" | "receipt.advance.v1",
      payload: object,
    ) {
      const available =
        type === "receipt.advance.v1" ? this.canSendReceipts : this.canSend;
      await request(type, payload, available, "command.accepted.v1");
    },
    stop() {
      stopped = true;
      ready = false;
      window.clearTimeout(handshakeTimer);
      window.clearTimeout(reconnectTimer);
      for (const complete of commands.values()) complete(unavailable());
      socket?.close();
      socket = undefined;
    },
  };
}
