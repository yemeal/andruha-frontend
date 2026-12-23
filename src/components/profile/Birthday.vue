<script setup>
import { ref, computed, watch } from "vue";
import { Trash2 } from "@lucide/vue";
import { months, birthdayText } from "./birthday.js";
import Wheel from "./Wheel.vue";
const props = defineProps({
  date: Object,
  inEdit: Boolean,
});
const emit = defineEmits(["submit", "remove"]);
const now = new Date();
const year = ref(props.date?.year || 0);
const month = ref(props.date?.month || now.getMonth() + 1);
const day = ref(props.date?.day || now.getDate());
const years = [
  { value: 0, label: "—" },
  ...Array.from({ length: now.getFullYear() - 1899 }, (_, i) => ({
    value: now.getFullYear() - i,
    label: String(now.getFullYear() - i),
  })),
];
const names = months.map((label, i) => ({ label, value: i + 1 }));
const days = computed(() =>
  Array.from(
    { length: new Date(year.value || 2000, month.value, 0).getDate() },
    (_, i) => ({ value: i + 1, label: String(i + 1) }),
  ),
);
watch(
  days,
  (items) => {
    day.value = Math.min(day.value, items.length);
  },
  { flush: "sync" },
);
const selected = computed(() => ({
  day: day.value,
  month: month.value,
  year: year.value,
}));
const future = computed(
  () => !!year.value && new Date(year.value, month.value - 1, day.value) > now,
);
const initial = birthdayText(selected.value);
const changed = computed(() => birthdayText(selected.value) !== initial);
defineExpose({ changed });
</script>
<template>
  <div class="body-stack date-editor">
    <output class="birthday-output" aria-live="polite">{{
      birthdayText(selected)
    }}</output>
    <div class="date-picker">
      <Wheel label="день" v-model="day" :items="days" />
      <Wheel label="месяц" v-model="month" :items="names" />
      <Wheel label="год" v-model="year" :items="years" />
    </div>
    <div class="date-notes">
      <p class="ui-field-error" role="alert" v-if="future">
        выбери дату не позднее сегодняшней.
      </p>
      <button v-if="year" class="no-year" @click="year = 0">
        не указывать год
      </button>
    </div>
    <button class="row danger" v-if="date" @click="emit('remove')">
      <Trash2 /><span>удалить дату</span>
    </button>
    <footer class="action-dock">
      <button
        class="primary"
        data-ui-button="primary"
        :disabled="future"
        @click="emit('submit', selected)"
      >
        {{ inEdit ? "готово" : "сохранить дату" }}
      </button>
    </footer>
  </div>
</template>
