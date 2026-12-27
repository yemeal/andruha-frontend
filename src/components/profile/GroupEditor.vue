<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_TITLE_LENGTH,
  type Group,
  type GroupProfileChange,
} from "../../messaging/http";
import type { createMessagingSession } from "../../messaging/session";
import type { ToastKind } from "../../ui/toasts";
import { groupProfile, type GroupEditing } from "./groupProfile";
import ProfilePane from "./ProfilePane.vue";
import Section from "./Section.vue";
import { profileTitles } from "./titles";

const props = defineProps<{
  group: Group;
  selfId: string;
  messaging: ReturnType<typeof createMessagingSession>;
}>();
const emit = defineEmits<{
  close: [];
  notice: [message: string, kind: ToastKind];
}>();

const pane = ref<InstanceType<typeof ProfilePane>>();
const title = computed(() => {
  const page = pane.value?.page ?? "edit";
  if (page === "edit") return "настройки группы";
  if (page === "photo") return "фото группы";
  if (page === "banner") return "баннер группы";
  return profileTitles[page];
});
defineExpose({ back: () => pane.value?.back(), title });

const canCustomize = computed(() => props.selfId === props.group.ownerId);

const name = ref(props.group.title);
const description = ref(props.group.description ?? "");
const nameField = ref<HTMLInputElement>();
const descriptionField = ref<HTMLTextAreaElement>();
const normalizedName = computed(() => name.value.normalize("NFC").trim());
const normalizedDescription = computed(() => description.value.trim());
const descriptionLength = computed(() => [...description.value].length);
const nameError = computed(() => {
  if (!normalizedName.value) return "введи название группы.";
  if ([...normalizedName.value].length > MAX_GROUP_TITLE_LENGTH)
    return `в названии может быть до ${MAX_GROUP_TITLE_LENGTH} символов.`;
  return "";
});
const descriptionError = computed(() =>
  descriptionLength.value > MAX_GROUP_DESCRIPTION_LENGTH
    ? `в описании может быть до ${MAX_GROUP_DESCRIPTION_LENGTH} символов.`
    : "",
);

// Если при обновлении группы поле ещё не трогали, показываем актуальный текст.
watch(
  () => props.group.title,
  (next, previous) => {
    if (name.value === previous) name.value = next;
  },
);
watch(
  () => props.group.description ?? "",
  (next, previous) => {
    if (description.value === previous) description.value = next;
  },
);
const patch = computed(() => {
  const result: GroupProfileChange = {};
  if (normalizedName.value !== props.group.title)
    result.title = normalizedName.value;
  if (
    canCustomize.value &&
    normalizedDescription.value !== (props.group.description ?? "")
  )
    result.description = normalizedDescription.value || null;
  return result;
});

const editing = computed<GroupEditing>(() => ({
  canCustomize: canCustomize.value,
  dirty: !!Object.keys(patch.value).length,
  async submit(signal) {
    if (nameError.value || (canCustomize.value && descriptionError.value)) {
      (nameError.value ? nameField : descriptionField).value?.focus();
      return false;
    }
    await props.messaging.saveGroupProfile(
      props.group.dialogId,
      patch.value,
      signal,
    );
    return true;
  },
  save: (change, signal) =>
    props.messaging.saveGroupProfile(props.group.dialogId, change, signal),
  source: (kind, signal) =>
    props.messaging.groupSource(props.group.dialogId, kind, signal),
}));
const profile = computed(() => ({
  ...groupProfile(props.group),
  display_name: normalizedName.value || props.group.title,
}));
</script>

<template>
  <ProfilePane
    ref="pane"
    class="group-editor"
    :profile="profile"
    :group-editor="editing"
    :read-avatar="messaging.groupAvatarBlob"
    :read-banner="messaging.groupBannerBlob"
    @close="emit('close')"
    @notice="(message, kind) => emit('notice', message, kind)"
  >
    <template #group-fields="{ busy }">
      <Section class="edit-fields" animate-height>
        <div>
          <label for="group-title">название группы</label>
          <input
            id="group-title"
            ref="nameField"
            v-model="name"
            data-ui-field="text"
            autocomplete="off"
            required
            :readonly="busy"
            :aria-invalid="!!nameError"
            :aria-describedby="nameError ? 'group-title-error' : undefined"
          />
          <p
            v-if="nameError"
            id="group-title-error"
            class="ui-field-error"
            role="alert"
          >
            {{ nameError }}
          </p>
        </div>
        <div v-if="canCustomize">
          <label for="group-description"
            >о группе<small aria-hidden="true"
              >{{ descriptionLength }} /
              {{ MAX_GROUP_DESCRIPTION_LENGTH }}</small
            ></label
          >
          <textarea
            id="group-description"
            ref="descriptionField"
            v-model="description"
            data-ui-field="multiline"
            :readonly="busy"
            :aria-invalid="!!descriptionError"
            :aria-describedby="
              descriptionError ? 'group-description-error' : undefined
            "
          />
          <p
            v-if="descriptionError"
            id="group-description-error"
            class="ui-field-error"
            role="alert"
          >
            {{ descriptionError }}
          </p>
        </div>
      </Section>
    </template>
  </ProfilePane>
</template>

<style scoped>
.group-editor {
  min-height: 0;
  flex: 1;
  border-start-start-radius: 0;
  border-start-end-radius: 0;
}
</style>
