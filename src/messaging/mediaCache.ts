import type { BrowserCache, MediaKey } from "./browserCache";
import type { AttachmentSource } from "./media";

const MEMORY_BYTES = 48 * 1024 ** 2;
const MEMORY_COUNT = 192;

type Loader = (signal: AbortSignal) => Promise<Blob>;
type Download = {
  key: MediaKey;
  controller: AbortController;
  cached: Promise<Blob | undefined>;
  result: Promise<Blob>;
};

export function createMediaCache(storage: BrowserCache) {
  const memory = new Map<string, { key: MediaKey; blob: Blob }>();
  const downloads = new Map<string, Download>();
  let bytes = 0;
  let closed = false;

  function evict(id: string) {
    bytes -= memory.get(id)?.blob.size ?? 0;
    memory.delete(id);
  }

  function remember(key: MediaKey, blob: Blob, persist = true) {
    if (closed || !blob.size) return;
    const id = JSON.stringify(key);
    evict(id);
    memory.set(id, { key, blob });
    bytes += blob.size;
    while (bytes > MEMORY_BYTES || memory.size > MEMORY_COUNT)
      evict(memory.keys().next().value!);
    if (persist) void storage.put(key, blob);
  }

  async function load(
    key: MediaKey,
    cached: Promise<Blob | undefined>,
    signal: AbortSignal,
    download: Loader,
  ) {
    const stored = await cached;
    signal.throwIfAborted();
    const blob = stored ?? (await download(signal));
    signal.throwIfAborted();
    remember(key, blob, !stored);
    return blob;
  }

  async function read(
    key: MediaKey,
    signal: AbortSignal,
    loader: Loader,
    onSource?: (source: AttachmentSource) => void,
  ) {
    signal.throwIfAborted();
    if (closed) throw new DOMException("Session closed", "AbortError");
    const id = JSON.stringify(key);
    const hit = memory.get(id);
    if (hit) {
      onSource?.("cache");
      remember(key, hit.blob, false);
      return hit.blob;
    }

    let download = downloads.get(id);
    if (!download) {
      const controller = new AbortController();
      const cached = storage.get(key);
      // Прокрутка отменяет ожидание превью, а загрузка живёт до завершения
      // или явного сброса файла при удалении, потере доступа и выходе.
      const result = load(key, cached, controller.signal, loader).finally(
        () => {
          if (downloads.get(id)?.controller === controller)
            downloads.delete(id);
        },
      );
      download = { key, controller, cached, result };
      downloads.set(id, download);
    }
    if (onSource) {
      const { cached, controller } = download;
      // Присоединившиеся читатели узнают источник той же загрузки.
      void cached.then(
        (blob) => {
          if (!signal.aborted && !controller.signal.aborted)
            onSource(blob ? "cache" : "network");
        },
        () => {},
      );
    }
    let cancel: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    });
    try {
      const blob = await Promise.race([download.result, cancelled]);
      signal.throwIfAborted();
      download.controller.signal.throwIfAborted();
      return blob;
    } finally {
      signal.removeEventListener("abort", cancel!);
    }
  }

  function invalidate(matches: (key: MediaKey) => boolean) {
    for (const [id, value] of memory) if (matches(value.key)) evict(id);
    for (const [id, value] of downloads) {
      if (!matches(value.key)) continue;
      downloads.delete(id);
      value.controller.abort();
    }
  }

  return {
    read,
    async cached(key: MediaKey, signal: AbortSignal) {
      signal.throwIfAborted();
      if (closed) return;
      const blob =
        memory.get(JSON.stringify(key))?.blob ?? (await storage.get(key));
      signal.throwIfAborted();
      return closed ? undefined : (blob ?? undefined);
    },
    remember,
    forget(dialogId: string, messageId?: string) {
      invalidate(
        ([id, mid]) =>
          id === dialogId && (messageId === undefined || mid === messageId),
      );
      void storage.forget(dialogId, messageId);
    },
    prune(remove: (key: MediaKey) => boolean) {
      invalidate(remove);
      void storage.removeMedia(remove);
    },
    close() {
      closed = true;
      for (const download of downloads.values()) download.controller.abort();
      downloads.clear();
      memory.clear();
      bytes = 0;
    },
  };
}
