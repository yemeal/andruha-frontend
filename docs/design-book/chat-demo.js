import { computed, createApp, h, ref } from "vue";
import ChatList from "../../src/components/ChatList.vue";

import SearchField from "../../src/components/SearchField.vue";
import { filterChats } from "../../src/messaging/chatList";

const chats = [
  {
    id: "saved",
    kind: "SAVED",
    name: "избранное",
    newCount: 0,
    subtitle: "планы на выходные",
  },
  {
    id: "sofia",
    kind: "DIRECT",
    name: "София Миронова",
    personId: "sofia",
    newCount: 2,
  },
  ...Array.from({ length: 999 }, (_, index) => ({
    id: String(index),
    kind: "GROUP",
    name: index === 0 ? "Зимние маршруты" : "Группа " + (index + 1),
    subtitle: index === 0 ? "встречаемся в субботу" : "12 участников",
    newCount: index % 5 === 0 ? 3 : 0,
  })),
];
const online = new Set(["sofia"]);
const typing = new Map([["sofia", ["sofia"]]]);
const status = document.querySelector("#chat-demo-state");
const viewport = ref();
const search = ref("");
const filtered = computed(() => filterChats(chats, search.value));
const activeId = ref("0");
function select(id) {
  activeId.value = id;
  status.textContent =
    "Выбран чат «" + chats.find((chat) => chat.id === id).name + "»";
}
select(activeId.value);
createApp({
  render: () => [
    h(SearchField, {
      fieldClass: "glass-field search-sample",
      label: "поиск по чатам",
      placeholder: "поиск по чатам",
      modelValue: search.value,
      "onUpdate:modelValue": (value) => {
        search.value = value;
      },
    }),
    h("div", { ref: viewport, class: "chat-list" }, [
      filtered.value.length
        ? null
        : h("p", { role: "status" }, "ничего не найдено"),
      h(ChatList, {
        viewport: viewport.value,
        chats: filtered.value,
        activeId: activeId.value,
        online,
        typing,
        search: search.value,
        onSelect: select,
      }),
    ]),
  ],
}).mount("#chat-example");
