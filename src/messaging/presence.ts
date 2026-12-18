import { reactive, ref, shallowRef } from "vue";
import { newCommandId } from "./http";
import type { PresencePayload, RealtimeFrame } from "./realtime";

export const MAX_VISIBLE_MEMBERS = 50;
const SUBSCRIBE_DELAY = 350;
const RETRY_DELAY = 1500;
const SNAPSHOT_WAIT_MS = 5000;
const MINUTE = 60_000;
const MAX_LEASE = 75_000;
const RECENT_DIALOGS = 50;

export type PresenceActivity = {
  online: boolean;
  lastSeenAt: number | null;
  expiresAt?: number;
};

type Scope = { dialogId: string; users: string[]; group: boolean };

export function createPresence(
  publish: (
    requestId: string,
    dialogId: string | null,
    members?: string[],
  ) => boolean,
) {
  const activities = shallowRef<ReadonlyMap<string, PresenceActivity>>(
    new Map(),
  );
  const clock = ref(Date.now());
  const pending = ref(false);
  const recent = new Map<string, Map<string, PresenceActivity>>();
  let current: Scope | null = null;
  let key = "";
  let inFlight: string | null = null;
  let subscribed = false;
  let retry = false;
  let requestTimer: number | undefined;
  let waitTimer: number | undefined;
  let clockTimer: number | undefined;

  // Пока подписка активна, статус актуален. После выхода даём ему минуту.
  // Повторный просмотр без ответа не продлевает срок и не отменяет TTL группы.
  function remember(scope: Scope) {
    const saved =
      recent.get(scope.dialogId) ?? new Map<string, PresenceActivity>();
    const deadline = performance.now() + MINUTE;
    for (const user of scope.users) {
      const activity = activities.value.get(user);
      if (activity)
        saved.set(user, {
          ...activity,
          expiresAt: Math.min(activity.expiresAt ?? deadline, deadline),
        });
      else saved.delete(user);
    }
    recent.delete(scope.dialogId);
    if (saved.size) recent.set(scope.dialogId, saved);
    if (recent.size > RECENT_DIALOGS)
      recent.delete(recent.keys().next().value!);
  }

  function restore(scope: Scope | null) {
    const visible = new Map<string, PresenceActivity>();
    if (!scope) return visible;
    const saved = recent.get(scope.dialogId);
    if (!saved) return visible;
    const now = performance.now();
    for (const user of scope.users) {
      const activity = saved.get(user);
      if (activity?.expiresAt !== undefined && activity.expiresAt > now)
        visible.set(user, activity);
      saved.delete(user);
    }
    if (!saved.size) recent.delete(scope.dialogId);
    return visible;
  }

  function updateClock() {
    window.clearTimeout(clockTimer);
    const now = performance.now();
    clock.value = Date.now();
    let remaining = Infinity;
    const valid = new Map<string, PresenceActivity>();
    for (const [user, activity] of activities.value) {
      if (activity.expiresAt !== undefined) {
        if (activity.expiresAt <= now) continue;
        remaining = Math.min(remaining, activity.expiresAt - now);
      }
      if (activity.lastSeenAt !== null) remaining = Math.min(remaining, MINUTE);
      valid.set(user, activity);
    }
    if (valid.size !== activities.value.size) activities.value = valid;
    if (Number.isFinite(remaining))
      clockTimer = window.setTimeout(updateClock, Math.ceil(remaining));
  }

  function request() {
    const scope = current;
    if (!scope) return;
    const id = newCommandId();
    if (publish(id, scope.dialogId, scope.group ? scope.users : undefined)) {
      inFlight = id;
      subscribed = !scope.group;
    } else finishWaiting();
  }

  // Ограничиваем только время показа скелетона. Поздний ответ всё ещё полезен.
  function finishWaiting() {
    window.clearTimeout(waitTimer);
    pending.value = false;
  }

  function select(scope: Scope | null) {
    const nextKey = scope ? JSON.stringify(scope) : "";
    if (nextKey === key) return;
    window.clearTimeout(requestTimer);
    finishWaiting();
    if (subscribed) publish(newCommandId(), null);
    if (current) remember(current);
    current = scope;
    key = nextKey;
    inFlight = null;
    subscribed = false;
    retry = false;
    activities.value = restore(scope);
    updateClock();
    if (scope) {
      pending.value = true;
      waitTimer = window.setTimeout(finishWaiting, SNAPSHOT_WAIT_MS);
      requestTimer = window.setTimeout(request, SUBSCRIBE_DELAY);
    }
  }

  function decode(
    item: PresencePayload,
    scope: Scope,
  ): PresenceActivity | undefined {
    if (
      !item ||
      typeof item.userId !== "string" ||
      !scope.users.includes(item.userId) ||
      typeof item.online !== "boolean"
    )
      return;
    const seen = item.lastSeenAt;
    const lastSeenAt =
      typeof seen === "number" &&
      Number.isSafeInteger(seen) &&
      seen > 0 &&
      seen <= 8.64e15
        ? seen
        : null;
    if (!item.online) return { online: false, lastSeenAt };
    if (!scope.group) return { online: true, lastSeenAt: null };
    const ttl = item.expiresInMs;
    if (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0) return;
    return {
      online: true,
      lastSeenAt: null,
      expiresAt: performance.now() + Math.min(ttl, MAX_LEASE),
    };
  }

  function receive(frame: RealtimeFrame) {
    const scope = current;
    const payload = frame.payload;
    if (!scope || !payload || payload.dialogId !== scope.dialogId) return;
    if (
      frame.type === "presence.snapshot.v1" &&
      inFlight &&
      frame.requestId === inFlight
    ) {
      inFlight = null;
      const next = new Map<string, PresenceActivity>();
      if (Array.isArray(payload.items)) {
        for (const item of payload.items.slice(0, MAX_VISIBLE_MEMBERS)) {
          const activity = decode(item, scope);
          if (activity && item.userId) next.set(item.userId, activity);
        }
      }
      if (!payload.retryable || next.size) activities.value = next;
      subscribed = !scope.group && next.size > 0;
      if (payload.retryable && !retry) {
        retry = true;
        requestTimer = window.setTimeout(request, RETRY_DELAY);
      } else finishWaiting();
      updateClock();
    } else if (
      frame.type === "presence.changed.v1" &&
      subscribed &&
      !inFlight &&
      payload.userId
    ) {
      const activity = decode(payload, scope);
      if (!activity) return;
      activities.value = new Map([[payload.userId, activity]]);
      updateClock();
    }
  }

  return {
    activities,
    clock,
    pending,
    select,
    receive,
    forget: (dialogId: string) => recent.delete(dialogId),
    clear: () => recent.clear(),
  };
}

export function createListPresence(
  publish: (requestId: string, dialogIds: readonly string[]) => boolean,
) {
  const online = reactive(new Set<string>());
  let scope: ReadonlyMap<string, string> = new Map();
  let users = new Set<string>();
  let selection = "";
  let requestId: string | undefined;
  let subscribed = false;
  let timer: number | undefined;
  let retries = 0;

  function request() {
    const id = newCommandId();
    subscribed = publish(id, [...scope.keys()]);
    requestId = subscribed ? id : undefined;
  }

  function select(next: ReadonlyMap<string, string>) {
    const key = [...next.keys()].sort().join(",");
    if (key === selection) return;
    window.clearTimeout(timer);
    selection = key;
    scope = next;
    users = new Set(next.values());
    requestId = undefined;
    retries = 0;
    for (const id of online) if (!users.has(id)) online.delete(id);
    if (next.size) timer = window.setTimeout(request, SUBSCRIBE_DELAY);
    else if (subscribed) {
      publish(newCommandId(), []);
      subscribed = false;
    }
  }

  function receive(frame: RealtimeFrame) {
    if (!requestId || requestId !== frame.requestId || !scope.size) return;
    const snapshot = frame.type === "presence.list.snapshot.v1";
    if (snapshot) online.clear();
    const items = frame.payload?.items;
    if (Array.isArray(items)) {
      for (const item of items.slice(0, MAX_VISIBLE_MEMBERS)) {
        if (!item?.userId || !users.has(item.userId)) continue;
        if (item.online === true) online.add(item.userId);
        else if (item.online === false) online.delete(item.userId);
      }
    }
    if (snapshot && frame.payload?.retryable && retries < 3) {
      retries++;
      timer = window.setTimeout(request, RETRY_DELAY);
    }
  }

  return { online, select, receive };
}
