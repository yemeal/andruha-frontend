import { ApiError, getAvatarDownload, getBannerDownload } from "../api";
import { fetchMedia, MediaDownloadError } from "./media";
import type { BrowserCache, MediaKey } from "./browserCache";

type MediaUpdate = (blob: Blob | undefined) => void;
export type ProfileAvatarReader = (
  userId: string,
  objectId: string,
  signal: AbortSignal,
  onUpdate?: MediaUpdate,
) => Promise<Blob>;
export type ProfileBannerReader = (
  userId: string,
  objectId: string,
  poster: boolean,
  signal: AbortSignal,
  onUpdate?: MediaUpdate,
) => Promise<Blob>;

const MAX_BYTES = 24 * 1024 ** 2;
const MAX_COUNT = 128;
const AUTHORIZATION_WINDOW = 60_000;
const TRANSIENT_ERRORS = [0, 408, 500, 502, 503, 504];
const RETRY_COOLDOWN = 3_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MediaKind = "avatar" | "banner" | "poster";
type RetryError = ApiError | MediaDownloadError;
type Failure = {
  userId: string;
  objectId: string;
  kind: MediaKind;
  until: number;
  error: RetryError;
  autoRetry: boolean;
};
export const PROFILE_PREFIX = "profile:";

function transient(error: unknown): error is RetryError {
  return (
    (error instanceof ApiError || error instanceof MediaDownloadError) &&
    TRANSIENT_ERRORS.includes(error.status)
  );
}

async function waitRetry(signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, 300);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// Повторяем общий запрос билета И файла. Отказ API менять нельзя;
// отказ S3 403 иногда означает просроченный билет, поэтому получаем новый
// билет один раз, но не обходим проверку прав.
async function authorizedMedia(
  userId: string,
  objectId: string,
  kind: MediaKind,
  signal: AbortSignal,
  cached?: Blob,
) {
  async function attempt() {
    const ticket =
      kind === "avatar"
        ? await getAvatarDownload(userId, objectId, signal)
        : await getBannerDownload(userId, objectId, kind === "poster", signal);
    const authorizedAt = Date.now();
    const blob = cached ?? (await fetchMedia(ticket, signal));
    return { blob, authorizedAt };
  }
  try {
    return await attempt();
  } catch (error) {
    const canRefresh =
      error instanceof MediaDownloadError && error.status === 403;
    if (!(transient(error) || canRefresh) || error.retryAt > Date.now())
      throw error;
    await waitRetry(signal);
    return attempt();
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
  const listeners = new Map<string, Set<MediaUpdate>>();
  const unavailable = new Map<string, Failure>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const pending = new Map<
    string,
    { controller: AbortController; result: Promise<Blob> }
  >();
  let bytes = 0;

  function publish(key: string, blob?: Blob) {
    listeners.get(key)?.forEach((update) => update(blob));
  }

  function stopRetry(key: string) {
    clearTimeout(retryTimers.get(key));
    retryTimers.delete(key);
  }

  function removeFailure(key: string) {
    stopRetry(key);
    unavailable.delete(key);
  }

  // После двух коротких неудачных попыток один отложенный повтор на
  // всё медиа, пока есть подписчики. Далее только новый вызов или возврат
  // сети/вкладки. Retry-After не сокращаем и не запускаем циклический polling.
  function scheduleRetry(key: string) {
    const failed = unavailable.get(key);
    if (!failed?.autoRetry || !listeners.has(key) || retryTimers.has(key))
      return;
    retryTimers.set(
      key,
      setTimeout(
        () => {
          retryTimers.delete(key);
          if (session.aborted || unavailable.get(key) !== failed) return;
          if (!listeners.has(key)) return;
          if (Date.now() < failed.until) {
            scheduleRetry(key);
            return;
          }
          retry(key, failed);
        },
        Math.max(0, Math.min(failed.until - Date.now(), 2_147_483_647)),
      ),
    );
  }

  function retry(key: string, failed: Failure) {
    removeFailure(key);
    void read(failed.userId, failed.objectId, failed.kind, session, true).catch(
      () => {},
    );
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
    for (const key of unavailable.keys()) if (matches(key)) removeFailure(key);
    for (const key of listeners.keys()) if (matches(key)) publish(key);
    for (const [key, task] of pending) {
      if (!matches(key)) continue;
      pending.delete(key);
      task.controller.abort();
    }
  }

  function mediaKey(userId: string, objectId: string, kind: MediaKind) {
    return `${userId}/${kind === "avatar" ? "avatar" : "banner"}/${objectId}`;
  }

  async function read(
    userId: string,
    objectId: string,
    kind: MediaKind,
    signal: AbortSignal,
    retried = false,
  ) {
    session.throwIfAborted();
    signal.throwIfAborted();
    if (!UUID.test(objectId))
      throw new Error("invalid profile media identifier");
    const category = kind === "avatar" ? "avatar" : "banner";
    const key = mediaKey(userId, objectId, kind);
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
      if (Date.now() < failure.until) {
        scheduleRetry(key);
        throw failure.error;
      }
      removeFailure(key);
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
            entry = await authorizedMedia(
              userId,
              objectId,
              kind,
              requestSignal,
              entry?.blob,
            );
            requestSignal.throwIfAborted();
            void disk?.put(diskKey, entry.blob, entry.authorizedAt);
          }
          requestSignal.throwIfAborted();
          remove(key);
          const { blob } = entry;
          cache.set(key, entry);
          bytes += blob.size;
          while (bytes > MAX_BYTES || cache.size > MAX_COUNT)
            remove(cache.keys().next().value!);
          publish(key, blob);
          return blob;
        } catch (error) {
          if (!requestSignal.aborted) {
            publish(key);
            if (
              transient(error) ||
              ((error instanceof ApiError ||
                error instanceof MediaDownloadError) &&
                error.status === 429)
            ) {
              unavailable.set(key, {
                userId,
                objectId,
                kind,
                until: Math.max(Date.now() + RETRY_COOLDOWN, error.retryAt),
                error,
                autoRetry: !retried,
              });
              if (unavailable.size > MAX_COUNT)
                removeFailure(unavailable.keys().next().value!);
              scheduleRetry(key);
            }
            // Только отказ API является отзывом доступа. При сетевом
            // сбое оставляем байты со старым временем авторизации.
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

  function retryMedia(online: boolean) {
    for (const [key, failed] of unavailable) {
      if (!listeners.has(key)) continue;
      if (Date.now() < failed.until && !(online && failed.error.status === 0))
        continue;
      retry(key, failed);
    }
  }

  function subscribe(
    id: string,
    objectId: string,
    kind: MediaKind,
    signal: AbortSignal,
    onUpdate?: MediaUpdate,
  ) {
    if (onUpdate && !session.aborted && !signal.aborted) {
      const key = mediaKey(id, objectId, kind);
      const updates = listeners.get(key) ?? new Set<MediaUpdate>();
      listeners.set(key, updates);
      updates.add(onUpdate);
      signal.addEventListener(
        "abort",
        () => {
          updates.delete(onUpdate);
          if (!updates.size) {
            listeners.delete(key);
            stopRetry(key);
          }
        },
        { once: true },
      );
    }
    return read(id, objectId, kind, signal);
  }

  const readAvatar: ProfileAvatarReader = (id, objectId, signal, onUpdate) =>
    subscribe(id, objectId, "avatar", signal, onUpdate);
  const readBanner: ProfileBannerReader = (
    id,
    objectId,
    poster,
    signal,
    onUpdate,
  ) => subscribe(id, objectId, poster ? "poster" : "banner", signal, onUpdate);

  session.addEventListener(
    "abort",
    () => {
      cache.clear();
      for (const key of unavailable.keys()) removeFailure(key);
      listeners.clear();
      pending.clear();
      bytes = 0;
    },
    { once: true },
  );
  return { readAvatar, readBanner, retryMedia, invalidate };
}
