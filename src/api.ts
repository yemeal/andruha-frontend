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
};
export type Profile = PublicProfile & {
  status: "ACTIVE" | "DISABLED" | "BLOCKED";
  created_at: string;
  updated_at: string | null;
  version: number;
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

async function readThemeSettings(
  response: Response,
  ownerId: string,
): Promise<ThemeSettings> {
  const data = (await response.json()) as {
    user_id?: unknown;
    theme?: unknown;
    version?: unknown;
  } | null;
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
  return {
    theme: data.theme,
    version: data.version,
    etag: `"${data.version}"`,
  };
}

export async function getMyTheme(ownerId: string, signal: AbortSignal) {
  const response = await authenticated(ownSettingsPath, {
    signal,
    cache: "no-store",
  });
  return readThemeSettings(response, ownerId);
}

export async function updateMyTheme(
  ownerId: string,
  change: { theme: Theme; etag: string; key: string },
  signal: AbortSignal,
) {
  const response = await authenticated(ownSettingsPath, {
    method: "PATCH",
    signal,
    headers: { "If-Match": change.etag, "Idempotency-Key": change.key },
    body: JSON.stringify({ theme: change.theme }),
  });
  return readThemeSettings(response, ownerId);
}

export async function updateMyProfile(
  profile: Profile,
  data: { display_name?: string; username?: string; bio?: string | null },
  signal?: AbortSignal,
): Promise<Profile> {
  const response = await authenticated("/api/v1/profiles/me", {
    method: "PATCH",
    signal,
    headers: {
      "If-Match": `"${profile.version}"`,
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(data),
  });
  return response.json();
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
  };
  if (error.status === 404) return "пользователь с таким ником не найден.";
  if (error.status === 503)
    return "сервис временно недоступен. попробуйте позже.";
  return (
    messages[error.code] ?? (error.status === 0 ? error.message : fallback)
  );
}
