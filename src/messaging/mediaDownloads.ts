import { ApiError } from "../api";
import type { messagingHttp } from "./http";
import { fetchMedia, type MediaVariant } from "./media";

type Request = {
  id: string;
  messageId: string;
  objectId: string;
  signal: AbortSignal;
};
type Pending = Request & {
  resolve: (blob: Blob) => void;
  reject: (error: unknown) => void;
};

function waitForVariant(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, delay);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// В очередь попадают только промахи кэша. Один пакет ограничивает и число
// одновременно читаемых объектов. Ожидание генерации не занимает место в нём.
export function createMediaDownloads(http: ReturnType<typeof messagingHttp>) {
  const queue: Pending[] = [];
  let running = false;
  function schedule() {
    if (!running && queue.length) {
      running = true;
      setTimeout(flush, 16);
    }
  }

  async function flush() {
    const batch: Pending[] = [];
    while (
      queue.length &&
      batch.length < 6 &&
      (!batch.length || batch[0].id === queue[0].id)
    ) {
      const job = queue.shift()!;
      if (job.signal.aborted) job.reject(job.signal.reason);
      else batch.push(job);
    }
    try {
      if (!batch.length) return;
      const tickets = await http.thumbnailTickets(
        batch[0].id,
        batch.map(({ messageId, objectId }) => ({ messageId, objectId })),
      );
      if (tickets.length !== batch.length)
        throw new Error("Invalid thumbnail response");
      await Promise.all(
        batch.map(async (job, index) => {
          try {
            job.signal.throwIfAborted();
            const ticket = tickets[index];
            if ("code" in ticket) {
              const status =
                ticket.code === "variant_pending"
                  ? 409
                  : ticket.code === "not_found"
                    ? 404
                    : ticket.code === "variant_unavailable"
                      ? 422
                      : 503;
              throw new ApiError(status, ticket.code, "");
            }
            job.resolve(await fetchMedia(ticket, job.signal));
          } catch (error) {
            job.reject(error);
          }
        }),
      );
    } catch (error) {
      for (const job of batch) job.reject(error);
    } finally {
      running = false;
      schedule();
    }
  }

  return async function download(request: Request, variant: MediaVariant) {
    const { id, messageId, objectId, signal } = request;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        if (variant === "thumbnail") {
          return await new Promise<Blob>((resolve, reject) => {
            queue.push({ ...request, resolve, reject });
            schedule();
          });
        }
        const ticket = await http.attachmentDownload(
          id,
          messageId,
          objectId,
          signal,
          variant,
        );
        return await fetchMedia(ticket, signal);
      } catch (error) {
        if (
          attempt >= 5 ||
          !(error instanceof ApiError) ||
          error.code !== "variant_pending"
        )
          throw error;
        signal.throwIfAborted();
        await waitForVariant(
          Math.max(
            1000 * 2 ** Math.max(0, attempt - 1),
            error.retryAt - Date.now(),
          ),
          signal,
        );
      }
    }
  };
}
