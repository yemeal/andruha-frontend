import { createApp, h, ref } from "vue";
import { ApiError } from "../../src/api";

async function showMentions() {
  const [{ default: MessageText }, { default: MentionPreview }] =
    await Promise.all([
      import("../../src/components/MessageText.vue"),
      import("../../src/components/MentionPreview.vue"),
    ]);
  const preview = ref();
  async function find(username) {
    if (username !== "sofia") throw new ApiError(404, "not_found", "");
    return {
      user_id: "sofia",
      username,
      display_name: "София Миронова",
      is_verified: true,
      bio: "Рисую лис и собираю маршруты для прогулок по городу.",
    };
  }
  createApp({
    render: () => [
      h("div", { class: "message-bubble" }, [
        h(MessageText, {
          text: "@sofia, покажешь эскизы для @sever?",
          onMention: (event, name) => preview.value.handle(event, name),
          preview: () => {},
        }),
      ]),
      h(MentionPreview, { ref: preview, find, authFailure: () => false }),
    ],
  }).mount("#mention-example");
  window.addEventListener("scroll", () => preview.value.close(), {
    passive: true,
  });
}
void showMentions();
