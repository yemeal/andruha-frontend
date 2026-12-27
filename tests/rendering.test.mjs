import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { reactive, ref } from "vue";
import { createServer } from "vite";

let vite;
before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
});
after(() => vite?.close());

test("история сохраняет неизменённые строки, обновляет квитанции и заменяет исправленный текст", async () => {
  const { createHistoryWindow, historyIndex } = await vite.ssrLoadModule(
    "/src/messaging/historyWindow.ts",
  );
  const messages = [1, 4, 7, 9].map((position) => ({
    position,
    messageId: String(position),
    clientMessageId: "local-" + position,
    text: "текст",
    senderId: position === 7 ? "peer" : "me",
    attachmentIds: [],
  }));
  let status = "SENT";
  const windowForHistory = createHistoryWindow(() => status);
  const rows = windowForHistory(messages, "me", 3, 7);
  assert.deepEqual(
    rows.map((row) => row.key),
    ["send:local-4", "message:7"],
  );
  assert.equal(rows[0].receiptStatus, "SENT");
  status = "READ";
  assert.equal(rows[0].receiptStatus, "READ");
  assert.equal(rows[1].receiptStatus, undefined);
  messages[2] = { ...messages[2], text: "новый текст" };
  const changed = windowForHistory(messages, "me", 4);
  assert.equal(rows[0], changed[0]);
  assert.notEqual(rows[1], changed[1]);
  assert.equal(changed[1].text, "новый текст");
  assert.equal(historyIndex(messages, 10), 4);
  assert.equal(historyIndex([], 1), 0);
  assert.equal(windowForHistory(messages, "peer", 4)[0].mine, false);
});

test("дальнее окно не перебирает пропущенные сообщения", async () => {
  const { createHistoryWindow } = await vite.ssrLoadModule(
    "/src/messaging/historyWindow.ts",
  );
  let reads = 0;
  const history = Array.from({ length: 50000 }, (_, index) => ({
    get position() {
      reads++;
      return index + 1;
    },
    attachmentIds: [],
    messageId: String(index),
    senderId: "me",
  }));
  const rows = createHistoryWindow(() => "SENT")(history, "me", 49921);
  assert.equal(rows.length, 80);
  assert.ok(reads < 100);
});

test("поиск подхватывает новый профиль, счётчик меняется без пересборки списка", async () => {
  const { useChats } = await vite.ssrLoadModule("/src/messaging/chatList.ts");
  const dialog = {
    kind: "DIRECT",
    dialogId: "one",
    participantIds: ["me", "peer"],
  };
  const count = ref(0),
    search = ref("");
  const directory = {
    dialogList: ref([dialog]),
    profiles: reactive(new Map()),
    groups: reactive(new Map()),
    profilePending: () => true,
    newMessageCount: () => count.value,
  };
  const { chats, filtered } = useChats(directory, () => "me", search);
  const original = chats.value;
  assert.equal(original[0].namePending, true);
  search.value = " СОФ ";
  assert.equal(filtered.value.length, 0);
  directory.profiles.set("peer", { display_name: "София" });
  assert.equal(filtered.value[0].name, "София");
  assert.equal(filtered.value[0].namePending, false);
  count.value++;
  assert.equal(original[0].newCount, 1);
  assert.equal(original, chats.value);
  directory.dialogList.value = [{ kind: "SAVED", dialogId: "two" }, dialog];
  assert.equal(chats.value[1], original[0]);
  assert.equal(chats.value[0].name, "избранное");
});
