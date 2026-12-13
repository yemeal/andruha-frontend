import type { Message, SharedItem } from "./http";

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

export function linkParts(text: string) {
  const pattern =
    /(?<![\p{L}\p{N}_@/])(?:https?:\/\/|www\.)[^\s<>"'«»“”\u0000-\u001f\u007f\\\u202a-\u202e\u2066-\u2069]+/giu;
  const parts: { text: string; url?: URL; ordinal?: number }[] = [];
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
