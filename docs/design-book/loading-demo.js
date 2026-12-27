import { createApp, h, ref } from "vue";
import ContentSkeleton from "../../src/components/ContentSkeleton.vue";
import ProfileSkeleton from "../../src/components/profile/ProfileSkeleton.vue";

const tabs = [
  { value: "media", label: "медиа" },
  { value: "file", label: "файлы" },
  { value: "link", label: "ссылки" },
];

async function profiles() {
  const [{ default: SegmentedControl }] = await Promise.all([
    import("../../src/components/SegmentedControl.vue"),
    import("../../src/components/profile/profile-layout.css"),
  ]);
  const active = ref(tabs[0]);
  createApp({
    render: () =>
      h("div", { class: "profile-pane" }, [
        h("div", { class: "screen-home" }, h(ProfileSkeleton, { own: true })),
      ]),
  }).mount("#loading-owner");
  createApp({
    render: () =>
      h("div", { class: "profile-pane" }, [
        h(ProfileSkeleton),
        h(SegmentedControl, {
          label: "пример загрузки материалов",
          options: tabs,
          modelValue: active.value.value,
          "onUpdate:modelValue": (key) => {
            active.value = tabs.find((tab) => tab.value === key);
          },
        }),
        h(ContentSkeleton, {
          key: active.value.value,
          class: active.value.value === "media" ? "" : "pane-section",
          kind: active.value.value,
          label: "загружаем " + active.value.label,
          count: active.value.value === "media" ? 9 : 3,
        }),
      ]),
  }).mount("#loading-peer");
}
void profiles();

for (const [kind, label, count] of [
  ["search", "ищем сообщения", 2],
  ["mention", "загружаем профиль", 1],
  ["readers", "загружаем читателей", 2],
]) {
  createApp(ContentSkeleton, { kind, label, count }).mount("#loading-" + kind);
}
