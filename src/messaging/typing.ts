import { ref } from "vue";

import type { TypingFrame } from "./realtime";

const WATCH_DELAY = 275;
const REFRESH_INTERVAL = 3000;
const IDLE_TIMEOUT = 4000;
const MAX_TTL = 5000;
const MAX_PEER_LEASES = 32;

export function createTyping(
  publish: (type: TypingFrame, dialogId: string | null) => boolean,
) {
  const peerTyping = ref(false);
  const peerLeases = new Map<string, number>();
  let dialogId: string | null = null;
  let watchedDialog: string | null = null;
  let watchTimer: number | undefined;
  let idleTimer: number | undefined;
  let expiryTimer: number | undefined;
  let composing = false;
  let published = false;
  let lastStart = -Infinity;

  function updateIndicator() {
    window.clearTimeout(expiryTimer);
    const now = performance.now();
    let nearest = Infinity;
    for (const [lease, expires] of peerLeases) {
      if (expires <= now) peerLeases.delete(lease);
      else nearest = Math.min(nearest, expires);
    }
    peerTyping.value = peerLeases.size > 0;
    if (peerTyping.value)
      expiryTimer = window.setTimeout(updateIndicator, nearest - now);
  }

  function start() {
    if (!dialogId || dialogId !== watchedDialog) return;
    const now = performance.now();
    if (now - lastStart < REFRESH_INTERVAL) return;
    if (publish("typing.started.v1", dialogId)) {
      lastStart = now;
      published = true;
    }
  }

  function stop() {
    window.clearTimeout(idleTimer);
    composing = false;
    if (published) publish("typing.stopped.v1", dialogId);
    published = false;
  }

  function select(next: string | null) {
    if (next === dialogId) return;
    stop();
    window.clearTimeout(watchTimer);
    peerLeases.clear();
    updateIndicator();
    lastStart = -Infinity;
    dialogId = next;
    if (!next) {
      if (watchedDialog) publish("typing.watch.v1", null);
      watchedDialog = null;
      return;
    }
    watchTimer = window.setTimeout(() => {
      watchedDialog = publish("typing.watch.v1", next) ? next : null;
      if (composing) start();
    }, WATCH_DELAY);
  }

  return {
    peerTyping,
    select,
    stop,
    input(hasText: boolean) {
      if (!hasText || !dialogId) {
        stop();
        return;
      }
      composing = true;
      start();
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(stop, IDLE_TIMEOUT);
    },
    receive(payload: {
      dialogId?: string;
      leaseId?: string;
      state?: string;
      expiresInMs?: number;
    }) {
      const { dialogId: target, leaseId, state, expiresInMs } = payload;
      if (target !== dialogId || !leaseId) return;
      if (state === "STOPPED") peerLeases.delete(leaseId);
      else if (
        state === "STARTED" &&
        typeof expiresInMs === "number" &&
        Number.isFinite(expiresInMs) &&
        expiresInMs > 0 &&
        (peerLeases.has(leaseId) || peerLeases.size < MAX_PEER_LEASES)
      ) {
        peerLeases.set(
          leaseId,
          performance.now() + Math.min(expiresInMs, MAX_TTL),
        );
      }
      updateIndicator();
    },
  };
}
