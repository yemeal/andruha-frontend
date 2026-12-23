import type { PublicProfile } from "../api";
import type { Message } from "./http";
import type { attachmentGroups } from "./media";
import type { PendingMessage, ReceiptStatus } from "./session";

export type HistoryMessage = {
  id: string;
  key: string;
  text: string;
  mine: boolean;
  sentAt?: string;
  senderId?: string;
  pending?: PendingMessage;
  confirmed?: Message;
  groups?: ReturnType<typeof attachmentGroups>;
  receiptStatus?: ReceiptStatus;
};

const avatarTones = [
  "iris",
  "mint",
  "apricot",
  "rose",
  "sky",
  "lilac",
] as const;

export function avatarTone(identity: string) {
  let hash = 0;
  for (const char of identity) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return avatarTones[hash % avatarTones.length];
}

export const avatarToneColors = {
  iris: { ink: "#45479a", fill: "#e2e1ff" },
  mint: { ink: "#286650", fill: "#d6eee1" },
  apricot: { ink: "#914b2d", fill: "#f9deca" },
  rose: { ink: "#873e60", fill: "#f5dce6" },
  sky: { ink: "#355e86", fill: "#d9e9f7" },
  lilac: { ink: "#714489", fill: "#eadcf3" },
} as const;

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
