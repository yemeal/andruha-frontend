import { computed, type Ref } from "vue";
import type { PublicProfile } from "../api";
import type { Dialog } from "./http";
import { memberCount, profileName } from "./presentation";
import type { createMessagingSession } from "./session";

export type Chat = {
  id: string;
  kind: Dialog["kind"];
  name: string;
  namePending?: boolean;
  personId?: string;
  person?: PublicProfile;
  lastMessage?: Dialog["lastMessage"];
  newCount: number;
  subtitle?: string;
  avatarObjectId?: string | null;
};

type Directory = Pick<
  ReturnType<typeof createMessagingSession>,
  "dialogList" | "groups" | "profiles" | "profilePending" | "newMessageCount"
>;

// Карточки сессии заменяются целиком. Изменяемые данные читаются геттерами
// в строке или заголовке, чтобы квитанция одного чата не обновляла весь список.
export function useChats(
  directory: Directory,
  owner: () => string | undefined,
  search: Ref<string>,
) {
  const cache = new WeakMap<Dialog, Chat>();
  function card(dialog: Dialog): Chat {
    const cached = cache.get(dialog);
    if (cached) return cached;
    const { dialogId: id, kind } = dialog;
    const peer = () =>
      kind === "DIRECT"
        ? dialog.participantIds.find((p) => p !== owner())
        : undefined;
    const chat: Chat = {
      id,
      kind,
      get personId() {
        return peer();
      },
      get person() {
        const personId = peer();
        return personId ? directory.profiles.get(personId) : undefined;
      },
      get namePending() {
        const personId = peer();
        return !!personId && !this.person && directory.profilePending(personId);
      },
      get name() {
        if (kind === "SAVED") return "избранное";
        if (kind === "GROUP")
          return directory.groups.get(id)?.title ?? "группа";
        const person = this.person;
        return person ? profileName(person) : "собеседник";
      },
      get lastMessage() {
        return dialog.lastMessage;
      },
      get newCount() {
        return directory.newMessageCount(id);
      },
      get avatarObjectId() {
        return directory.groups.get(id)?.avatarObjectId;
      },
      get subtitle() {
        return kind === "GROUP"
          ? memberCount(dialog.participantIds.length)
          : undefined;
      },
    };
    cache.set(dialog, chat);
    return chat;
  }
  const chats = computed(() => directory.dialogList.value.map(card));
  const filtered = computed(() => filterChats(chats.value, search.value));
  return { chats, filtered };
}

export function filterChats(chats: readonly Chat[], search: string) {
  const query = search.trim().toLowerCase();
  return query
    ? chats.filter((chat) => chat.name.toLowerCase().includes(query))
    : chats;
}
