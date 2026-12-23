import { ref } from "vue";
import {
  ApiError,
  getMyTheme,
  isTheme,
  updateMyTheme,
  type ProfileSettings,
  type Theme,
  type ThemeSettings,
} from "./api";

type ThemeWrite = { theme: Theme; etag: string; key: string };

const REQUEST_TIMEOUT_MS = 8_000;
const REFRESH_INTERVAL_MS = 60_000;

function readConfirmedTheme(key: string): ThemeSettings | undefined {
  try {
    const saved = JSON.parse(
      localStorage.getItem(key) ?? "null",
    ) as Partial<ThemeSettings> | null;
    if (
      isTheme(saved?.theme) &&
      typeof saved.version === "number" &&
      Number.isSafeInteger(saved.version) &&
      saved.version > 0 &&
      saved.etag === `"${saved.version}"`
    ) {
      return { theme: saved.theme, etag: saved.etag, version: saved.version };
    }
  } catch {
    // The server remains the source of the saved theme.
  }
}

export function createAppearanceSettings(
  signal: AbortSignal,
  onSettings?: (settings: ProfileSettings) => void,
) {
  const appearance = ref<Theme>("system");
  let ownerId: string;
  let confirmedKey: string;
  let confirmed: ThemeSettings | undefined;
  let reading: Promise<ThemeSettings> | undefined;
  let nextRefreshAt = 0;
  let attempt: ThemeWrite | undefined;

  function requestSignal() {
    return AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
  }

  function acceptProfileSettings(settings: ProfileSettings) {
    if (!signal.aborted) onSettings?.(settings);
  }

  function applyConfirmed(settings: ThemeSettings) {
    if (confirmed && confirmed.version >= settings.version) return;
    confirmed = settings;
    appearance.value = settings.theme;
    try {
      localStorage.setItem(confirmedKey, JSON.stringify(settings));
    } catch {
      // Saving the account setting works with local storage disabled.
    }
  }

  function read() {
    if (reading) return reading;
    nextRefreshAt = Date.now() + REFRESH_INTERVAL_MS;
    reading = getMyTheme(ownerId, requestSignal(), acceptProfileSettings)
      .then((settings) => {
        signal.throwIfAborted();
        applyConfirmed(settings);
        return settings;
      })
      .finally(() => {
        reading = undefined;
      });
    return reading;
  }

  function refreshWhenVisible() {
    if (document.hidden || signal.aborted || Date.now() < nextRefreshAt) return;
    void read().catch(() => {});
  }

  function start(userId: string) {
    ownerId = userId;
    confirmedKey = `andruha:appearance:${userId}`;
    confirmed = readConfirmedTheme(confirmedKey);
    appearance.value = confirmed?.theme ?? "system";
    window.addEventListener("focus", refreshWhenVisible, { signal });
    window.addEventListener(
      "online",
      () => {
        // После отключения сети предыдущая попытка могла завершиться ошибкой.
        nextRefreshAt = 0;
        refreshWhenVisible();
      },
      { signal },
    );
    window.addEventListener(
      "storage",
      (event) => {
        if (event.key !== confirmedKey) return;
        const saved = readConfirmedTheme(confirmedKey);
        if (saved && (!confirmed || saved.version > confirmed.version)) {
          confirmed = saved;
          appearance.value = saved.theme;
        }
      },
      { signal },
    );
    window.addEventListener(
      "pageshow",
      (event) => {
        if (event.persisted) refreshWhenVisible();
      },
      { signal },
    );
    document.addEventListener("visibilitychange", refreshWhenVisible, {
      signal,
    });
    refreshWhenVisible();
  }

  async function save(theme: Theme) {
    signal.throwIfAborted();
    const current = await read();
    if (theme === current.theme) {
      attempt = undefined;
      return;
    }
    if (attempt?.theme !== theme || attempt.etag !== current.etag)
      attempt = { theme, etag: current.etag, key: crypto.randomUUID() };
    try {
      const saved = await updateMyTheme(
        ownerId,
        attempt,
        requestSignal(),
        acceptProfileSettings,
      );
      signal.throwIfAborted();
      applyConfirmed(saved);
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
      if ((await read()).theme !== theme) throw cause;
    }
    attempt = undefined;
  }

  return { appearance, start, save, applyConfirmed };
}
