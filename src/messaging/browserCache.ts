import type { Message, MessageSnapshot, ReceiptWatermark } from "./http";

const HISTORY = "history";
// Числовые ключи отделены от строковых идентификаторов диалогов.
const RECENT_NOTIFICATIONS = 1;
const NOTIFICATION_LIMIT = 256;
const MEDIA = "media";
const USAGE = "usage";
const MEDIA_BYTES = 2 * 1024 ** 3;
const FALLBACK_MEDIA_BYTES = 512 * 1024 ** 2;
const MEDIA_QUOTA_SHARE = 0.2;
const MEDIA_COUNT = 10_000;
const MEDIA_AGE = 30 * 24 * 60 * 60 * 1000;
// У файлов составные ключи. Числовой ключ зарезервирован для счётчиков.
const MEDIA_TOTALS = 0;
const OPEN_TIMEOUT = 1500;
const MEDIA_READ_TIMEOUT = 650;

type OriginalKey = [dialogId: string, messageId: string, objectId: string];
// Старые оригиналы и локальные миниатюры остаются доступны без миграции.
export type MediaKey =
  | OriginalKey
  | [...OriginalKey, variant: "thumb320-v1" | "thumbnail" | "preview"];
type Usage = {
  key: MediaKey;
  size: number;
  used: number;
  authorizedAt?: number;
};
type Totals = { bytes: number; count: number };
export type CachedHistory = {
  id: string;
  used: number;
  groupVersion?: number;
  messages: Map<string, Message>;
  statuses: Map<string, NonNullable<Message["deliveryStatus"]>>;
  deleted?: Map<string, Extract<MessageSnapshot, { isDeleted: true }>>;
  receipts?: Map<string, ReceiptWatermark>;
  submitted?: { READ: number; DELIVERED: number };
};
type Checkpoint = { cursor: string; writer: string };

function open(name: string, onDeleted: () => void) {
  return new Promise<IDBDatabase | undefined>((resolve) => {
    const request = indexedDB.open(name, 1);
    const timeout = window.setTimeout(unavailable, OPEN_TIMEOUT);
    function unavailable() {
      window.clearTimeout(timeout);
      request.onsuccess = () => request.result.close();
      resolve(undefined);
    }
    request.onerror = request.onblocked = unavailable;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(HISTORY);
      db.createObjectStore(MEDIA);
      db.createObjectStore(USAGE, { keyPath: "key" }).createIndex(
        "used",
        "used",
      );
    };
    request.onsuccess = () => {
      window.clearTimeout(timeout);
      const db = request.result;
      db.onversionchange = (event) => {
        db.close();
        if (event.newVersion === null) onDeleted();
      };
      resolve(db);
    };
  }).catch(() => undefined);
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function mediaLimit() {
  try {
    const { quota } = await navigator.storage.estimate();
    if (quota !== undefined && Number.isFinite(quota) && quota >= 0)
      return Math.min(MEDIA_BYTES, Math.floor(quota * MEDIA_QUOTA_SHARE));
  } catch {
    // В некоторых браузерах IndexedDB доступна без оценки квоты.
  }
  return FALLBACK_MEDIA_BYTES;
}

// При сверке доступа и первом обновлении старого кэша пересчитываем
// объём по метаданным. Сами файлы для этого не читаем.
async function scanMedia(
  tx: IDBTransaction,
  remove?: (key: MediaKey) => boolean,
) {
  const usage = tx.objectStore(USAGE);
  const entries: Usage[] = await read(usage.getAll());
  const totals = { bytes: 0, count: 0 };
  const oldest = Date.now() - MEDIA_AGE;
  for (const { key, used, size } of entries) {
    if (used < oldest || remove?.(key)) {
      usage.delete(key);
      tx.objectStore(MEDIA).delete(key);
    } else {
      totals.bytes += size;
      totals.count++;
    }
  }
  return totals;
}

async function mediaTotals(tx: IDBTransaction): Promise<Totals> {
  return (await read(tx.objectStore(MEDIA).get(MEDIA_TOTALS))) ?? scanMedia(tx);
}

async function trim(tx: IDBTransaction, totals: Totals, limit: number) {
  const media = tx.objectStore(MEDIA);
  const oldest = Date.now() - MEDIA_AGE;
  const request = tx.objectStore(USAGE).index("used").openCursor();
  let cursor = await read(request);
  while (cursor) {
    const { key, used, size }: Usage = cursor.value;
    if (used >= oldest && totals.count <= MEDIA_COUNT && totals.bytes <= limit)
      break;
    cursor.delete();
    media.delete(key);
    totals.bytes -= size;
    totals.count--;
    cursor.continue();
    cursor = await read(request);
  }
  media.put(totals, MEDIA_TOTALS);
}

export function createBrowserCache(ownerId: string, onDeleted: () => void) {
  const name = "andruha:messaging:" + ownerId;
  const opening = open(name, onDeleted);
  const limit = mediaLimit();
  let closed = false;
  let previousWriter: string | undefined;

  // Любая ошибка хранилища (включая запрет доступа и квоту) оставляет
  // работающими память вкладки и обычный сетевой путь.
  async function transaction<T>(
    stores: string[],
    mode: IDBTransactionMode,
    action: (tx: IDBTransaction) => T | Promise<T>,
  ) {
    const db = await opening;
    if (!db || closed) return;
    try {
      const tx = db.transaction(stores, mode);
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      try {
        const [value] = await Promise.all([action(tx), done]);
        return value;
      } catch {
        // Например, DataCloneError не отменяет предыдущие put автоматически.
        if (tx.error === null) tx.abort();
        await done.catch(() => undefined);
      }
    } catch {
      return undefined;
    }
  }

  async function mediaTransaction<T>(
    action: (tx: IDBTransaction, bytes: number) => Promise<T>,
  ) {
    const bytes = await limit;
    return transaction([MEDIA, USAGE], "readwrite", (tx) => action(tx, bytes));
  }

  // В WebKit чтение может встать в очередь за зависшей записью Blob.
  // Пока очередь не оживёт, используем память и штатный сетевой путь.
  let blockedReads = 0;
  async function getEntry(key: MediaKey) {
    if (blockedReads) return;
    let timedOut = false;
    let timer: number | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = window.setTimeout(() => {
        timedOut = true;
        blockedReads++;
        resolve(undefined);
      }, MEDIA_READ_TIMEOUT);
    });
    const cached = mediaTransaction(async (tx) => {
      if (timedOut) return;
      const usage = tx.objectStore(USAGE);
      const entry: Usage | undefined = await read(usage.get(key));
      if (timedOut || !entry || entry.used < Date.now() - MEDIA_AGE) return;
      const blob: Blob | undefined = await read(tx.objectStore(MEDIA).get(key));
      if (
        timedOut ||
        !(blob instanceof Blob) ||
        !blob.size ||
        blob.size !== entry.size
      )
        return;
      usage.put({ ...entry, used: Date.now() });
      return { blob, authorizedAt: entry.authorizedAt ?? 0 };
    }).finally(() => {
      window.clearTimeout(timer);
      if (timedOut) blockedReads--;
    });
    return Promise.race([cached, timeout]);
  }

  return {
    load() {
      return transaction([HISTORY], "readonly", async (tx) => {
        const store = tx.objectStore(HISTORY);
        const [checkpoint, histories]: [
          Checkpoint | undefined,
          CachedHistory[],
        ] = await Promise.all([
          read(store.get(0)),
          read(store.getAll(IDBKeyRange.lowerBound(""))),
        ]);
        if (typeof checkpoint?.cursor !== "string" || !checkpoint.cursor)
          return;
        previousWriter = checkpoint.writer;
        return { cursor: checkpoint.cursor, histories };
      });
    },
    save(cursor: string, histories: CachedHistory[], changed: Set<string>) {
      const expected = previousWriter;
      // Следующая запись заметит также прерванную транзакцию, например при
      // превышении квоты, и сохранит полный снимок перед продвижением курсора.
      const writer = crypto.getRandomValues(new Uint32Array(4)).join("-");
      previousWriter = writer;
      return transaction([HISTORY], "readwrite", async (tx) => {
        const store = tx.objectStore(HISTORY);
        const previous: Checkpoint | undefined = await read(store.get(0));
        // Если писала другая вкладка, её снимки нельзя смешивать с нашим курсором.
        const replace = !expected || previous?.writer !== expected;
        if (replace) store.delete(IDBKeyRange.lowerBound(""));
        else for (const id of changed) store.delete(id);
        for (const history of histories) {
          if (replace || changed.has(history.id))
            store.put(history, history.id);
        }
        store.put({ cursor, writer }, 0);
      });
    },
    claimNotifications(ids: string[]) {
      // Транзакция сериализует выбор между вкладками даже при одновременном sync.
      return transaction([HISTORY], "readwrite", async (tx) => {
        const store = tx.objectStore(HISTORY);
        const recent: string[] =
          (await read(store.get(RECENT_NOTIFICATIONS))) ?? [];
        const fresh = ids.filter((id) => !recent.includes(id));
        if (fresh.length)
          store.put(
            [...recent, ...fresh].slice(-NOTIFICATION_LIMIT),
            RECENT_NOTIFICATIONS,
          );
        return fresh;
      });
    },
    getEntry,
    async get(key: MediaKey) {
      return (await getEntry(key))?.blob;
    },
    put(key: MediaKey, blob: Blob, authorizedAt?: number) {
      if (blockedReads) return Promise.resolve();
      return mediaTransaction(async (tx, bytes) => {
        if (!blob.size || blob.size > bytes) return;
        const usage = tx.objectStore(USAGE);
        const totals = await mediaTotals(tx);
        const previous: Usage | undefined = await read(usage.get(key));
        if (previous) usage.delete(key);
        else totals.count++;
        totals.bytes += blob.size - (previous?.size ?? 0);
        // Сначала освобождаем место, чтобы при одинаковом времени обращения
        // не вытеснить только что добавленный файл.
        await trim(tx, totals, bytes);
        tx.objectStore(MEDIA).put(blob, key);
        usage.put({ key, size: blob.size, used: Date.now(), authorizedAt });
      });
    },
    forget(dialogId: string, messageId?: string) {
      return mediaTransaction(async (tx) => {
        // Ключи состоят из строк. Вложенный массив идёт после любой строки.
        const prefix =
          messageId === undefined ? [dialogId] : [dialogId, messageId];
        const keys = IDBKeyRange.bound(prefix, [...prefix, []], false, true);
        const usage = tx.objectStore(USAGE);
        const media = tx.objectStore(MEDIA);
        const totals = await mediaTotals(tx);
        const removed: Usage[] = await read(usage.getAll(keys));
        for (const entry of removed) totals.bytes -= entry.size;
        totals.count -= removed.length;
        media.put(totals, MEDIA_TOTALS);
        media.delete(keys);
        usage.delete(keys);
      });
    },
    removeMedia(remove: (key: MediaKey) => boolean) {
      return mediaTransaction(async (tx, bytes) => {
        await trim(tx, await scanMedia(tx, remove), bytes);
      });
    },
    close(clear: boolean) {
      closed = true;
      void opening.then((db) => db?.close());
      if (clear) {
        try {
          indexedDB.deleteDatabase(name);
        } catch {
          // Браузер может полностью запретить IndexedDB.
        }
      }
    },
  };
}

export type BrowserCache = ReturnType<typeof createBrowserCache>;
