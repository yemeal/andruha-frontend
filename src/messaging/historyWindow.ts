import type { Message } from "./http";
import { attachmentGroups } from "./media";
import type { HistoryMessage } from "./presentation";
import type { ReceiptStatus } from "./session";

// Позиции возрастают, но после удаления в истории возможны пропуски.
export function historyIndex(history: readonly Message[], position: number) {
  let first = 0;
  let end = history.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (history[middle].position < position) first = middle + 1;
    else end = middle;
  }
  return first;
}

// Сессия заменяет сообщение при правке. Слабые ключи позволяют освободить
// прежнюю версию вместе с её раскладкой и не удерживают удалённые сообщения.
export function createHistoryWindow(
  receipt: (message: Message) => ReceiptStatus,
) {
  const cache = new WeakMap<Message, HistoryMessage>();
  return (
    history: readonly Message[],
    owner: string | undefined,
    start: number,
    end?: number,
  ) => {
    const rows: HistoryMessage[] = [];
    for (let i = historyIndex(history, start); i < history.length; i++) {
      const message = history[i];
      if (end !== undefined && message.position > end) break;
      const mine = message.senderId === owner;
      let row = cache.get(message);
      if (!row || row.mine !== mine) {
        row = {
          id: message.messageId,
          key:
            mine && message.clientMessageId
              ? `send:${message.clientMessageId}`
              : `message:${message.messageId}`,
          text: message.text ?? "",
          mine,
          senderId: message.senderId,
          sentAt: message.sentAt,
          confirmed: message,
          groups: attachmentGroups(message.attachmentIds, message.attachments),
          get receiptStatus() {
            return mine ? receipt(message) : undefined;
          },
        };
        cache.set(message, row);
      }
      rows.push(row);
    }
    return rows;
  };
}
