import { ApiError, findProfile, type PublicProfile } from "../api";

const PROFILE_MS = 60_000;
const MISSING_MS = 15_000;
const MAX_PROFILES = 128;
const REQUEST_TIMEOUT_MS = 8_000;

type Entry = { result: Promise<PublicProfile>; expires: number };

export function createMentionProfiles(session: AbortSignal) {
  const cache = new Map<string, Entry>();
  session.addEventListener("abort", () => cache.clear(), { once: true });

  function find(username: string) {
    session.throwIfAborted();
    const hit = cache.get(username);
    if (hit && hit.expires > Date.now()) {
      cache.delete(username);
      cache.set(username, hit);
      return hit.result;
    }

    // Уход с тега отменяет показ, но другой тег может ждать тот же ответ.
    // Общий запрос живёт до ответа или до завершения сессии.
    const result = findProfile(
      username,
      AbortSignal.any([session, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    );
    const entry = { result, expires: Infinity };
    cache.delete(username);
    cache.set(username, entry);
    if (cache.size > MAX_PROFILES) cache.delete(cache.keys().next().value!);
    result.then(
      () => (entry.expires = Date.now() + PROFILE_MS),
      (error) => {
        if (error instanceof ApiError && error.status === 404)
          entry.expires = Date.now() + MISSING_MS;
        else if (cache.get(username) === entry) cache.delete(username);
      },
    );
    return result;
  }

  function forget(username: string | null) {
    if (username) cache.delete(username);
  }

  return { find, forget };
}
