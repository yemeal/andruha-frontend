<script setup lang="ts">
import { onMounted, ref } from "vue";
defineOptions({ inheritAttrs: false });
defineProps<{ error?: Error }>();
const emit = defineEmits<{ close: []; closed: [] }>();
const dialog = ref<HTMLDialogElement>();
onMounted(() => dialog.value?.showModal());
function dismiss() {
  dialog.value?.close();
  emit("close");
  emit("closed");
}
</script>
<template>
  <dialog
    v-if="error"
    ref="dialog"
    class="modal-card confirmation-dialog chat-glass"
    aria-label="не удалось открыть окно"
    @cancel.prevent="dismiss"
  >
    <p role="alert">
      не удалось открыть окно. проверь подключение и попробуй снова.
    </p>
    <button
      tabindex="-1"
      type="button"
      data-ui-button="secondary"
      @click="dismiss"
    >
      закрыть
    </button>
  </dialog>
  <span v-else class="dialog-loading chat-glass" role="status">загружаем…</span>
</template>
<style scoped>
.dialog-loading {
  position: fixed;
  z-index: 20;
  top: 50%;
  left: 50%;
  translate: -50% -50%;
  padding: 12px 20px;
  border-radius: var(--chat-bar-radius);
  pointer-events: none;
}
</style>
