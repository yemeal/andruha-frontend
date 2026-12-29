import { ApiError, authenticated } from "../api";
import { newCommandId } from "./http";

const MIB = 1024 ** 2;
export const MAX_FILE_SIZE = 25 * MIB;
const MAX_TOTAL_SIZE = 50 * MIB;
const MAX_ATTACHMENTS = 10;
const MAX_AVATAR_SIZE = 5 * MIB;
const MAX_BANNER_SIZE = 12.5 * MIB;
const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;
const ATTACHMENT_TYPES: Record<string, string> = {
  ...IMAGE_TYPES,
  "image/gif": "gif",
  "video/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "application/pdf": "pdf",
};
const AVATAR_TYPES: Record<string, string> = IMAGE_TYPES;
const BANNER_TYPES: Record<string, string> = {
  ...IMAGE_TYPES,
  "image/gif": "gif",
};

function accept(types: Record<string, string>) {
  return [
    ...Object.keys(types),
    ...Object.values(types).map((ext) => `.${ext}`),
    ".jpeg",
  ].join(",");
}

// Canvas may return PNG when its requested WebP encoder is unavailable.
export function profileCropFile(
  blob: Blob | null,
  banner = false,
): File | null {
  if (!blob || !Object.hasOwn(IMAGE_TYPES, blob.type)) return null;
  const extension = IMAGE_TYPES[blob.type as keyof typeof IMAGE_TYPES];
  return new File([blob], `${banner ? "banner" : "avatar"}.${extension}`, {
    type: blob.type,
  });
}

export const AVATAR_ACCEPT = accept(AVATAR_TYPES);
export const BANNER_ACCEPT = accept(BANNER_TYPES);
export const FILE_ACCEPT = accept(ATTACHMENT_TYPES);
export const PHOTO_VIDEO_ACCEPT = accept({
  ...IMAGE_TYPES,
  "image/gif": "gif",
  "video/mp4": "mp4",
});

export type Attachment = {
  objectId: string;
  fileName?: string;
  asFile?: boolean;
  mediaType: string;
  sizeBytes: number;
  sha256Base64: string;
  microPreview?: string;
};

export function microPreviewUrl(attachment?: Partial<Attachment>) {
  const preview = attachment?.microPreview;
  if (
    !preview ||
    attachment.asFile ||
    preview.length > 684 ||
    !/^UklGR[A-Za-z0-9+/]+={0,2}$/.test(preview)
  )
    return undefined;
  return `data:image/webp;base64,${preview}`;
}
type AttachmentGroup =
  | { objectId: string; photos: Attachment[] }
  | { objectId: string; attachment?: Attachment; photos?: never };

export function attachmentGroups(
  ids: string[],
  attachments: Attachment[] = [],
) {
  const groups: AttachmentGroup[] = [];
  for (const objectId of ids) {
    const attachment = attachments.find((item) => item.objectId === objectId);
    if (
      attachment &&
      !attachment.asFile &&
      (attachment.mediaType.startsWith("image/") ||
        attachment.mediaType.startsWith("video/"))
    ) {
      const previous = groups.at(-1);
      if (previous?.photos) previous.photos.push(attachment);
      else groups.push({ objectId, photos: [attachment] });
    } else groups.push({ objectId, attachment });
  }
  return groups;
}

export { albumRows } from "./photoLayout";

export type MediaVariant = "original" | "thumbnail" | "preview";
export type AttachmentSource = "cache" | "network";

export type AttachmentReader = (
  dialogId: string,
  messageId: string,
  objectId: string,
  signal: AbortSignal,
  variant?: MediaVariant,
  onSource?: (source: AttachmentSource) => void,
) => Promise<Blob>;

export type DownloadTicket = { url: string; expiresAt: string };
type UploadTicket = {
  objectId: string;
  status: "pending" | "ready";
  upload: DownloadTicket & { method: string; headers: Record<string, string> };
};
type Purpose = "message_attachment" | "avatar" | "profile_banner_source";
export type BannerCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
};
export type BannerRendition = {
  objectId: string;
  posterId: string;
  sourceObjectId: string;
};
type UploadStage = "ticket" | "upload" | "finalize";

export function attachmentLabel(mediaType?: string) {
  if (mediaType?.startsWith("image/")) return "фото";
  if (mediaType?.startsWith("video/")) return "видео";
  if (mediaType?.startsWith("audio/")) return "аудио";
  const extension = mediaType ? ATTACHMENT_TYPES[mediaType] : undefined;
  return extension ? `файл ${extension.toUpperCase()}` : "вложение";
}

export function attachmentFilename(mediaType?: string, name?: string) {
  const extension = mediaType ? ATTACHMENT_TYPES[mediaType] : undefined;
  if (name && validName(name)) {
    const suffix = name.split(".").at(-1)?.toLowerCase();
    if (
      !extension ||
      extension === suffix ||
      (extension === "jpg" && suffix === "jpeg")
    )
      return name;
    return name + "." + extension;
  }
  return extension ? `вложение.${extension}` : "вложение";
}

function validName(name: string) {
  return (
    /[^ .]/u.test(name) &&
    Array.from(name).length <= 255 &&
    !/[/\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name)
  );
}

export function attachmentSummary(
  attachments: readonly Pick<
    Partial<Attachment>,
    "mediaType" | "fileName" | "asFile"
  >[],
) {
  if (attachments.length === 1) {
    const { mediaType, fileName, asFile } = attachments[0];
    if (!asFile && mediaType?.startsWith("video/")) return "видео";
    return fileName || attachmentLabel(mediaType);
  }
  if (!attachments.length) return "";
  return `${attachments.length} ${attachments.length < 5 ? "вложения" : "вложений"}`;
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} Б`;
  const mib = bytes >= MIB;
  return `${(bytes / (mib ? MIB : 1024)).toLocaleString("ru", { maximumFractionDigits: 1 })} ${mib ? "МиБ" : "КиБ"}`;
}

function mediaType(file: File, types: Record<string, string>) {
  const declared = file.type.toLowerCase();
  if (Object.hasOwn(types, declared)) return declared;
  const extension = file.name.split(".").pop()?.toLowerCase();
  return Object.keys(types).find(
    (type) => types[type] === (extension === "jpeg" ? "jpg" : extension),
  );
}

export function pastedFiles(event: ClipboardEvent): File[] {
  const data = event.clipboardData;
  if (!data || event.defaultPrevented) return [];
  // Некоторые браузеры дублируют один и тот же файл в files и items.
  const files = data.files.length
    ? Array.from(data.files)
    : Array.from(data.items)
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
  if (files.length) event.preventDefault();
  return files;
}

export function checkAttachmentCount(count: number) {
  if (count > MAX_ATTACHMENTS)
    throw new Error(
      `к сообщению можно прикрепить до ${MAX_ATTACHMENTS} файлов.`,
    );
}

function inspectFiles(
  files: readonly File[],
  purpose: Purpose = "message_attachment",
) {
  if (purpose === "message_attachment") checkAttachmentCount(files.length);
  const types =
    purpose === "avatar"
      ? AVATAR_TYPES
      : purpose === "profile_banner_source"
        ? BANNER_TYPES
        : ATTACHMENT_TYPES;
  return files.map((file) => {
    const type = mediaType(file, types);
    if (!type) {
      const formats =
        purpose === "avatar"
          ? "JPEG, PNG и WebP"
          : purpose === "profile_banner_source"
            ? "JPEG, PNG, WebP и GIF"
            : "JPEG, PNG, WebP, GIF, MP4, MP3, OGG и PDF";
      throw new Error(
        `формат «${file.name}» не поддерживается. выбери ${formats}.`,
      );
    }
    if (!file.size) throw new Error(`файл «${file.name}» пустой.`);
    if (purpose === "message_attachment" && !validName(file.name))
      throw new Error(
        "недопустимое имя файла. переименуй его и выбери заново.",
      );
    return { file, mediaType: type };
  });
}

export function checkSizes(files: readonly File[], maxSize = MAX_FILE_SIZE) {
  for (const file of files) {
    if (file.size > maxSize)
      throw new Error(
        `«${file.name}» больше ${fileSize(maxSize)}. выбери файл поменьше.`,
      );
  }
  if (files.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_SIZE)
    throw new Error("вложения больше 50 МиБ. отправь их по отдельности.");
}

export function prepareUploads(
  files: readonly File[],
  purpose: Purpose = "message_attachment",
  allowCompression = false,
) {
  const entries = inspectFiles(files, purpose);
  const originals = entries.filter(
    ({ mediaType }) =>
      !allowCompression ||
      purpose === "avatar" ||
      !(Object.hasOwn(IMAGE_TYPES, mediaType) || mediaType === "video/mp4"),
  );
  checkSizes(
    originals.map(({ file }) => file),
    purpose === "avatar"
      ? MAX_AVATAR_SIZE
      : purpose === "profile_banner_source"
        ? MAX_BANNER_SIZE
        : MAX_FILE_SIZE,
  );
  return entries.map(({ file, mediaType }) =>
    createUpload(file, mediaType, purpose),
  );
}

export function cropProfileBanner(
  sourceId: string,
  crop: BannerCrop,
  key: string,
  signal: AbortSignal,
) {
  return mediaJson<BannerRendition>(
    `/api/v1/objects/${encodeURIComponent(sourceId)}/profile-banner/crop`,
    key,
    signal,
    crop,
  );
}

const stageError: Record<UploadStage, string> = {
  ticket: "не удалось начать загрузку",
  upload: "не удалось загрузить файл",
  finalize: "не удалось завершить загрузку",
};
const uploadErrorDetails: Record<string, string> = {
  "storage.invalid_file_name": "переименуй файл и выбери его заново.",
  "storage.upload_limit_reached": "слишком много загрузок. попробуй позже.",
  "network.unavailable": "нет связи. проверь подключение.",
  "storage.upload_expired": "срок загрузки истёк. попробуй ещё раз.",
  "storage.avatar_dimensions_out_of_range":
    "выбери изображение не больше 4096 × 4096.",
  "storage.banner_dimensions_out_of_range":
    "выбери баннер не больше 2048 × 2048.",
  "storage.banner_animation_out_of_range":
    "выбери более короткую анимацию или статичное изображение.",
  "storage.media_type_mismatch":
    "содержимое файла не соответствует его формату.",
  "storage.media_type_not_allowed": "тип файла не поддерживается.",
  "storage.size_mismatch":
    "размер полученного файла отличается. выбери файл заново.",
  "storage.checksum_mismatch":
    "не удалось проверить целостность файла. выбери файл заново.",
};

export class MediaUploadError extends Error {
  readonly retryable: boolean;
  readonly retryAt: number;
  readonly detail: string;
  constructor(stage: UploadStage, file: File, cause: unknown) {
    const code = cause instanceof ApiError ? cause.code : "";
    super(
      `${stageError[stage]} «${file.name}». ${uploadErrorDetails[code] ?? "попробуй ещё раз."}`,
      { cause },
    );
    this.retryable =
      !(cause instanceof ApiError) ||
      cause.status === 0 ||
      [408, 410, 429].includes(cause.status) ||
      cause.status >= 500 ||
      code === "storage.object_not_uploaded";
    this.retryAt = cause instanceof ApiError ? cause.retryAt : 0;
    this.detail =
      uploadErrorDetails[code] ??
      (this.retryable
        ? `${stageError[stage]}.`
        : "сервер отклонил файл. выбери другой.");
  }
}

async function mediaJson<T>(
  path: string,
  key: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<T> {
  const response = await authenticated(path, {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  return response.json();
}

const signedRequest = {
  credentials: "omit",
  redirect: "error",
  referrerPolicy: "no-referrer",
} as const;

export type UploadProgress = (stage: UploadStage, bytes: number) => void;

function putWithProgress(
  ticket: UploadTicket["upload"],
  file: File,
  signal: AbortSignal,
  progress: UploadProgress,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    xhr.open(ticket.method, ticket.url);
    xhr.withCredentials = false;
    for (const [key, value] of Object.entries(ticket.headers)) {
      if (key.toLowerCase() !== "content-length")
        xhr.setRequestHeader(key, value);
    }
    const abort = () => xhr.abort();
    xhr.upload.onprogress = (event) =>
      progress("upload", Math.min(event.loaded, file.size));
    xhr.onload = () => {
      // Повтор PUT после потери ответа получает 412. Finalize проверит байты.
      if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 412)
        resolve();
      else reject(new Error(`PUT ${xhr.status}`));
    };
    xhr.onerror = xhr.ontimeout = () =>
      reject(new ApiError(0, "network.unavailable", ""));
    xhr.onabort = () => reject(signal.reason);
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    xhr.timeout = Math.max(1000, Date.parse(ticket.expiresAt) - Date.now());
    xhr.send(file);
  });
}

function createUpload(file: File, mediaType: string, purpose: Purpose) {
  let uploadKey: string | undefined;
  let finalizeKey: string | undefined;
  let sha256Base64: string | undefined;
  let ticket: UploadTicket | undefined;
  let bytesUploaded = false;
  let result: Attachment | undefined;

  return {
    file,
    mediaType,
    async run(signal: AbortSignal, progress?: UploadProgress, asFile = false) {
      signal.throwIfAborted();
      if (result) return result;
      let stage: UploadStage = "ticket";
      try {
        progress?.("ticket", bytesUploaded ? file.size : 0);
        if (!sha256Base64) {
          const hash = await crypto.subtle.digest(
            "SHA-256",
            await file.arrayBuffer(),
          );
          sha256Base64 = btoa(String.fromCharCode(...new Uint8Array(hash)));
        }
        signal.throwIfAborted();
        if (
          ticket &&
          !bytesUploaded &&
          Date.parse(ticket.upload.expiresAt) <= Date.now()
        ) {
          ticket = undefined;
          uploadKey = undefined;
        }
        ticket ??= await mediaJson<UploadTicket>(
          "/api/v1/objects/uploads",
          (uploadKey ??= newCommandId()),
          signal,
          {
            purpose,
            ...(purpose === "message_attachment"
              ? { fileName: file.name, ...(asFile ? { asFile } : {}) }
              : {}),
            mediaType,
            sizeBytes: file.size,
            sha256Base64,
          },
        );
        signal.throwIfAborted();
        if (!bytesUploaded && ticket.status !== "ready") {
          stage = "upload";
          if (progress) {
            progress(stage, 0);
            await putWithProgress(ticket.upload, file, signal, progress);
          } else {
            const headers = new Headers(ticket.upload.headers);
            headers.delete("content-length");
            const response = await fetch(ticket.upload.url, {
              ...signedRequest,
              method: ticket.upload.method,
              headers,
              body: file,
              signal,
            });
            if (!response.ok && response.status !== 412)
              throw new Error(`PUT ${response.status}`);
          }
          bytesUploaded = true;
        }
        signal.throwIfAborted();
        stage = "finalize";
        progress?.(stage, file.size);
        const finalized = await mediaJson<Attachment & { status: "ready" }>(
          `/api/v1/objects/${ticket.objectId}/finalize`,
          (finalizeKey ??= newCommandId()),
          signal,
        );
        if (
          finalized.status !== "ready" ||
          finalized.objectId !== ticket.objectId
        )
          throw new Error("invalid finalize response");
        result = finalized;
        return result;
      } catch (cause) {
        if (
          cause instanceof ApiError &&
          cause.code === "storage.upload_expired"
        ) {
          ticket = undefined;
          uploadKey = undefined;
          finalizeKey = undefined;
          bytesUploaded = false;
        }
        if (
          cause instanceof ApiError &&
          cause.code === "storage.object_not_uploaded"
        )
          bytesUploaded = false;
        signal.throwIfAborted();
        throw new MediaUploadError(stage, file, cause);
      }
    },
  };
}

export type MediaUpload = ReturnType<typeof createUpload>;

export function saveAttachment(blob: Blob, attachment?: Attachment) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = attachmentFilename(
    attachment?.mediaType ?? blob.type,
    attachment?.fileName,
  );
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Ошибка самого хранилища, а не проверки доступа в API приложения.
export class MediaDownloadError extends Error {
  constructor(
    public status: number,
    public retryAt = 0,
  ) {
    super(`GET ${status}`);
  }
}

export async function fetchMedia(ticket: DownloadTicket, signal: AbortSignal) {
  try {
    const response = await fetch(ticket.url, {
      ...signedRequest,
      signal,
      cache: "no-store",
    });
    if (!response.ok) {
      const retryAfter = response.headers.get("Retry-After");
      const retryAt =
        retryAfter === null
          ? 0
          : /^\d+$/.test(retryAfter)
            ? Date.now() + Number(retryAfter) * 1000
            : Date.parse(retryAfter) || 0;
      throw new MediaDownloadError(response.status, retryAt);
    }
    return await response.blob();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof MediaDownloadError) throw error;
    throw new MediaDownloadError(0);
  }
}
