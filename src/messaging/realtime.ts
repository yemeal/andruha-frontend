import { ApiError, getCurrentUser, refreshSession } from "../api";

const COMMAND_TIMEOUT = 10000;
const MAX_RECONNECT_DELAY = 15000;

type Frame = {
  type: string;
  requestId?: string;
  eventId?: string;
  payload?: {
    sendAvailable?: boolean;
    receiptsAvailable?: boolean;
    typingAvailable?: boolean;
    clientMessageId?: string;
    messageId?: string;
    code?: string;
    retryable?: boolean;
    retryAfterMs?: number;
    dialogId?: string;
    userId?: string;
    leaseId?: string;
    state?: string;
    expiresInMs?: number;
  };
};

export type TypingFrame =
  "typing.watch.v1" | "typing.started.v1" | "typing.stopped.v1";

export function createRealtime(handlers: {
  ready: () => void;
  disconnected: () => void;
  notice: (frame: Frame) => void;
  authFailure: (cause: unknown) => boolean;
}) {
  let socket: WebSocket | undefined;
  let ready = false;
  let sendAvailable = false;
  let receiptsAvailable = false;
  let typingAvailable = false;
  let stopped = false;
  let reconnectDelay = 500;
  let reconnectTimer: number | undefined;
  let handshakeTimer: number | undefined;
  let refreshing = false;
  const commands = new Map<string, (error?: ApiError) => void>();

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
      let frame: Frame;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!frame || typeof frame.type !== "string") return;
      if (frame.type === "connection.ready.v1") {
        window.clearTimeout(handshakeTimer);
        ready = true;
        // Legacy gateways can announce a notification-only connection.
        sendAvailable = frame.payload?.sendAvailable === true;
        receiptsAvailable = frame.payload?.receiptsAvailable === true;
        typingAvailable = frame.payload?.typingAvailable === true;
        reconnectDelay = 500;
        handlers.ready();
      } else if (frame.type === "auth.expiring.v1") {
        void renew();
      } else if (
        frame.type === "command.accepted.v1" ||
        frame.type === "error.v1"
      ) {
        const complete = frame.requestId && commands.get(frame.requestId);
        if (complete) {
          const error =
            frame.type === "error.v1"
              ? new ApiError(
                  frame.payload?.retryable ? 503 : 422,
                  frame.payload?.code ?? "command.invalid",
                  "",
                  Date.now() + (frame.payload?.retryAfterMs ?? 0),
                )
              : undefined;
          complete(error);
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

  return {
    connect,
    get ready() {
      return ready && socket?.readyState === WebSocket.OPEN;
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
    typing(type: TypingFrame, dialogId: string | null) {
      const current = socket;
      if (!ready || !typingAvailable || current?.readyState !== WebSocket.OPEN)
        return false;
      try {
        current.send(JSON.stringify({ type, payload: { dialogId } }));
        return true;
      } catch {
        return false;
      }
    },
    command(type: "message.send.v1" | "receipt.advance.v1", payload: object) {
      return new Promise<void>((resolve, reject) => {
        const current = socket;
        if (!ready || current?.readyState !== WebSocket.OPEN) {
          reject(unavailable());
          return;
        }
        const requestId = crypto.randomUUID();
        const timeout = window.setTimeout(
          () => complete(unavailable()),
          COMMAND_TIMEOUT,
        );
        function complete(error?: ApiError) {
          window.clearTimeout(timeout);
          commands.delete(requestId);
          if (error) reject(error);
          else resolve();
        }
        commands.set(requestId, complete);
        try {
          current.send(JSON.stringify({ type, requestId, payload }));
        } catch {
          complete(unavailable());
        }
      });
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
