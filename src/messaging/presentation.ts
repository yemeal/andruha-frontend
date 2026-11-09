import type { PublicProfile } from "../api";

export function profileName(person?: PublicProfile | null, id?: string) {
  return (
    person?.display_name ||
    (person?.username
      ? "@" + person.username
      : id
        ? "пользователь " + id.slice(-6)
        : "пользователь")
  );
}

const plurals = new Intl.PluralRules("ru");
export function memberCount(count: number) {
  const form = plurals.select(count);
  return (
    count +
    " " +
    (form === "one" ? "участник" : form === "few" ? "участника" : "участников")
  );
}

// Object keys are opaque to the browser until a public image base is configured.
export function avatarUrl(
  key: string | null | undefined,
  base: string | undefined,
): string | undefined {
  if (!key || !base) return;
  const segments = key.split("/");
  if (segments.some((part) => !part || part === "." || part === "..")) return;
  try {
    const url = new URL(base, window.location.origin);
    if (!["https:", "http:"].includes(url.protocol)) return;
    url.pathname =
      url.pathname.replace(/\/?$/, "/") +
      segments.map(encodeURIComponent).join("/");
    return url.href;
  } catch {
    return;
  }
}
