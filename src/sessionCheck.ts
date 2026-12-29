import type { LocationQuery } from "vue-router";
import { ApiError, getCurrentUser, type CurrentUser } from "./api";

// Гостевой результат живёт только в этой вкладке. Для входа в защищённый
// маршрут нужен свежий ответ /me или его однократная передача после входа.
const guestTtl = 30_000;
let guestUntil = 0;
let pending: Promise<CurrentUser | null> | undefined;
let handoff: { user: CurrentUser; until: number } | undefined;

export function resetSessionCheck(guest = false) {
  guestUntil = guest ? performance.now() + guestTtl : 0;
  pending = undefined;
  handoff = undefined;
}

export function passSession(user: CurrentUser) {
  resetSessionCheck();
  handoff = { user, until: performance.now() + 5000 };
}

export function checkSession(enteringApp = false): Promise<CurrentUser | null> {
  const next = handoff;
  handoff = undefined;
  if (enteringApp && next && next.until > performance.now())
    return Promise.resolve(next.user);
  if (!enteringApp && performance.now() < guestUntil)
    return Promise.resolve(null);
  if (pending) return pending;
  const check = getCurrentUser()
    .then((user) => {
      if (pending === check) guestUntil = 0;
      return user;
    })
    .catch((cause) => {
      if (!(cause instanceof ApiError) || ![401, 403].includes(cause.status))
        throw cause;
      if (pending === check) guestUntil = performance.now() + guestTtl;
      return null;
    })
    .finally(() => {
      if (pending === check) pending = undefined;
    });
  pending = check;
  return check;
}

export function appQuery(query: LocationQuery) {
  if (typeof query.to === "string" && typeof query.v === "string")
    return { to: query.to, v: query.v };
  return typeof query.chat === "string" ? { chat: query.chat } : {};
}
