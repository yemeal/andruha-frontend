import type { Message, SharedItem } from "./http";
import { normalizeUsername, USERNAME_PATTERN } from "../username.ts";

export function webAddress(raw: string) {
  try {
    if (
      !/^(?:https?:\/\/|www\.)/iu.test(raw) ||
      /[\\\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(raw)
    )
      return;
    const value = /^www\./iu.test(raw) ? "https://" + raw : raw;
    const host = value.split("/")[2]?.split(/[?#]/u)[0];
    if (!host || /[@%]/u.test(host)) return;
    const url = new URL(value);
    if (
      !url.hostname.includes(".") ||
      !url.hostname.split(".").every((label) => /^[a-z0-9-]+$/iu.test(label))
    )
      return;
    return url;
  } catch {
    return;
  }
}

type TextPart = { text: string; url?: URL; ordinal?: number; mention?: string };

export function linkParts(text: string) {
  const pattern =
    /(?<![\p{L}\p{N}_@/])(?:https?:\/\/|www\.)[^\s<>"'«»“”\u0000-\u001f\u007f\\\u202a-\u202e\u2066-\u2069]+/giu;
  const parts: TextPart[] = [];
  let start = 0;
  let ordinal = 0;
  for (const match of text.matchAll(pattern)) {
    const end = /[.,!?:;…]+$/u;
    let raw = match[0].replace(end, "");
    for (const [left, right] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ]) {
      let excess = raw.split(right).length - raw.split(left).length;
      while (excess-- > 0 && raw.endsWith(right))
        raw = raw.slice(0, -1).replace(end, "");
    }
    const url = webAddress(raw);
    if (!url) continue;
    if (match.index > start)
      parts.push({ text: text.slice(start, match.index) });
    parts.push({ text: raw, url, ordinal: ordinal++ });
    start = match.index + raw.length;
  }
  if (start < text.length) parts.push({ text: text.slice(start) });
  return parts;
}

// Сначала выделяем ссылки целиком, сохраняя их номера для предпросмотра.
export function messageParts(text: string): TextPart[] {
  const parts = linkParts(text);
  if (!text.includes("@")) return parts;
  return parts.flatMap((part) => {
    if (part.url || !part.text.includes("@")) return [part];
    const result: TextPart[] = [];
    const pattern =
      /(?<![\p{L}\p{M}\p{N}_@/\\])@[A-Za-z0-9_]+(?![\p{L}\p{M}\p{N}_@])/gu;
    let start = 0;
    for (const match of part.text.matchAll(pattern)) {
      const mention = normalizeUsername(match[0]);
      if (!USERNAME_PATTERN.test(mention)) continue;
      if (start < match.index)
        result.push({ text: part.text.slice(start, match.index) });
      result.push({ text: match[0], mention });
      start = match.index + match[0].length;
    }
    if (start < part.text.length) result.push({ text: part.text.slice(start) });
    return result;
  });
}

export function messageItems(message: Message): SharedItem[] {
  const { messageId, position, version, sentAt, senderId } = message;
  const base = { messageId, position, version, sentAt, senderId };
  const items: SharedItem[] = [];
  for (const part of linkParts(message.text ?? "")) {
    if (part.url && part.ordinal !== undefined)
      items.push({
        ...base,
        kind: "link",
        url: part.url.href,
        ordinal: part.ordinal,
        objectId: null,
        attachment: null,
      });
  }
  message.attachmentIds.forEach((objectId, ordinal) => {
    const attachment =
      message.attachments?.find((item) => item.objectId === objectId) ?? null;
    const media =
      attachment &&
      !attachment.asFile &&
      /^(image|video)\//u.test(attachment.mediaType);
    items.push({
      ...base,
      kind: media ? "media" : "file",
      objectId,
      attachment,
      ordinal,
      url: null,
    });
  });
  return items;
}
