import { shallowReactive } from "vue";

import type { TypingFrame } from "./realtime";

const WATCH_DELAY = 275;
const REFRESH_INTERVAL = 3000;
const IDLE_TIMEOUT = 4000;
const MAX_TTL = 5000;
const MAX_PEER_LEASES = 32;
type Lease = { userId: string; expiresAt: number };

export function createTyping(
  publish: (
    type: TypingFrame,
    dialogId: string | null,
    includeList?: boolean,
    groupRevision?: number,
  ) => boolean,
) {
  const usersByDialog = shallowReactive(new Map<string, readonly string[]>());
  const leasesByDialog = new Map<string, Map<string, Lease>>();
  let watchingList = false;
  let groupRevision: number | undefined;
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
    for (const [id, leases] of leasesByDialog) {
      const users = new Set<string>();
      for (const [leaseId, { userId, expiresAt }] of leases) {
        if (expiresAt <= now) leases.delete(leaseId);
        else {
          users.add(userId);
          nearest = Math.min(nearest, expiresAt);
        }
      }
      if (users.size === 0) {
        leasesByDialog.delete(id);
        usersByDialog.delete(id);
      } else {
        const next = [...users];
        const previous = usersByDialog.get(id);
        if (
          previous?.length !== next.length ||
          next.some((userId, index) => userId !== previous[index])
        )
          usersByDialog.set(id, next);
      }
    }
    if (Number.isFinite(nearest))
      expiryTimer = window.setTimeout(
        updateIndicator,
        Math.ceil(nearest - now),
      );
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

  function select(next: string | null, includeList = false, revision?: number) {
    const listChanged = includeList !== watchingList;
    if (next === dialogId && !listChanged && revision === groupRevision) return;
    stop();
    window.clearTimeout(watchTimer);
    if (!includeList) {
      leasesByDialog.clear();
      usersByDialog.clear();
      window.clearTimeout(expiryTimer);
    } else if (dialogId && groupRevision !== undefined) {
      leasesByDialog.delete(dialogId);
      updateIndicator();
      usersByDialog.delete(dialogId);
    }
    lastStart = -Infinity;
    dialogId = next;
    watchingList = includeList;
    groupRevision = revision;
    if (!next) {
      if (watchedDialog || listChanged)
        publish("typing.watch.v1", null, includeList);
      watchedDialog = null;
      return;
    }
    watchTimer = window.setTimeout(() => {
      watchedDialog = publish("typing.watch.v1", next, includeList, revision)
        ? next
        : null;
      if (composing) start();
    }, WATCH_DELAY);
  }

  return {
    usersByDialog,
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
      userId: string;
      leaseId?: string;
      state?: string;
      expiresInMs?: number;
    }) {
      const { dialogId: target, userId, leaseId, state, expiresInMs } = payload;
      if (!target || (!watchingList && target !== dialogId) || !leaseId) return;
      const leases = leasesByDialog.get(target);
      if (state === "STOPPED") {
        if (leases?.get(leaseId)?.userId !== userId) return;
        leases.delete(leaseId);
      } else if (
        state === "STARTED" &&
        typeof expiresInMs === "number" &&
        Number.isFinite(expiresInMs) &&
        expiresInMs > 0 &&
        (!leases || leases.has(leaseId) || leases.size < MAX_PEER_LEASES)
      ) {
        const active = leases ?? new Map<string, Lease>();
        active.set(leaseId, {
          userId,
          expiresAt: performance.now() + Math.min(expiresInMs, MAX_TTL),
        });
        if (!leases) leasesByDialog.set(target, active);
      } else return;
      updateIndicator();
    },
  };
}
