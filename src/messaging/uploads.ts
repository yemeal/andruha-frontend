import { compressVideo } from "./compression";
import {
  checkSizes,
  prepareUploads,
  MAX_FILE_SIZE,
  type Attachment,
  type MediaUpload,
} from "./media";

export type UploadMode = "compressed" | "original" | "file";
export type UploadChoice = {
  upload: MediaUpload;
  mode: UploadMode;
  photo?: Promise<File>;
  task?: AbortController;
};
export type UploadItem = UploadChoice & {
  stage: "waiting" | "compress" | "ticket" | "upload" | "finalize" | "ready";
  bytes: number;
  fraction: number;
  prepared?: MediaUpload;
  result?: Attachment;
};
export type UploadBatch = {
  controller: AbortController;
  items: UploadItem[];
  fallback?: number;
};

export function uploadBatch(choices: readonly UploadChoice[]): UploadBatch {
  const controller = new AbortController();
  controller.signal.addEventListener(
    "abort",
    () => {
      for (const choice of choices) choice.task?.abort();
    },
    { once: true },
  );
  return {
    controller,
    items: choices.map((choice) => ({
      ...choice,
      bytes: 0,
      fraction: 0,
      stage: "waiting",
    })),
  };
}

async function prepareItem(batch: UploadBatch, item: UploadItem) {
  if (item.mode !== "compressed") return item.upload;
  item.stage = "compress";
  const { signal } = batch.controller;
  const original = item.upload.file;
  let file: File;
  try {
    file = await (item.photo ??
      compressVideo(original, signal, (fraction) => {
        item.fraction = fraction;
      }));
  } catch (cause) {
    signal.throwIfAborted();
    if (original.size <= MAX_FILE_SIZE)
      batch.fallback = batch.items.indexOf(item);
    throw new Error(`не удалось сжать «${original.name}».`, { cause });
  }
  signal.throwIfAborted();
  item.stage = "waiting";
  return file === original ? item.upload : prepareUploads([file])[0];
}

export async function uploadAttachments(batch: UploadBatch) {
  const { signal } = batch.controller;
  // Проверяем общий размер до первого PUT, уже по фактическим байтам.
  for (const item of batch.items) {
    signal.throwIfAborted();
    item.prepared ??= await prepareItem(batch, item);
  }
  checkSizes(batch.items.map((item) => (item.prepared ?? item.upload).file));
  const results: Attachment[] = [];
  for (const item of batch.items) {
    signal.throwIfAborted();
    const upload = item.prepared ?? item.upload;
    item.result ??= await upload.run(
      signal,
      (stage, bytes) => {
        item.stage = stage;
        item.bytes = bytes;
        item.fraction = bytes / upload.file.size;
      },
      item.mode === "file",
    );
    signal.throwIfAborted();
    item.stage = "ready";
    item.bytes = upload.file.size;
    item.fraction = 1;
    results.push(item.result);
  }
  return results;
}
