import { getAvatarDownload, getBannerDownload } from "../api";
import { fetchMedia } from "./media";
import type { BrowserCache, MediaKey } from "./browserCache";

export type ProfileAvatarReader = (
  userId: string,
  objectId: string,
  signal: AbortSignal,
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MediaKind = "avatar" | "banner" | "poster";
export const PROFILE_PREFIX = "profile:";

// В памяти сессии храним неизменяемые объекты. Для чужих профилей
// периодически подтверждаем доступ, для своего используем сохранённые байты.
export function createProfileMediaCache(
  session: AbortSignal,
  currentUser: () => string,
  storage?: () => BrowserCache | undefined,
) {
  const cache = new Map<string, { blob: Blob; authorizedAt: number }>();
  const pending = new Map<
    string,
    { controller: AbortController; result: Promise<Blob> }
  >();
  let bytes = 0;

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
                ? await getAvatarDownload(userId, objectId, requestSignal)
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
          return blob;
        } catch (error) {
          if (!requestSignal.aborted) {
            remove(key);
            if (
              error &&
              typeof error === "object" &&
              "status" in error &&
              [401, 403, 404].includes(Number(error.status))
            )
              void storage?.()?.forget(diskKey[0], category);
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

  const readAvatar: ProfileAvatarReader = (id, objectId, signal) =>
    read(id, objectId, "avatar", signal);
  const readBanner: ProfileBannerReader = (id, objectId, poster, signal) =>
    read(id, objectId, poster ? "poster" : "banner", signal);

  session.addEventListener(
    "abort",
    () => {
      cache.clear();
      pending.clear();
      bytes = 0;
    },
    { once: true },
  );
  return { readAvatar, readBanner, invalidate };
}
