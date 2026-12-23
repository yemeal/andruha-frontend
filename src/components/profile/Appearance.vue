<script setup>
import { Check, CheckCheck } from "@lucide/vue";
import Section from "./Section.vue";
import SegmentedControl from "../SegmentedControl.vue";
defineProps({
  themes: Array,
  theme: String,
  dirty: Boolean,
  shifting: Boolean,
  wallpaper: String,
});
const emit = defineEmits(["theme", "update:wallpaper", "save"]);
const choices = [
  { id: "auto", label: "по теме" },
  { id: "light", label: "облака" },
  { id: "dark", label: "звёзды" },
];
const messages = [
  ["идём гулять?", "17:42", false],
  ["через десять минут", "17:43", true],
];
</script>
<template>
  <div class="body-stack appearance">
    <Section class="chat-example" aria-label="пример переписки">
      <div class="chat-day">сегодня</div>
      <div
        v-for="[message, time, mine] in messages"
        :key="time"
        class="message-row"
        :class="{ mine }"
      >
        <div class="message-bubble">
          <span class="message-text">{{ message }}</span>
          <span class="message-meta"
            ><time
              >{{ time
              }}<CheckCheck v-if="mine" :size="14" aria-hidden="true" /></time
          ></span>
        </div>
      </div>
    </Section>
    <fieldset>
      <legend>тема оформления</legend>
      <SegmentedControl
        keyboard
        label="тема оформления"
        class="appearance-choices"
        :options="themes"
        :model-value="theme"
        :disabled="shifting"
        @update:model-value="(value, control) => emit('theme', value, control)"
      />
    </fieldset>
    <fieldset>
      <legend>фон чатов</legend>
      <div class="wallpapers">
        <button
          v-for="entry in choices"
          :key="entry.id"
          :aria-pressed="wallpaper === entry.id"
          class="wallpaper"
          @click="emit('update:wallpaper', entry.id)"
        >
          <span class="tile" :class="entry.id"
            ><span v-if="wallpaper === entry.id" class="choice-check"
              ><Check aria-hidden="true" /></span
          ></span>
          <span>{{ entry.label }}</span>
        </button>
      </div>
    </fieldset>
    <footer class="action-dock">
      <button
        class="primary"
        data-ui-button="primary"
        :disabled="!dirty || shifting"
        @click="emit('save')"
      >
        сохранить
      </button>
    </footer>
  </div>
</template>
