import type { BannerCrop } from "./messaging/media";

export type CurrentUser = {
  id: string;
  email: string;
  role: string;
  createdAt: string;
};
export type PublicProfile = {
  user_id: string;
  username: string | null;
  display_name: string;
  bio: string | null;
  avatar_key: string | null;
  is_verified: boolean;
  birthday?: Birthday | null;
  banner?: Banner | null;
};
export type Profile = PublicProfile & {
  status: "ACTIVE" | "DISABLED" | "BLOCKED";
  created_at: string;
  updated_at: string | null;
  version: number;
  birthday_visibility?: BirthdayVisibility;
  banner_visibility?: PrivacyScope;
  avatar_source_key?: string | null;
  avatar_crop?: BannerCrop | null;
  banner_source_key?: string | null;
  banner_crop?: BannerCrop | null;
};
export type Birthday = { day: number; month: number; year?: number };
export type BirthdayVisibility = "PARTIAL" | "ALL" | "NOBODY";
export type PrivacyScope = "ALL" | "NOBODY";
export type ColorBackground = { kind: "color"; color: string };
export type GradientBackground = {
  kind: "gradient";
  colors: string[];
  format: "linear" | "radial" | "corners";
  angle: number;
};
export type Background = ColorBackground | GradientBackground;
export type Banner =
  | Background
  | { kind: "collection"; key: string }
  | { kind: "file"; object_id: string; poster_id?: string | null };
export type Wallpaper = "auto" | "light" | "dark";
export type ProfilePrivacy = {
  who_can_see_avatar: PrivacyScope;
  who_can_see_bio: PrivacyScope;
  who_can_find_by_username: PrivacyScope;
};
export type ProfileSettings = {
  user_id: string;
  theme: Theme;
  privacy: ProfilePrivacy;
  chat_background?: Wallpaper;
  qr_background?: Background | null;
  version: number;
};
export type ProfileChange = {
  display_name?: string;
  username?: string;
  bio?: string | null;
  birthday?: Birthday | null;
  birthday_visibility?: BirthdayVisibility;
  banner?: Banner | null;
  banner_source_key?: string | null;
  banner_crop?: BannerCrop | null;
  banner_visibility?: PrivacyScope;
};
export type SettingsChange = {
  theme?: Theme;
  privacy?: Partial<ProfilePrivacy>;
  chat_background?: Wallpaper;
  qr_background?: Background;
};
export type Theme = "system" | "light" | "dark";
export type ThemeSettings = { theme: Theme; etag: string; version: number };
export type RegistrationResult = {
  userId: string;
  registrationId?: string;
  status?: "PENDING";
};

const ownSettingsPath = "/api/v1/settings/me";

export function isTheme(value: unknown): value is Theme {
  return value === "system" || value === "light" || value === "dark";
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    detail: string,
    public retryAt = 0,
  ) {
    super(detail);
  }
}

async function request(path: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    init.signal?.throwIfAborted();
    throw new ApiError(
      0,
      "network.unavailable",
      "нет связи с сервером. проверьте подключение.",
    );
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      code?: string;
      detail?: unknown;
    } | null;
    const retryAfter = response.headers.get("Retry-After");
    const retryAt =
      retryAfter === null
        ? 0
        : /^\d+$/.test(retryAfter)
          ? Date.now() + Number(retryAfter) * 1000
          : Date.parse(retryAfter) || 0;
    throw new ApiError(
      response.status,
      body?.code ?? "request.failed",
      typeof body?.detail === "string"
        ? body.detail
        : "сервер не смог выполнить запрос.",
      retryAt,
    );
  }
  return response;
}

let refreshPromise: Promise<void> | null = null;
let logoutPromise: Promise<void> | null = null;
let accessGeneration = 0;
export async function refreshSession() {
  if (logoutPromise) throw new DOMException("Session is closing", "AbortError");
  if (!refreshPromise) {
    refreshPromise = request("/api/v1/auth/refresh", {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
    })
      .then(() => {
        accessGeneration++;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function authenticated(path: string, init: RequestInit = {}) {
  const generation = accessGeneration;
  try {
    return await request(path, init);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    init.signal?.throwIfAborted();
    if (logoutPromise)
      throw new DOMException("Session is closing", "AbortError");
    if (generation === accessGeneration) await refreshSession();
    init.signal?.throwIfAborted();
    return request(path, init);
  }
}

export async function register(email: string, password: string, key: string) {
  const response = await request("/api/v1/auth/register", {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify({ email, password }),
  });
  return {
    status: response.status,
    value: (await response.json()) as RegistrationResult,
    retryAfter: Number(response.headers.get("Retry-After") ?? 1),
  };
}

export async function login(email: string, password: string) {
  await request("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  accessGeneration++;
}

export async function logout() {
  if (!logoutPromise) {
    logoutPromise = (async () => {
      await refreshPromise?.catch(() => undefined);
      await request("/api/v1/auth/logout", { method: "POST" });
      accessGeneration++;
    })().finally(() => {
      logoutPromise = null;
    });
  }
  return logoutPromise;
}

export async function getCurrentUser(
  signal?: AbortSignal,
): Promise<CurrentUser> {
  const response = await authenticated("/api/v1/auth/me", { signal });
  return response.json();
}

export async function getMyProfile(signal?: AbortSignal): Promise<Profile> {
  const response = await authenticated("/api/v1/profiles/me", { signal });
  return response.json();
}

export async function updateMyAvatar(
  version: number,
  objectId: string | null,
  key: string,
  signal?: AbortSignal,
  sourceObjectId?: string,
  crop?: BannerCrop,
): Promise<Profile> {
  const response = await authenticated("/api/v1/profiles/me/avatar", {
    method: objectId ? "PUT" : "DELETE",
    signal,
    headers: { "If-Match": `"${version}"`, "Idempotency-Key": key },
    ...(objectId
      ? { body: JSON.stringify({ objectId, sourceObjectId, crop }) }
      : {}),
  });
  return response.json();
}

export async function getAvatarSource(
  signal: AbortSignal,
): Promise<{ url: string; expiresAt: string }> {
  return (
    await authenticated("/api/v1/profiles/me/avatar/source/download", {
      signal,
      cache: "no-store",
    })
  ).json();
}

export async function getBannerSource(signal: AbortSignal) {
  return (
    await authenticated("/api/v1/profiles/me/banner/source/download", {
      signal,
      cache: "no-store",
    })
  ).json() as Promise<{ url: string; expiresAt: string }>;
}

export async function getBannerDownload(
  userId: string,
  objectId: string,
  poster: boolean,
  signal: AbortSignal,
): Promise<{ url: string; expiresAt: string }> {
  const query = new URLSearchParams({ objectId, poster: String(poster) });
  return (
    await authenticated(
      `/api/v1/profiles/${encodeURIComponent(userId)}/banner/download?${query}`,
      { signal, cache: "no-store" },
    )
  ).json();
}

export async function getAvatarDownload(
  userId: string,
  objectId: string,
  signal: AbortSignal,
): Promise<{ url: string; expiresAt: string }> {
  const response = await authenticated(
    `/api/v1/profiles/${encodeURIComponent(userId)}/avatar/download?objectId=${encodeURIComponent(objectId)}`,
    { signal, cache: "no-store" },
  );
  return response.json();
}

async function readThemeSettings(
  response: Response,
  ownerId: string,
  onSettings?: (settings: ProfileSettings) => void,
): Promise<ThemeSettings> {
  const data = (await response.json()) as Partial<ProfileSettings> | null;
  if (data?.user_id !== ownerId) {
    throw new ApiError(
      403,
      "settings.account_changed",
      "Settings owner changed",
    );
  }
  // A proxy can weaken or omit this header when compressing the response.
  const etag = response.headers.get("ETag")?.replace(/^W\//, "");
  if (
    !isTheme(data.theme) ||
    typeof data.version !== "number" ||
    !Number.isSafeInteger(data.version) ||
    data.version <= 0 ||
    (etag !== undefined && etag !== `"${data.version}"`)
  ) {
    throw new ApiError(
      502,
      "settings.invalid_response",
      "Invalid theme settings",
    );
  }
  if (data.privacy) onSettings?.(data as ProfileSettings);
  return {
    theme: data.theme,
    version: data.version,
    etag: `"${data.version}"`,
  };
}

export async function getMyTheme(
  ownerId: string,
  signal: AbortSignal,
  onSettings?: (settings: ProfileSettings) => void,
) {
  const response = await authenticated(ownSettingsPath, {
    signal,
    cache: "no-store",
  });
  return readThemeSettings(response, ownerId, onSettings);
}

export async function updateMyTheme(
  ownerId: string,
  change: { theme: Theme; etag: string; key: string },
  signal: AbortSignal,
  onSettings?: (settings: ProfileSettings) => void,
) {
  const response = await authenticated(ownSettingsPath, {
    method: "PATCH",
    signal,
    headers: { "If-Match": change.etag, "Idempotency-Key": change.key },
    body: JSON.stringify({ theme: change.theme }),
  });
  return readThemeSettings(response, ownerId, onSettings);
}

export async function updateMyProfile(
  profile: Profile,
  data: ProfileChange,
  signal?: AbortSignal,
  key: string = crypto.randomUUID(),
): Promise<Profile> {
  const response = await authenticated("/api/v1/profiles/me", {
    method: "PATCH",
    signal,
    headers: {
      "If-Match": `"${profile.version}"`,
      "Idempotency-Key": key,
    },
    body: JSON.stringify(data),
  });
  return response.json();
}

export async function getProfileSettings(
  signal: AbortSignal,
): Promise<ProfileSettings> {
  const response = await authenticated(ownSettingsPath, {
    signal,
    cache: "no-store",
  });
  return response.json();
}

export async function updateProfileSettings(
  settings: ProfileSettings,
  data: SettingsChange,
  key: string,
  signal: AbortSignal,
): Promise<ProfileSettings> {
  const response = await authenticated(ownSettingsPath, {
    method: "PATCH",
    signal,
    headers: { "If-Match": `"${settings.version}"`, "Idempotency-Key": key },
    body: JSON.stringify(data),
  });
  return response.json();
}

export async function getShareLink(signal: AbortSignal): Promise<string> {
  const response = await authenticated("/api/v1/profiles/me/share-link", {
    signal,
    cache: "no-store",
  });
  const { username, v } = (await response.json()) as {
    username: string;
    v: string;
  };
  const link = new URL("/app", window.location.origin);
  link.searchParams.set("to", username);
  link.searchParams.set("v", v);
  return link.href;
}

export async function resolveShareLink(
  username: string,
  version: string,
  signal: AbortSignal,
): Promise<string> {
  const query = new URLSearchParams({ username, v: version });
  const response = await authenticated(
    `/api/v1/profiles/resolve-share-link?${query}`,
    { signal, cache: "no-store" },
  );
  const { userId } = (await response.json()) as { userId: string };
  return userId;
}

export async function findProfile(
  username: string,
  signal?: AbortSignal,
): Promise<PublicProfile> {
  const response = await authenticated(
    `/api/v1/profiles?username=${encodeURIComponent(username)}`,
    { signal },
  );
  return response.json();
}

export async function getPublicProfile(
  id: string,
  signal: AbortSignal,
): Promise<PublicProfile> {
  const response = await authenticated(
    `/api/v1/profiles/${encodeURIComponent(id)}`,
    { signal },
  );
  return response.json();
}

export function usernameConflict(cause: unknown) {
  return cause instanceof ApiError &&
    cause.status === 409 &&
    cause.message === "Username already taken"
    ? "этот ник уже занят. попробуй другой."
    : "";
}

export function humanError(error: unknown) {
  const fallback = "не удалось выполнить запрос. попробуйте ещё раз.";
  if (!(error instanceof ApiError)) return fallback;
  const messages: Record<string, string> = {
    "auth.email_already_exists":
      "этот адрес уже зарегистрирован. попробуйте войти.",
    "auth.invalid_credentials": "неверная почта или пароль.",
    "auth.profile_provisioning_unavailable":
      "профиль пока создаётся. повторите запрос чуть позже.",
    "auth.idempotency_request_in_progress": "запрос ещё обрабатывается.",
    "request.validation_error": "проверьте данные в форме.",
    "storage.banner_crop_invalid":
      "измени область кадрирования баннера и попробуй ещё раз.",
  };
  if (error.status === 404) return "пользователь с таким ником не найден.";
  if (error.status === 503)
    return "сервис временно недоступен. попробуйте позже.";
  return (
    messages[error.code] ?? (error.status === 0 ? error.message : fallback)
  );
}
