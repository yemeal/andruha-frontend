import { ApiError, getAvatarDownload, getBannerDownload } from "../api";
import { fetchMedia } from "./media";
import type { BrowserCache, MediaKey } from "./browserCache";

type AvatarUpdate = (blob: Blob | undefined) => void;
export type ProfileAvatarReader = (
  userId: string,
  objectId: string,
  signal: AbortSignal,
  onUpdate?: AvatarUpdate,
) => Promise<Blob>;
export type ProfileBannerReader = (
  userId: string,
  objectId: string,
  poster: boolean,
  signal: AbortSignal,
) => Promise<Blob>;

const MAX_BYTES = 24 * 1024 ** 2;
const MAX_COUNT = 128;
const AUTHORIZATION_WINDOW = 60_000;
const TRANSIENT_ERRORS = [0, 408, 500, 502, 503, 504];
const AVATAR_RETRY_COOLDOWN = 3_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MediaKind = "avatar" | "banner" | "poster";
export const PROFILE_PREFIX = "profile:";

// Повтор входит в общий запрос всех видимых копий аватара. Не продлеваем
// доступ по старому билету и не повторяем отказ или ограничение сервера.
async function avatarTicket(
  userId: string,
  objectId: string,
  signal: AbortSignal,
) {
  try {
    return await getAvatarDownload(userId, objectId, signal);
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      !TRANSIENT_ERRORS.includes(error.status) ||
      error.retryAt > Date.now()
    )
      throw error;
    await new Promise((resolve) => setTimeout(resolve, 300));
    signal.throwIfAborted();
    return getAvatarDownload(userId, objectId, signal);
  }
}

// В памяти сессии храним неизменяемые объекты. Для чужих профилей
// периодически подтверждаем доступ, для своего используем сохранённые байты.
export function createProfileMediaCache(
  session: AbortSignal,
  currentUser: () => string,
  storage?: () => BrowserCache | undefined,
) {
  const cache = new Map<string, { blob: Blob; authorizedAt: number }>();
  const avatars = new Map<string, Set<AvatarUpdate>>();
  const unavailable = new Map<
    string,
    {
      userId: string;
      objectId: string;
      until: number;
      error: ApiError;
    }
  >();
  const pending = new Map<
    string,
    { controller: AbortController; result: Promise<Blob> }
  >();
  let bytes = 0;

  function publish(key: string, blob?: Blob) {
    avatars.get(key)?.forEach((update) => update(blob));
  }

  function remove(key: string) {
    bytes -= cache.get(key)?.blob.size ?? 0;
    cache.delete(key);
  }

  function invalidate(userId: string, kind?: "avatar" | "banner") {
    void storage?.()?.forget(PROFILE_PREFIX + userId, kind);
    function matches(key: string) {
      if (!key.startsWith(`${userId}/`)) return false;
      if (kind === "avatar") return key.startsWith(`${userId}/avatar/`);
      if (kind === "banner") return !key.startsWith(`${userId}/avatar/`);
      return true;
    }
    for (const key of cache.keys()) if (matches(key)) remove(key);
    for (const key of unavailable.keys())
      if (matches(key)) unavailable.delete(key);
    for (const key of avatars.keys()) if (matches(key)) publish(key);
    for (const [key, task] of pending) {
      if (!matches(key)) continue;
      pending.delete(key);
      task.controller.abort();
    }
  }

  async function read(
    userId: string,
    objectId: string,
    kind: MediaKind,
    signal: AbortSignal,
  ) {
    session.throwIfAborted();
    signal.throwIfAborted();
    if (!UUID.test(objectId))
      throw new Error("invalid profile media identifier");
    const category = kind === "avatar" ? "avatar" : "banner";
    const key = `${userId}/${category}/${objectId}`;
    const diskKey: MediaKey = [PROFILE_PREFIX + userId, category, objectId];
    function authorized(at: number) {
      const age = Date.now() - at;
      return (
        userId === currentUser() || (age >= 0 && age < AUTHORIZATION_WINDOW)
      );
    }
    const cached = cache.get(key);
    if (cached && authorized(cached.authorizedAt)) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.blob;
    }
    // Быстрый переход из чата в профиль не начинает ещё одну серию
    // запросов после сбоя и не обходит Retry-After.
    const failure = unavailable.get(key);
    if (failure) {
      if (Date.now() < failure.until) throw failure.error;
      unavailable.delete(key);
    }
    let task = pending.get(key);
    if (!task) {
      const controller = new AbortController();
      const requestSignal = AbortSignal.any([session, controller.signal]);
      const result = (async () => {
        try {
          const disk = storage?.();
          let entry = cached ?? (disk && (await disk.getEntry(diskKey)));
          requestSignal.throwIfAborted();
          if (!entry || !authorized(entry.authorizedAt)) {
            const ticket =
              kind === "avatar"
                ? await avatarTicket(userId, objectId, requestSignal)
                : await getBannerDownload(
                    userId,
                    objectId,
                    kind === "poster",
                    requestSignal,
                  );
            const authorizedAt = Date.now();
            const blob =
              entry?.blob ?? (await fetchMedia(ticket, requestSignal));
            requestSignal.throwIfAborted();
            entry = { blob, authorizedAt };
            void disk?.put(diskKey, blob, authorizedAt);
          }
          requestSignal.throwIfAborted();
          remove(key);
          const { blob } = entry;
          cache.set(key, entry);
          bytes += blob.size;
          while (bytes > MAX_BYTES || cache.size > MAX_COUNT)
            remove(cache.keys().next().value!);
          if (kind === "avatar") publish(key, blob);
          return blob;
        } catch (error) {
          if (!requestSignal.aborted) {
            if (kind === "avatar") {
              publish(key);
              if (
                error instanceof ApiError &&
                (TRANSIENT_ERRORS.includes(error.status) ||
                  error.status === 429)
              ) {
                unavailable.set(key, {
                  userId,
                  objectId,
                  until: Math.max(
                    Date.now() + AVATAR_RETRY_COOLDOWN,
                    error.retryAt,
                  ),
                  error,
                });
                if (unavailable.size > MAX_COUNT)
                  unavailable.delete(unavailable.keys().next().value!);
              }
            }
            // При сбое оставляем только байты с прежним временем доступа.
            // Их можно использовать после успешной проверки того же UUID.
            if (
              error instanceof ApiError &&
              [401, 403, 404, 410].includes(error.status)
            ) {
              remove(key);
              void storage?.()?.forget(diskKey[0], category);
            }
          }
          throw error;
        } finally {
          if (pending.get(key)?.controller === controller) pending.delete(key);
        }
      })();
      task = { controller, result };
      pending.set(key, task);
    }
    const blob = await task.result;
    signal.throwIfAborted();
    return blob;
  }

  function retryAvatars(online: boolean) {
    for (const [key, failed] of unavailable) {
      if (!avatars.has(key)) continue;
      if (Date.now() < failed.until && !(online && failed.error.status === 0))
        continue;
      unavailable.delete(key);
      // read сам обновит все подписанные копии и обработает повторный сбой.
      void read(failed.userId, failed.objectId, "avatar", session).catch(
        () => {},
      );
    }
  }

  const readAvatar: ProfileAvatarReader = (id, objectId, signal, onUpdate) => {
    if (onUpdate && !session.aborted && !signal.aborted) {
      const key = `${id}/avatar/${objectId}`;
      const listeners = avatars.get(key) ?? new Set<AvatarUpdate>();
      avatars.set(key, listeners);
      listeners.add(onUpdate);
      signal.addEventListener(
        "abort",
        () => {
          listeners.delete(onUpdate);
          if (!listeners.size) avatars.delete(key);
        },
        { once: true },
      );
    }
    return read(id, objectId, "avatar", signal);
  };
  const readBanner: ProfileBannerReader = (id, objectId, poster, signal) =>
    read(id, objectId, poster ? "poster" : "banner", signal);

  session.addEventListener(
    "abort",
    () => {
      cache.clear();
      unavailable.clear();
      avatars.clear();
      pending.clear();
      bytes = 0;
    },
    { once: true },
  );
  return { readAvatar, readBanner, retryAvatars, invalidate };
}
