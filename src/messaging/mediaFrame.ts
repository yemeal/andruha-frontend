import { ApiError } from "../api";
import type { Attachment, AttachmentReader, MediaVariant } from "./media";

export type MediaFrame = {
  item: Attachment;
  kind: "фото" | "видео";
  url?: string;
  blob?: Blob;
  error?: string;
  loading?: boolean;
};

export function mediaFrame(item: Attachment): MediaFrame {
  return { item, kind: item.mediaType.startsWith("video/") ? "видео" : "фото" };
}

export function releaseFrame(frame: MediaFrame) {
  if (frame.url) URL.revokeObjectURL(frame.url);
  frame.url = undefined;
  frame.blob = undefined;
  frame.loading = false;
}

export function failedFrame(frame: MediaFrame) {
  frame.loading = false;
  if (!frame.url) return;
  URL.revokeObjectURL(frame.url);
  frame.url = undefined;
  frame.error = "скачать " + frame.kind;
}

export async function loadFrame(
  frame: MediaFrame,
  read: AttachmentReader,
  dialogId: string,
  messageId: string,
  signal: AbortSignal,
  variant: MediaVariant = "original",
) {
  if (frame.loading || frame.url || signal.aborted) return;
  frame.error = undefined;
  frame.loading = true;
  try {
    const blob = await read(
      dialogId,
      messageId,
      frame.item.objectId,
      signal,
      variant,
    );
    if (signal.aborted || !blob) return;
    frame.blob = blob;
    frame.url = URL.createObjectURL(blob);
  } catch (error) {
    if (!signal.aborted) {
      frame.error =
        error instanceof ApiError && [403, 404].includes(error.status)
          ? frame.kind + " недоступно"
          : "повторить";
    }
  } finally {
    if (!signal.aborted) frame.loading = false;
  }
}
